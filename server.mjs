import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMessages } from "./lib/branch-context.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");

async function loadLocalEnv() {
  try {
    const file = await fs.readFile(path.join(root, ".env"), "utf8");
    for (const rawLine of file.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

await loadLocalEnv();
const localDir = path.join(os.homedir(), ".tree-chat-local");
const keyPath = path.join(localDir, "secret.key");
const connectionPath = path.join(localDir, "kimi-connection.json");
const pendingConnections = new Map();
let refreshPromise = null;
const port = Number(process.env.PORT || 4173);
const oauthHost = (process.env.KIMI_OAUTH_HOST || "https://auth.kimi.com").replace(/\/+$/, "");
const kimiBaseUrl = (process.env.KIMI_CODE_BASE_URL || "https://api.kimi.com/coding/v1").replace(/\/+$/, "");
const kimiModel = process.env.KIMI_MODEL || "k3-256k";
const configuredOAuthClientId = process.env.KIMI_OAUTH_CLIENT_ID?.trim();

await fs.mkdir(localDir, { recursive: true, mode: 0o700 });

async function encryptionKey() {
  try {
    return await fs.readFile(keyPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const key = randomBytes(32);
    await fs.writeFile(keyPath, key, { mode: 0o600 });
    return key;
  }
}

async function encrypt(value) {
  const key = await encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    value: encrypted.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

async function decrypt(payload) {
  const key = await encryptionKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(payload.value, "base64")), decipher.final()]).toString("utf8");
}

async function readStoredConnection() {
  try {
    const stored = JSON.parse(await fs.readFile(connectionPath, "utf8"));
    // Authentication persists across restarts, while the selected model follows
    // the current app configuration so switching models never requires a login.
    return { ...stored, model: kimiModel };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function publicConnection() {
  const stored = await readStoredConnection();
  if (!stored) return { status: "disconnected" };
  return {
    status: stored.status || "connected",
    provider: "Kimi Code",
    expiresAt: stored.expiresAt,
    model: stored.model || kimiModel,
  };
}

async function saveConnection(token) {
  const connection = {
    status: "connected",
    model: kimiModel,
    expiresAt: token.expiresAt,
    access: await encrypt(token.access),
    refresh: await encrypt(token.refresh),
  };
  await fs.writeFile(connectionPath, JSON.stringify(connection, null, 2), { mode: 0o600 });
  return connection;
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function bodyOf(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new Error("The request body must be JSON.");
  }
}

function connectionError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function oauthClientId() {
  if (!configuredOAuthClientId) {
    throw connectionError("KIMI_OAUTH_CLIENT_ID is not configured. Add a Kimi-authorized client ID to .env, then restart Tree Chat.", 503);
  }
  return configuredOAuthClientId;
}

async function startDeviceAuthorization() {
  const clientId = oauthClientId();
  const result = await fetch(`${oauthHost}/api/oauth/device_authorization`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: clientId }),
  });
  const data = await result.json().catch(() => ({}));
  if (!result.ok || !data.device_code || !data.verification_uri_complete) {
    throw connectionError(`Kimi device authorization failed (${result.status}).`, 502);
  }
  const id = randomBytes(18).toString("base64url");
  pendingConnections.set(id, {
    clientId,
    deviceCode: data.device_code,
    verificationUri: data.verification_uri_complete,
    userCode: data.user_code,
    intervalMs: Math.max(Number(data.interval || 5) * 1000, 5000),
    nextPollAt: Date.now(),
    expiresAt: Date.now() + Number(data.expires_in || 900) * 1000,
  });
  return { id, verificationUri: data.verification_uri_complete, userCode: data.user_code, expiresAt: data.expires_in || 900 };
}

async function pollDeviceAuthorization(id) {
  const pending = pendingConnections.get(id);
  if (!pending) throw connectionError("This sign-in request has expired. Start again.", 404);
  if (Date.now() > pending.expiresAt) {
    pendingConnections.delete(id);
    return { status: "expired" };
  }
  if (Date.now() < pending.nextPollAt) return { status: "pending" };
  pending.nextPollAt = Date.now() + pending.intervalMs;

  const result = await fetch(`${oauthHost}/api/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: pending.clientId,
      device_code: pending.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  const data = await result.json().catch(() => ({}));
  if (result.ok && data.access_token && data.refresh_token) {
    pendingConnections.delete(id);
    await saveConnection({
      access: data.access_token,
      refresh: data.refresh_token,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    });
    return { status: "connected", connection: await publicConnection() };
  }
  if (data.error === "authorization_pending") return { status: "pending" };
  if (data.error === "slow_down") {
    pending.intervalMs += 5000;
    return { status: "pending" };
  }
  if (data.error === "access_denied") {
    pendingConnections.delete(id);
    return { status: "denied" };
  }
  throw connectionError(`Kimi sign-in failed: ${data.error_description || data.error || result.status}.`, 502);
}

async function refreshIfNeeded(connection) {
  if (connection.expiresAt > Date.now() + 120000) return connection;
  if (refreshPromise) return refreshPromise;
  refreshPromise = refreshConnection(connection).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

async function refreshConnection(connection) {
  const clientId = oauthClientId();
  const refresh = await decrypt(connection.refresh);
  const result = await fetch(`${oauthHost}/api/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: clientId, grant_type: "refresh_token", refresh_token: refresh }),
  });
  const data = await result.json().catch(() => ({}));
  if (!result.ok || !data.access_token || !data.refresh_token) {
    await fs.rm(connectionPath, { force: true });
    throw connectionError("Kimi authorization expired. Connect again.", 401);
  }
  await saveConnection({
    access: data.access_token,
    refresh: data.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  });
  return readStoredConnection();
}

