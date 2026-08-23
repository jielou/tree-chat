import { branchSourceContext, captureInheritedContext, createBranchThread, deepDivePrompt, sourceBranchForReturn, withInheritedBranchContexts, withoutLegacyBranchGreetings } from "./branch-state.js";
import { chatErrorOf, friendlyChatError } from "./chat-errors.js";
import { renderMarkdown } from "./markdown.js";

const storageKey = "tree-chat-local-state-v2";
const libraryKey = "tree-chat-local-library-v2";
const activeConversationKey = "tree-chat-local-active-conversation-v2";

const initialState = {
  focusedThreadId: "root",
  pinned: null,
  threads: {
    root: {
      id: "root", parentId: null, title: "New conversation", subtitle: "", topicAssigned: false, sourceQuote: null, status: "active", draft: "", messages: []
    }
  }
};
let currentConversationId = localStorage.getItem(activeConversationKey) || crypto.randomUUID();
let conversations = loadLibrary();
let state = loadState();
let selectedSource = null;
let connection = { status: "disconnected" };
let pollingTimer = null;
let railCollapsed = localStorage.getItem("tree-chat-rail-collapsed") === "true";
let minimapScale = Math.min(1.25, Math.max(.85, Number(localStorage.getItem("tree-chat-minimap-scale")) || 1));
let railSearchOpen = false;
let railSearchQuery = "";

const app = document.querySelector("#app");
const minimap = document.querySelector("#minimap");
const threadStatus = document.querySelector("#threadStatus");
const conversationRail = document.querySelector("#conversationRail");
const selectionAction = document.querySelector("#selectionAction");
const connectionDialog = document.querySelector("#connectionDialog");
const connectionButton = document.querySelector("#connectionButton");
const connectionIndicator = document.querySelector("#connectionIndicator");

