export function chatErrorOf(message) {
  if (typeof message?.error === "string" && message.error.trim()) return message.error.trim();
  const legacy = typeof message?.content === "string" && message.content.match(/^Connection issue:\s*(.+)$/s);
  return legacy ? legacy[1].trim() : "";
}

export function friendlyChatError(value) {
  const message = typeof value === "string" ? value.trim() : value?.message?.trim() || "";
  if (/fetch failed|failed to fetch|network|temporarily unreachable/i.test(message)) {
    return "Couldn’t reach Kimi. This is usually a temporary network problem. Check your connection and try again.";
  }
  if (/90 seconds|timed? out|timeout/i.test(message)) {
    return "Kimi took too long to respond. Try again; your question and branch context are still saved.";
  }
  if (/authoriz|connect Kimi|\b401\b|disconnected/i.test(message)) {
    return "Kimi is disconnected or its authorization expired. Reconnect Kimi, then try again.";
  }
  return message || "Kimi couldn’t complete this response. Try again without retyping your question.";
}