async function streamChat(request, response) {
  const input = await bodyOf(request);
  let connection = await readStoredConnection();
  if (!connection) throw connectionError("Connect Kimi Code before sending a real message.", 401);
  connection = await refreshIfNeeded(connection);
  const access = await decrypt(connection.access);
  const kimiResponse = await fetch(`${kimiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${access}`,
    },
    body: JSON.stringify({ model: connection.model || kimiModel, stream: true, messages: buildMessages(input) }),
  });
  if (!kimiResponse.ok || !kimiResponse.body) {
    const detail = await kimiResponse.text().catch(() => "");
    throw connectionError(`Kimi request failed (${kimiResponse.status}): ${detail.slice(0, 500)}`, 502);
  }
  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const reader = kimiResponse.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      response.write(value);
    }
  } finally {
    response.end();
  }
}

async function collectStreamText(kimiResponse) {
  if (!kimiResponse.body) throw connectionError("Kimi opened a topic stream without a body.", 502);
  const reader = kimiResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let output = "";
  const consume = event => {
    const payload = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n").trim();
    if (!payload || payload === "[DONE]") return;
    let data;
    try { data = JSON.parse(payload); } catch { return; }
    if (data.error) throw connectionError(data.error.message || "Kimi topic stream failed.", 502);
    const delta = data.choices?.[0]?.delta?.content;
    output += typeof delta === "string" ? delta : Array.isArray(delta) ? delta.map(part => part.text || "").join("") : "";
  };
  const consumeAvailable = final => {
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = final ? "" : events.pop();
    for (const event of events) consume(event);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    consumeAvailable(false);
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeAvailable(true);
  return output;
}

function topicText(value, limit) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";
}

function parseTopicMetadata(content) {
  const match = typeof content === "string" && content.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    const title = topicText(parsed.title, 56);
    const subtitle = topicText(parsed.subtitle, 150);
    return title && subtitle ? { title, subtitle } : null;
  } catch {
    return null;
  }
}

async function topicMetadata(request, response) {
  const input = await bodyOf(request);
  const question = topicText(input.question, 4000);
  if (!question) throw connectionError("A first question is required to name the topic.");
  let connection = await readStoredConnection();
  if (!connection) throw connectionError("Connect Kimi Code before generating topic metadata.", 401);
  connection = await refreshIfNeeded(connection);
  const access = await decrypt(connection.access);
  const kimiResponse = await fetch(`${kimiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${access}` },
    body: JSON.stringify({
      model: connection.model || kimiModel,
      stream: true,
      temperature: 1,
      messages: [
        { role: "system", content: "Create concise metadata for a personal learning conversation. Return only valid JSON with title and subtitle. title: 2-7 words, specific topic, not a full restatement of the user's request. subtitle: one concise sentence describing the learning goal. Match the user's language." },
        { role: "user", content: question },
      ],
    }),
  });
  if (!kimiResponse.ok) {
    const detail = await kimiResponse.text().catch(() => "");
    throw connectionError(`Kimi topic metadata failed (${kimiResponse.status}): ${detail.slice(0, 400)}`, 502);
  }
  const metadata = parseTopicMetadata(await collectStreamText(kimiResponse));
  if (!metadata) throw connectionError("Kimi returned unusable topic metadata.", 502);
  return json(response, 200, metadata);
}

const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

async function serveStatic(request, response) {
  const pathname = new URL(request.url, "http://localhost").pathname;
  const clean = pathname === "/" ? "/index.html" : pathname;
  const file = path.resolve(publicDir, `.${clean}`);
  if (!file.startsWith(publicDir)) return json(response, 403, { error: "Forbidden" });
  try {
    const content = await fs.readFile(file);
    response.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(content);
  } catch {
    json(response, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/api/connection/kimi") return json(response, 200, await publicConnection());
    if (request.method === "POST" && url.pathname === "/api/connection/kimi/device") return json(response, 200, await startDeviceAuthorization());
    if (request.method === "GET" && url.pathname.startsWith("/api/connection/kimi/device/")) return json(response, 200, await pollDeviceAuthorization(url.pathname.split("/").pop()));
    if (request.method === "DELETE" && url.pathname === "/api/connection/kimi") {
      await fs.rm(connectionPath, { force: true });
      return json(response, 200, { status: "disconnected" });
    }
    if (request.method === "POST" && url.pathname === "/api/topic-metadata") return await topicMetadata(request, response);
    if (request.method === "POST" && url.pathname === "/api/chat") return await streamChat(request, response);
    return serveStatic(request, response);
  } catch (error) {
    const fetchFailed = error?.message === "fetch failed" || error?.cause?.code === "UND_ERR_CONNECT_TIMEOUT";
    const status = fetchFailed ? 502 : error.status || 500;
    const message = fetchFailed ? "Kimi is temporarily unreachable. Check your network and retry." : error.message || "Unexpected server error";
    console.error(`${request.method} ${request.url} failed:`, error?.cause?.code || error?.message || error);
    json(response, status, { error: message });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Tree Chat is running at http://127.0.0.1:${port}`);
});