function loadState() {
  try {
    const saved = withInheritedBranchContexts(withoutLegacyBranchGreetings(JSON.parse(localStorage.getItem(storageKey))));
    if (!saved?.threads?.root) return structuredClone(initialState);
    const root = saved.threads.root;
    if (root.topicAssigned === "pending") {
      const firstQuestion = root.messages?.find(message => message.role === "user")?.content;
      if (firstQuestion) Object.assign(root, topicFallback(firstQuestion));
      root.topicAssigned = true;
    }
    for (const item of Object.values(saved.threads)) {
      for (const message of item.messages || []) {
        if (!message.pending) continue;
        message.pending = false;
        message.thinking = false;
        message.content = "";
        message.error = "The previous Kimi request was interrupted before it completed.";
      }
    }
    localStorage.setItem(storageKey, JSON.stringify(saved));
    return saved;
  } catch { return structuredClone(initialState); }
}
function loadLibrary() {
  try {
    const library = (JSON.parse(localStorage.getItem(libraryKey)) || []).map(entry => ({
      ...entry,
      state: withInheritedBranchContexts(withoutLegacyBranchGreetings(entry.state)),
    }));
    localStorage.setItem(libraryKey, JSON.stringify(library));
    return library;
  } catch { return []; }
}
function saveState() {
  localStorage.setItem(storageKey, JSON.stringify(state));
  localStorage.setItem(activeConversationKey, currentConversationId);
  const snapshot = { id: currentConversationId, title: state.threads.root.title, updatedAt: Date.now(), state: structuredClone(state) };
  conversations = [snapshot, ...conversations.filter(item => item.id !== currentConversationId)].slice(0, 24);
  localStorage.setItem(libraryKey, JSON.stringify(conversations));
}
function thread(id = state.focusedThreadId) { return state.threads[id]; }
function childrenOf(id) { return Object.values(state.threads).filter(item => item.parentId === id); }
function ancestorsOf(id) { const chain = []; let current = thread(id); while (current?.parentId) { current = thread(current.parentId); if (current) chain.unshift(current); } return chain; }
function short(value, length = 56) { return value.length > length ? `${value.slice(0, length).trim()}…` : value; }
function topicPlaceholder(question) {
  return /[\u3400-\u9fff]/.test(question)
    ? { title: "新的学习主题", subtitle: "正在把你的第一个问题整理成清晰的学习路径…" }
    : { title: "New learning topic", subtitle: "Turning your first question into a focused learning path…" };
}
function topicFallback(question) {
  const compact = question.replace(/\s+/g, " ").trim();
  const quoted = compact.match(/[《“"]([^》”"]+)[》”"]/);
  const withoutLeadIn = compact.replace(/^(请|帮我|给我|能不能|可以)?(介绍一下|介绍下|讲讲|解释一下|解释下|告诉我|说说)\s*/u, "");
  const title = short((quoted?.[1] || withoutLeadIn || compact).replace(/[？?。.!！]+$/u, ""), 32);
  return /[\u3400-\u9fff]/.test(compact)
    ? { title: title || "新的学习主题", subtitle: "从你的第一个问题开始探索。" }
    : { title: title || "New learning topic", subtitle: "Explore the first question in this conversation." };
}
function escapeHtml(value) { return value.replace(/[&<>'"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;" })[char]); }

function render() {
  const active = thread();
  const parent = active.parentId ? thread(active.parentId) : null;
  const pinned = state.pinned ? resolvePinned() : null;
  document.body.classList.toggle("pin-active", Boolean(pinned));
  const classes = ["stage", parent ? "with-parent" : "", pinned ? "with-pinned" : ""].filter(Boolean).join(" ");
  const center = renderThreadPanel(active, false);
  if (pinned) app.innerHTML = `<section class="${classes}">${renderPinned(pinned)}${center}</section>`;
  else if (parent) app.innerHTML = `<section class="${classes}">${renderSource(parent, active)}${center}</section>`;
  else app.innerHTML = `<section class="${classes}">${center}</section>`;
  bindRenderedEvents();
  enablePinnedDrag();
  applyBranchHighlights();
  renderMinimap();
  renderThreadStatus();
  renderConversationRail();
}

function renderThreadPanel(item, compact) {
  const ancestors = ancestorsOf(item.id);
  const path = ancestors.map(node => node.title).join("  ›  ");
  const subtitle = item.subtitle || (path ? `A detail from ${path}` : "");
  const childCount = childrenOf(item.id).length;
  const rootCrumb = !item.parentId ? `<nav class="topic-crumb" aria-label="Topic location"><span>Tree Chat</span><b>›</b><span>Root topic</span></nav>` : "";
  const rootMeta = !item.parentId ? `<p class="topic-meta"><span>Root topic</span><b>•</b><span>${childCount} open ${childCount === 1 ? "branch" : "branches"}</span><b>•</b><span>Updated now</span></p>` : "";
  const empty = item.parentId
    ? `<section class="empty-thread"><p class="eyebrow">SELECTED PASSAGE</p><h2>What do you want to understand about it?</h2><p>Your first question will begin an independent conversation grounded in the highlighted source.</p></section>`
    : `<section class="empty-thread"><p class="eyebrow">BEGIN HERE</p><h2>Start with the question you want to hold on to.</h2><p>When a response contains a detail worth following, select that passage and create a branch without leaving this conversation behind.</p></section>`;
  const messages = item.messages.length ? item.messages.map(message => {
    const failed = Boolean(chatErrorOf(message));
    return `<article class="message ${message.role} ${message.pending ? "pending" : ""} ${failed ? "error" : ""}" data-message-id="${message.id}"><div class="message-meta">${message.role === "user" ? "YOU" : "KIMI"}</div><div class="message-content">${message.pending ? `<span class="thinking-indicator"><i></i><i></i><i></i><b>Kimi is connecting…</b></span>` : message.thinking ? `<span class="thinking-indicator"><i></i><i></i><i></i><b>Kimi is reasoning…</b></span>` : renderMessageContent(message, item, true)}</div></article>`;
  }).join("") : empty;
  return `<section class="thread-panel" data-thread-id="${item.id}">
    <header class="thread-head"><div class="topic-heading">${item.parentId ? `<p class="eyebrow">ACTIVE EXPLORATION</p>` : rootCrumb}<h1 class="thread-title">${escapeHtml(item.title)}</h1>${item.parentId ? (subtitle ? `<p class="thread-path">${escapeHtml(subtitle)}</p>` : "") : rootMeta}</div>
    <div class="panel-tools">${item.parentId ? `<button class="finish-button ${item.status === "completed" ? "completed" : ""}" data-finish-thread="${item.id}">${item.status === "completed" ? "Reopen" : "Finish"}</button>` : ""}<button class="pin-button ${state.pinned ? "active" : ""}" data-pin-thread="${item.id}">⌖&nbsp; ${state.pinned ? "Pinned" : "Pin"}</button></div></header>
    ${renderCompactThreadNavigation(item)}
    ${item.sourceQuote ? `<aside class="source-banner"><strong>CREATED FROM SELECTED TEXT</strong>${escapeHtml(item.sourceQuote)}</aside>` : ""}
    ${renderInheritedContext(item)}
    <div class="message-list">${messages}${item.summary ? `<aside class="summary-card"><strong>LEARNING RECORD</strong>${escapeHtml(item.summary)}</aside>` : ""}</div>
    ${compact ? "" : renderComposer(item)}
  </section>`;
}

function renderInheritedContext(item) {
  const context = item.inheritedContext;
  if (!item.parentId || !context) return "";
  const entries = [
    ["ROOT LEARNING TOPIC", context.rootQuestion, false],
    ...(!context.sourceQuestionRepeatsRoot ? [["PARENT QUESTION", context.sourceQuestion, false]] : []),
    ["PARENT ANSWER", context.sourceResponse, true],
    ["SELECTED PASSAGE", context.selectedQuote, false],
  ].filter(([, value]) => typeof value === "string" && value.trim());
  return `<details class="inherited-context"><summary><span><strong>INHERITED CONTEXT</strong><small>Fixed when this child was created</small></span><b>${entries.length} ${entries.length === 1 ? "item" : "items"}</b></summary><div class="inherited-context-body">${entries.map(([label, value, markdown]) => `<section class="inherited-context-item ${label === "PARENT ANSWER" ? "parent-answer" : ""}"><h3>${label}</h3><div class="inherited-context-value">${markdown ? renderMarkdown(value) : escapeHtml(value)}</div></section>`).join("")}</div></details>`;
}

function renderComposer(item) {
  const busy = item.messages.some(message => message.pending || message.thinking);
  return `<form class="composer" data-composer="${item.id}"><div class="composer-box"><textarea aria-label="Message ${escapeHtml(item.title)}" placeholder="Continue this thread…" ${busy ? "disabled" : ""}>${escapeHtml(item.draft || "")}</textarea><div class="composer-bottom"><span class="composer-hint">Enter to send · Shift+Enter for a new line</span><button class="send-button" type="submit" aria-label="Send message" ${busy ? "disabled" : ""}>Send ↵</button></div></div></form>`;
}

function renderCompactThreadNavigation(item) {
  const parent = item.parentId ? thread(item.parentId) : null;
  const branches = parent ? childrenOf(parent.id) : childrenOf(item.id);
  if (!parent && !branches.length) return "";
  const links = [
    ...(parent ? [{ ...parent, compactLabel: "Parent" }] : []),
    ...branches.map(branch => ({ ...branch, compactLabel: branch.id === item.id ? "Current" : branch.status === "completed" ? "Complete" : "In progress" })),
  ];
  return `<details class="compact-thread-nav"><summary>Conversation paths <span>${branches.length}</span></summary><div>${links.map(link => `<button class="${link.id === item.id ? "current" : ""}" data-focus-thread="${link.id}"><span>${escapeHtml(short(link.title, 34))}</span><small>${link.compactLabel}</small></button>`).join("")}</div></details>`;
}

function renderSource(parent, active) {
  const source = active.sourceQuote || "This branch was created from the parent conversation.";
  return `<aside class="source-panel linked-source"><div class="source-panel-head"><p class="side-title">SOURCE / PARENT</p><button class="source-pin" data-pin-thread="${parent.id}">Pin parent</button></div><button class="source-click" data-focus-thread="${parent.id}"><h2 class="source-name">${escapeHtml(parent.title)}</h2><div class="source-quote"><mark>“${escapeHtml(short(source, 170))}”</mark></div><p class="source-open">Return to parent →</p></button><div class="lineage-tree"><p class="side-title">TREE PATH</p><button class="lineage-node" data-focus-thread="${parent.id}"><i></i>${escapeHtml(short(parent.title, 24))}</button><div class="lineage-edge"><span></span><button class="lineage-node current" data-focus-thread="${active.id}"><i></i>${escapeHtml(short(active.title, 24))}</button></div></div></aside>`;
}

function renderBranchDock(item) {
  const branches = childrenOf(item.id);
  const cards = branches.length ? branches.map(branch => {
    const last = branch.messages.at(-1)?.content || "No question yet";
    return `<button class="branch-card" data-focus-thread="${branch.id}"><span class="branch-status ${branch.status}">${branch.status}</span><span class="branch-name">${escapeHtml(branch.title)}</span><span class="branch-last">${escapeHtml(short(last, 70))}</span></button>`;
  }).join("") : `<p class="empty-branches">Select text in a Kimi response when a detail deserves its own path.</p>`;
  return `<aside class="branch-dock"><p class="side-title">OPEN PATHS</p>${cards}</aside>`;
}

function resolvePinned() {
  if (state.pinned.type === "thread") return { type: "thread", thread: thread(state.pinned.id) };
  const holder = Object.values(state.threads).find(item => item.messages.some(message => message.id === state.pinned.id));
  const message = holder?.messages.find(item => item.id === state.pinned.id);
  return holder && message ? { type: "message", thread: holder, message } : null;
}

function renderPinned(value) {
  const content = value.type === "thread"
    ? `<div class="message-list">${value.thread.messages.map(message => `<article class="message ${message.role} ${chatErrorOf(message) ? "error" : ""}"><div class="message-meta">${message.role === "user" ? "YOU" : "KIMI"}</div><div class="message-content">${renderMessageContent(message, value.thread, false)}</div></article>`).join("")}</div>`
    : `<article class="message ${value.message.role} ${chatErrorOf(value.message) ? "error" : ""}"><div class="message-meta">${value.message.role === "user" ? "YOU" : "KIMI"}</div><div class="message-content">${renderMessageContent(value.message, value.thread, false)}</div></article>`;
  const x = Number.isFinite(state.pinned?.x) ? state.pinned.x : 16;
  const y = Number.isFinite(state.pinned?.y) ? state.pinned.y : 82;
  return `<aside class="pinned-panel floating-pinned" style="left:${x}px;top:${y}px"><header class="pinned-head" data-pin-drag-handle><div><p class="side-title">PINNED REFERENCE</p><h2 class="source-name">${escapeHtml(value.thread.title)}</h2></div><button class="unpin" data-unpin>Unpin</button></header>${content}</aside>`;
}

function enablePinnedDrag() {
  const panel = app.querySelector(".floating-pinned");
  const handle = panel?.querySelector("[data-pin-drag-handle]");
  if (!panel || !handle) return;
  handle.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const panelRect = panel.getBoundingClientRect();
    const originX = panelRect.left;
    const originY = panelRect.top;
    handle.setPointerCapture(event.pointerId);
    const move = moveEvent => {
      // Keep the reference in its dedicated left lane so it never covers the reading surface.
      const maxX = Math.min(380, Math.max(12, window.innerWidth - panel.offsetWidth - 12));
      const maxY = Math.max(12, window.innerHeight - panel.offsetHeight - 12);
      const x = Math.min(maxX, Math.max(12, originX + moveEvent.clientX - startX));
      const y = Math.min(maxY, Math.max(12, originY + moveEvent.clientY - startY));
      panel.style.left = `${x}px`;
      panel.style.top = `${y}px`;
    };
    const finish = finishEvent => {
      handle.releasePointerCapture(finishEvent.pointerId);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      state.pinned = { ...state.pinned, x: Math.round(panel.getBoundingClientRect().left), y: Math.round(panel.getBoundingClientRect().top) };
      saveState();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish, { once: true });
  });
}

function bindRenderedEvents() {
  document.querySelectorAll("[data-focus-thread]").forEach(button => button.addEventListener("click", () => focusThreadById(button.dataset.focusThread)));
  document.querySelectorAll("[data-pin-thread]").forEach(button => button.addEventListener("click", () => {
    state.pinned = state.pinned?.type === "thread" && state.pinned.id === button.dataset.pinThread
      ? null
      : { type: "thread", id: button.dataset.pinThread, x: 16, y: 82 };
    saveState(); render();
  }));
  document.querySelectorAll("[data-finish-thread]").forEach(button => button.addEventListener("click", () => {
    const item = thread(button.dataset.finishThread);
    if (item.status === "completed") { item.status = "active"; item.summary = null; }
    else { item.status = "completed"; item.summary = createLearningRecord(item); }
    saveState(); render();
  }));
  document.querySelector("[data-unpin]")?.addEventListener("click", () => { state.pinned = null; saveState(); render(); });
  document.querySelectorAll("[data-retry-message]").forEach(button => button.addEventListener("click", () => retryMessage(button.dataset.retryThread, button.dataset.retryMessage)));
  document.querySelectorAll("[data-error-connection]").forEach(button => button.addEventListener("click", () => connectionButton.click()));
  document.querySelectorAll("[data-composer]").forEach(form => {
    const textarea = form.querySelector("textarea");
    form.addEventListener("submit", event => sendMessage(event, form));
    textarea.addEventListener("input", () => {
      const item = thread(form.dataset.composer);
      if (!item) return;
      item.draft = textarea.value;
      saveState();
    });
    textarea.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      if (textarea.value.trim() && !textarea.disabled) form.requestSubmit();
    });
  });
}

