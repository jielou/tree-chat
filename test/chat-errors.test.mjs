import test from "node:test";
import assert from "node:assert/strict";
import { chatErrorOf, friendlyChatError } from "../public/chat-errors.js";

test("recognizes both structured and legacy saved chat failures", () => {
  assert.equal(chatErrorOf({ error: "fetch failed", content: "" }), "fetch failed");
  assert.equal(chatErrorOf({ content: "Connection issue: fetch failed" }), "fetch failed");
  assert.equal(chatErrorOf({ content: "A normal answer" }), "");
});

test("turns transport failures into actionable copy", () => {
  assert.match(friendlyChatError("fetch failed"), /temporary network problem/);
  assert.match(friendlyChatError("Kimi did not finish within 90 seconds"), /question and branch context are still saved/);
  assert.match(friendlyChatError("Kimi authorization expired"), /Reconnect Kimi/);
});