function focusThreadById(targetThreadId) {
  const returnBranchId = sourceBranchForReturn(thread(), targetThreadId);
  state.focusedThreadId = targetThreadId;
  saveState();
  render();
  if (returnBranchId) {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => revealBranchSource(returnBranchId)));
  }
}

function revealBranchSource(branchId) {
  const branch = state.threads[branchId];
  const highlights = [...document.querySelectorAll("[data-branch-highlight]")]
    .filter(element => element.dataset.branchHighlight === branchId);
  const sourceMessage = branch?.sourceMessageId
    ? [...document.querySelectorAll("[data-message-id]")].find(element => element.dataset.messageId === branch.sourceMessageId)
    : null;
  const target = highlights[0] || sourceMessage;
  if (!target) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center", inline: "nearest" });
  for (const element of highlights.length ? highlights : [target]) element.classList.add("return-source-target");
  if (highlights[0]) highlights[0].focus({ preventScroll: true });
  window.setTimeout(() => {
    for (const element of highlights.length ? highlights : [target]) element.classList.remove("return-source-target");
  }, reduceMotion ? 300 : 1800);
}

function createLearningRecord(item) {
  const questions = item.messages.filter(message => message.role === "user").map(message => short(message.content, 85));
  const origin = item.sourceQuote ? `Started from: “${short(item.sourceQuote, 110)}”` : "Independent exploration.";
  return `${origin}\n\nQuestions explored: ${questions.length ? questions.join(" · ") : "No follow-up question recorded yet."}\n\nThis is a local V1 record. A connected agent can replace it with a synthesized learning summary.`;
}

function renderMinimap() {
  const root = thread("root");
  const renderNode = node => {
    const children = childrenOf(node.id);
    const stateClass = node.status === "completed" ? "completed" : "in-progress";
    const current = node.id === state.focusedThreadId ? "current" : "";
    return `<li class="map-item ${stateClass} ${current}"><button class="map-node" data-map-node="${node.id}"><i></i><span>${escapeHtml(short(node.title, 29))}</span>${node.status === "completed" ? "<b>✓</b>" : ""}</button>${children.length ? `<ul>${children.map(renderNode).join("")}</ul>` : ""}</li>`;
  };
  minimap.innerHTML = `<div class="minimap-heading"><h2>Tree minimap</h2><div class="minimap-zoom"><button data-minimap-zoom="-" aria-label="Zoom out">−</button><output>${Math.round(minimapScale * 100)}%</output><button data-minimap-zoom="+" aria-label="Zoom in">＋</button></div></div><div class="tree-map" style="font-size:${Math.round(12 * minimapScale)}px"><ul>${renderNode(root)}</ul></div><div class="minimap-legend"><span class="current"><i></i>Current</span><span><i></i>In progress</span><span class="completed"><i></i>Complete</span></div><p class="minimap-note">Click a node to jump to that thread.</p>`;
  minimap.querySelectorAll("[data-map-node]").forEach(node => node.addEventListener("click", () => focusThreadById(node.dataset.mapNode)));
  minimap.querySelectorAll("[data-minimap-zoom]").forEach(button => button.addEventListener("click", () => {
    minimapScale = Math.min(1.25, Math.max(.85, Math.round((minimapScale + (button.dataset.minimapZoom === "+" ? .1 : -.1)) * 100) / 100));
    localStorage.setItem("tree-chat-minimap-scale", String(minimapScale));
    renderMinimap();
  }));
}

function renderThreadStatus() {
  const active = thread();
  const openBranches = childrenOf(active.id);
  const card = branch => {
    const lastQuestion = branch.messages.filter(message => message.role === "user").at(-1)?.content;
    const detail = lastQuestion || branch.sourceQuote || "A new independent exploration.";
    const label = branch.status === "completed" ? "Complete" : "In progress";
    return `<button class="branch-summary-card ${branch.status}" data-focus-thread="${branch.id}"><span class="branch-dot"></span><span class="branch-summary-copy"><strong>${escapeHtml(short(branch.title, 30))}</strong><small>${escapeHtml(short(detail, 52))}</small><em>Updated now</em></span><span class="branch-summary-state">${label}</span><span class="branch-arrow">→</span></button>`;
  };
  threadStatus.innerHTML = `<div class="right-card-head"><h2>Open branches</h2><span class="branch-count">${openBranches.length}</span></div>${openBranches.length ? `<div class="branch-summary-list">${openBranches.map(card).join("")}</div>` : `<p class="empty-right-branches">Select a response passage to begin a parallel path.</p>`}`;
  threadStatus.querySelectorAll("[data-focus-thread]").forEach(button => button.addEventListener("click", () => focusThreadById(button.dataset.focusThread)));
}

function renderConversationRail() {
  const entries = [{ id: currentConversationId, title: state.threads.root.title, updatedAt: Date.now(), state }, ...conversations.filter(item => item.id !== currentConversationId)];
  const normalizedQuery = railSearchQuery.trim().toLocaleLowerCase();
  const visibleEntries = normalizedQuery ? entries.filter(entry => entry.title.toLocaleLowerCase().includes(normalizedQuery)) : entries;
  conversationRail.classList.toggle("collapsed", railCollapsed);
  document.body.classList.toggle("rail-collapsed", railCollapsed);
  conversationRail.innerHTML = `<div class="rail-brand"><div class="rail-logo"><img src="/assets/tree-chat-logo.png" alt=""></div><span>Tree Chat <em>v0.0.1</em></span><button class="rail-collapse" title="${railCollapsed ? "Expand" : "Collapse"} conversations">${railCollapsed ? "›" : "‹"}</button></div><button class="new-conversation" data-new-conversation><b>＋</b><span>New Chat</span><kbd>⌘ K</kbd></button><div class="rail-section-head"><span>Recent Chats</span><button data-toggle-search title="Search chats" aria-label="Search chats">${railSearchOpen ? "×" : "⌕"}</button></div>${railSearchOpen ? `<label class="conversation-search"><span>Search chats</span><input type="search" placeholder="Search titles…" value="${escapeHtml(railSearchQuery)}"></label>` : ""}<div class="conversation-list">${visibleEntries.map(entry => `<div class="conversation-item ${entry.id === currentConversationId ? "current" : ""}"><button class="conversation-load" data-load-conversation="${entry.id}"><i>▱</i><span>${escapeHtml(entry.title)}</span><small>${entry.id === currentConversationId ? "now" : relativeTime(entry.updatedAt)}</small></button><button class="conversation-delete" data-delete-conversation="${entry.id}" title="Delete chat" aria-label="Delete ${escapeHtml(entry.title)}">⌫</button></div>`).join("")}${visibleEntries.length ? "" : `<p class="conversation-empty">No matching chats</p>`}</div><button class="rail-connection" data-open-connection><span class="connection-dot ${connection.status === "connected" ? "connected" : ""}"></span>${connection.status === "connected" ? "Kimi connected" : "Connect Kimi"}</button>`;
  conversationRail.querySelector(".rail-collapse").addEventListener("click", () => { railCollapsed = !railCollapsed; localStorage.setItem("tree-chat-rail-collapsed", String(railCollapsed)); renderConversationRail(); });
  conversationRail.querySelector("[data-new-conversation]").addEventListener("click", createNewConversation);
  conversationRail.querySelector("[data-toggle-search]").addEventListener("click", () => {
    railSearchOpen = !railSearchOpen;
    if (!railSearchOpen) railSearchQuery = "";
    renderConversationRail();
    conversationRail.querySelector(".conversation-search input")?.focus();
  });
  const searchInput = conversationRail.querySelector(".conversation-search input");
  searchInput?.addEventListener("input", () => {
    railSearchQuery = searchInput.value;
    renderConversationRail();
    const nextInput = conversationRail.querySelector(".conversation-search input");
    nextInput?.focus();
    nextInput?.setSelectionRange(railSearchQuery.length, railSearchQuery.length);
  });
  conversationRail.querySelectorAll("[data-load-conversation]").forEach(button => button.addEventListener("click", () => {
    const entry = entries.find(item => item.id === button.dataset.loadConversation);
    if (!entry) return;
    currentConversationId = entry.id;
    state = structuredClone(entry.state);
    saveState();
    render();
  }));
  conversationRail.querySelectorAll("[data-delete-conversation]").forEach(button => button.addEventListener("click", () => {
    const id = button.dataset.deleteConversation;
    const entry = entries.find(item => item.id === id);
    if (!entry || !window.confirm(`Delete “${entry.title}”? This removes its messages and branches from this computer.`)) return;
    const remaining = entries.filter(item => item.id !== id);
    conversations = remaining.map(item => ({ ...item, state: structuredClone(item.state) }));
    localStorage.setItem(libraryKey, JSON.stringify(conversations));
    if (id === currentConversationId) {
      const next = remaining[0];
      if (next) { currentConversationId = next.id; state = structuredClone(next.state); localStorage.setItem(activeConversationKey, currentConversationId); localStorage.setItem(storageKey, JSON.stringify(state)); }
      else { currentConversationId = crypto.randomUUID(); state = structuredClone(initialState); saveState(); }
    }
    render();
  }));
  conversationRail.querySelector("[data-open-connection]").addEventListener("click", () => connectionButton.click());
}

function createNewConversation() {
  currentConversationId = crypto.randomUUID();
  state = structuredClone(initialState);
  railSearchOpen = false;
  railSearchQuery = "";
  saveState();
  render();
  document.querySelector("[data-composer] textarea")?.focus();
}

function relativeTime(time) {
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

document.addEventListener("selectionchange", () => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.toString().trim().length < 2) return hideSelectionAction();
  const range = selection.getRangeAt(0);
  const elementFor = node => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const startMessage = elementFor(range.startContainer)?.closest?.(".message.assistant");
  const endMessage = elementFor(range.endContainer)?.closest?.(".message.assistant");
  if (!startMessage || startMessage !== endMessage || startMessage.classList.contains("error") || !document.contains(startMessage)) return hideSelectionAction();
  const message = startMessage;
  const rect = range.getBoundingClientRect();
  if (!rect.width) return hideSelectionAction();
  const content = message.querySelector(".message-content");
  const before = range.cloneRange();
  before.selectNodeContents(content);
  before.setEnd(range.startContainer, range.startOffset);
  const rawQuote = selection.toString();
  const quote = rawQuote.trim();
  selectedSource = { quote, messageId: message.dataset.messageId, threadId: message.closest("[data-thread-id]")?.dataset.threadId, sourceStart: before.toString().length + rawQuote.indexOf(quote) };
  selectionAction.hidden = false;
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - selectionAction.offsetWidth - 12));
  const top = Math.max(selectionAction.offsetHeight + 12, rect.top - 4);
  selectionAction.style.left = `${left}px`;
  selectionAction.style.top = `${top}px`;
});
document.addEventListener("pointerdown", event => {
  if (!selectionAction.hidden && !selectionAction.contains(event.target)) hideSelectionAction();
}, true);
function hideSelectionAction() { selectionAction.hidden = true; selectedSource = null; }
selectionAction.addEventListener("mousedown", event => event.preventDefault());
selectionAction.querySelectorAll("[data-selection-action]").forEach(button => button.addEventListener("click", () => {
  if (!selectedSource) return;
  const source = selectedSource;
  const id = crypto.randomUUID();
  const title = short(source.quote.replace(/\s+/g, " "), 38);
  const branch = createBranchThread({ id, title, source });
  branch.inheritedContext = captureInheritedContext(branch, state.threads);
  const shouldDeepDive = button.dataset.selectionAction === "deep-dive";
  if (shouldDeepDive) {
    const parentUserMessage = branchSourceContext(branch, state.threads)?.sourceQuestion || "";
    branch.draft = deepDivePrompt(parentUserMessage, source.quote);
  }
  state.threads[id] = branch;
  state.focusedThreadId = id;
  saveState();
  window.getSelection().removeAllRanges();
  hideSelectionAction();
  render();
  if (shouldDeepDive) document.querySelector(`[data-composer="${id}"]`)?.requestSubmit();
}));

async function sendMessage(event, form) {
  event.preventDefault();
  const textarea = form.querySelector("textarea");
  const content = textarea.value.trim();
  if (!content) return;
  const active = thread(form.dataset.composer);
  active.draft = "";
  active.messages.push({ id: crypto.randomUUID(), role: "user", content });
  const isFirstRootQuestion = active.id === "root" && !active.topicAssigned && active.messages.filter(message => message.role === "user").length === 1;
  if (isFirstRootQuestion) {
    Object.assign(active, topicPlaceholder(content));
    active.topicAssigned = "pending";
  }
  const answer = { id: crypto.randomUUID(), role: "assistant", content: "", pending: true };
  active.messages.push(answer); textarea.value = ""; saveState(); render();
  setComposerBusy(active.id, true);
  if (isFirstRootQuestion) void assignRootTopic(active, content);
  try {
    if (connection.status === "connected") await streamKimi(active, answer);
    else await demoStream(answer, active);
  } catch (error) {
    answer.pending = false; answer.thinking = false; answer.content = ""; answer.error = error.message || "Kimi couldn’t complete this response.";
  }
  saveState(); render();
}

async function retryMessage(threadId, messageId) {
  const item = thread(threadId);
  const answer = item?.messages.find(message => message.id === messageId && message.role === "assistant");
  if (!item || !answer || item.messages.at(-1) !== answer || item.messages.some(message => message !== answer && (message.pending || message.thinking))) return;
  answer.content = "";
  answer.error = null;
  answer.pending = true;
  answer.thinking = false;
  saveState();
  render();
  try {
    await loadConnection();
    renderConversationRail();
    if (connection.status !== "connected") throw new Error("Kimi is disconnected. Reconnect Kimi, then retry.");
    await streamKimi(item, answer);
  } catch (error) {
    answer.pending = false;
    answer.thinking = false;
    answer.content = "";
    answer.error = error.message || "Kimi couldn’t complete this response.";
  }
  saveState();
  render();
}

function setComposerBusy(threadId, busy) {
  const form = document.querySelector(`[data-composer="${threadId}"]`);
  const textarea = form?.querySelector("textarea");
  const button = form?.querySelector(".send-button");
  if (textarea) textarea.disabled = busy;
  if (button) button.disabled = busy;
}

async function assignRootTopic(active, question) {
  try {
    const topic = await api("/api/topic-metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    if (state.threads.root !== active || active.messages.find(message => message.role === "user")?.content !== question) return;
    if (typeof topic.title === "string" && topic.title.trim()) active.title = short(topic.title.trim(), 56);
    if (typeof topic.subtitle === "string" && topic.subtitle.trim()) active.subtitle = short(topic.subtitle.trim(), 150);
    active.topicAssigned = true;
  } catch {
    Object.assign(active, topicFallback(question));
    active.topicAssigned = true;
  }
  saveState(); render();
}

async function demoStream(answer, active) {
  const source = active.sourceQuote ? `You are exploring: “${short(active.sourceQuote, 125)}”\n\n` : "";
  const prompt = active.messages.at(-2)?.content || "";
  const text = `${source}This is a local demo response. The important interaction to test is that this explanation belongs only to “${active.title}”. You can keep asking here, return to its parent, or select a passage in this response to open another independent branch.\n\nYour latest question was: “${prompt}”`;
  for (const token of text.match(/\S+\s*/g) || []) { answer.pending = false; answer.content += token; renderMessageInPlace(answer.id, answer.content); await new Promise(resolve => setTimeout(resolve, 13)); }
}

async function streamKimi(active, answer) {
  const rootQuestion = active.inheritedContext?.rootQuestion || thread("root").messages.find(message => message.role === "user")?.content;
  const branchContext = branchSourceContext(active, state.threads);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 90000);
  let response;
  try {
    response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal, body: JSON.stringify({ rootQuestion, branchContext, messages: active.messages.filter(message => message.id !== answer.id).map(({ role, content }) => ({ role, content })) }) });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Kimi did not finish within 90 seconds. Please retry.");
    throw error;
  }
  if (!response.ok) {
    window.clearTimeout(timeout);
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { await loadConnection(); renderConversationRail(); }
    throw new Error(data.error || "Kimi did not accept the request.");
  }
  if (!response.body) { window.clearTimeout(timeout); throw new Error("Kimi opened a response without a stream."); }
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let receivedText = false;
  const consumeEvent = event => {
    const payload = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n").trim();
    if (!payload || payload === "[DONE]") return;
    let data;
    try { data = JSON.parse(payload); } catch { throw new Error("Kimi sent an unreadable streaming event."); }
    if (data.error) throw new Error(data.error.message || String(data.error));
    const delta = data.choices?.[0]?.delta?.content;
    const reasoning = data.choices?.[0]?.delta?.reasoning_content;
    const text = typeof delta === "string" ? delta : Array.isArray(delta) ? delta.map(part => part.text || "").join("") : "";
    if (typeof reasoning === "string" && reasoning && !receivedText && (answer.pending || !answer.thinking)) {
      answer.pending = false; answer.thinking = true; renderMessageInPlace(answer.id, answer.content, true);
    }
    if (text) { receivedText = true; answer.pending = false; answer.thinking = false; answer.content += text; renderMessageInPlace(answer.id, answer.content); }
  };
  const consumeAvailableEvents = final => {
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = final ? "" : events.pop();
    for (const event of events) consumeEvent(event);
  };
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true });
      consumeAvailableEvents(false);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeAvailableEvents(true);
    if (!receivedText) throw new Error("Kimi completed the stream without visible answer text. Please retry; the response was not saved as a blank message.");
  } catch (error) {
    if (controller.signal.aborted || error.name === "AbortError") throw new Error("Kimi did not finish within 90 seconds. Please retry.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

document.addEventListener("keydown", event => {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
  event.preventDefault();
  createNewConversation();
});

function renderMessageInPlace(id, content, thinking = false) {
  const message = document.querySelector(`[data-message-id="${id}"]`);
  const element = message?.querySelector(".message-content");
  if (message) message.classList.toggle("pending", thinking === false && !content);
  if (element) element.innerHTML = thinking ? `<span class="thinking-indicator"><i></i><i></i><i></i><b>Kimi is reasoning…</b></span>` : renderMarkdown(content);
}

function renderMessageContent(message, owner = null, allowRetry = false) {
  const error = chatErrorOf(message);
  if (!error) return renderMarkdown(message.content);
  const canRetry = allowRetry && owner?.messages.at(-1) === message && !owner.messages.some(item => item !== message && (item.pending || item.thinking));
  return `<section class="chat-error" role="status"><strong>Response interrupted</strong><p>${escapeHtml(friendlyChatError(error))}</p><div class="chat-error-actions">${canRetry ? `<button class="retry-response" type="button" data-retry-thread="${owner.id}" data-retry-message="${message.id}">↻&nbsp; Retry</button>` : ""}<button class="connection-settings" type="button" data-error-connection>Connection settings</button></div></section>`;
}

function applyBranchHighlights() {
  for (const branch of Object.values(state.threads)) {
    if (!branch.parentId || !branch.sourceQuote) continue;
    let sourceMessageId = branch.sourceMessageId;
    let content = sourceMessageId ? document.querySelector(`[data-message-id="${sourceMessageId}"] .message-content`) : null;
    if (!content) {
      const parent = thread(branch.parentId);
      const sourceMessage = parent?.messages.find(message => message.role === "assistant" && message.content.includes(branch.sourceQuote));
      if (!sourceMessage) continue;
      sourceMessageId = sourceMessage.id;
      content = document.querySelector(`[data-message-id="${sourceMessageId}"] .message-content`);
    }
    if (!content) continue;
    let start = Number.isInteger(branch.sourceStart) ? branch.sourceStart : content.textContent.indexOf(branch.sourceQuote);
    if (start < 0) start = content.textContent.indexOf(branch.sourceQuote.replace(/\s+/g, " "));
    if (start < 0) continue;
    wrapTextRange(content, start, start + branch.sourceQuote.length, branch.id);
  }
}

function wrapTextRange(container, start, end, branchId) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) { return node.parentElement?.closest(".branch-reference") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; }
  });
  const nodes = [];
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const nodeStart = offset;
    const nodeEnd = offset + node.nodeValue.length;
    if (nodeEnd > start && nodeStart < end) nodes.push({ node, nodeStart, nodeEnd });
    offset = nodeEnd;
  }
  for (const { node, nodeStart } of nodes.reverse()) {
    const range = document.createRange();
    range.setStart(node, Math.max(0, start - nodeStart));
    range.setEnd(node, Math.min(node.nodeValue.length, end - nodeStart));
    const mark = document.createElement("mark");
    mark.className = "branch-source-highlight";
    mark.dataset.branchHighlight = branchId;
    mark.setAttribute("role", "button");
    mark.tabIndex = 0;
    mark.title = "Open the branch created from this passage";
    const openBranch = () => { state.focusedThreadId = branchId; saveState(); render(); };
    mark.addEventListener("click", event => {
      if (window.getSelection()?.toString()) return;
      event.stopPropagation(); openBranch();
    });
    mark.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openBranch(); } });
    range.surroundContents(mark);
  }
}

async function api(url, options) { const response = await fetch(url, options); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || "Request failed"); return data; }
async function loadConnection() {
  try { connection = await api("/api/connection/kimi"); } catch { connection = { status: "disconnected" }; }
  connectionIndicator.textContent = connection.status === "connected" ? "Kimi connected" : "Demo mode";
  connectionIndicator.classList.toggle("connected", connection.status === "connected");
}
connectionButton.addEventListener("click", async () => { await loadConnection(); renderConnectionDialog(); connectionDialog.showModal(); });
function renderConnectionDialog(message = "") {
  const stateBox = document.querySelector("#connectionDialogState");
  const start = document.querySelector("#startConnection"); const disconnect = document.querySelector("#disconnectButton");
  if (connection.status === "connected") { stateBox.innerHTML = `<div class="auth-code">Connected to Kimi Code.<br><strong>${escapeHtml(connection.model || "Kimi")}</strong></div>`; start.hidden = true; disconnect.hidden = false; }
  else { stateBox.innerHTML = message ? `<div class="auth-code">${escapeHtml(message)}</div>` : ""; start.hidden = false; disconnect.hidden = true; }
}
document.querySelector("#startConnection").addEventListener("click", async () => {
  const authTab = window.open("about:blank", "_blank");
  try {
    const device = await api("/api/connection/kimi/device", { method: "POST" });
    if (authTab) authTab.location.href = device.verificationUri;
    renderDeviceCode(device);
    pollingTimer = window.setInterval(async () => {
      try {
        const result = await api(`/api/connection/kimi/device/${device.id}`);
        if (result.status === "connected") { clearInterval(pollingTimer); connection = result.connection; await loadConnection(); renderConnectionDialog(); renderConversationRail(); }
        if (["expired", "denied"].includes(result.status)) { clearInterval(pollingTimer); renderConnectionDialog(result.status === "denied" ? "Kimi authorization was denied." : "This sign-in code expired. Start again."); }
      } catch (error) { clearInterval(pollingTimer); renderConnectionDialog(error.message); }
    }, 3000);
  } catch (error) { if (authTab) authTab.close(); renderConnectionDialog(error.message); }
});
document.querySelector("#disconnectButton").addEventListener("click", async () => { await api("/api/connection/kimi", { method: "DELETE" }); connection = { status: "disconnected" }; await loadConnection(); renderConnectionDialog(); renderConversationRail(); });
connectionDialog.addEventListener("close", () => { if (pollingTimer) { clearInterval(pollingTimer); pollingTimer = null; } });

function renderDeviceCode(device) {
  const stateBox = document.querySelector("#connectionDialogState");
  const start = document.querySelector("#startConnection");
  start.hidden = true;
  stateBox.innerHTML = `<div class="auth-code">Open Kimi, sign in, then enter this code:<strong>${escapeHtml(device.userCode)}</strong><a class="verification-link" href="${escapeHtml(device.verificationUri)}" target="_blank" rel="noopener noreferrer">Open Kimi authorization ↗</a><span class="auth-waiting">Waiting for authorization…</span></div>`;
}

await loadConnection();
render();
