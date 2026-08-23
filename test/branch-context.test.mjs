import test from "node:test";
import assert from "node:assert/strict";
import { buildMessages } from "../lib/branch-context.mjs";

test("root conversations keep their ordinary message history", () => {
  const messages = buildMessages({
    rootQuestion: "How does React render?",
    messages: [{ role: "user", content: "Start from the beginning" }],
  });

  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /Root learning topic: How does React render\?/);
  assert.deepEqual(messages.slice(1), [{ role: "user", content: "Start from the beginning" }]);
});

test("a highlighted branch is seeded with provenance and the real first question", () => {
  const messages = buildMessages({
    rootQuestion: "How do UI libraries update the screen?",
    branchContext: {
      sourceQuestion: "Why does React use a virtual DOM?",
      sourceResponse: "React calculates changes before it updates the real DOM.",
      selectedQuote: "calculates changes",
    },
    messages: [
      { role: "user", content: "How is that calculation performed?" },
      { role: "assistant", content: "It compares two trees." },
      { role: "user", content: "Is that always recursive?" },
    ],
  });

  assert.deepEqual(messages.map(message => message.role), ["system", "user", "assistant", "user", "assistant", "user"]);
  assert.match(messages[1].content, /Earlier question in the parent branch/);
  assert.equal(messages[2].content, "React calculates changes before it updates the real DOM.");
  assert.match(messages[3].content, /<selected_passage>\ncalculates changes\n<\/selected_passage>/);
  assert.match(messages[3].content, /Current question:\nHow is that calculation performed\?/);
  assert.equal(messages[5].content, "Is that always recursive?");
  assert.doesNotMatch(messages[5].content, /selected_passage/);
});

test("a parent question identical to the root topic is not sent twice", () => {
  const messages = buildMessages({
    rootQuestion: "How are video models trained?",
    branchContext: {
      sourceQuestion: "  HOW are video models   trained? ",
      sourceResponse: "They learn from sampled frames.",
      selectedQuote: "sampled frames",
    },
    messages: [{ role: "user", content: "How does sampling work?" }],
  });

  assert.match(messages[0].content, /Root learning topic: How are video models trained\?/);
  assert.equal(messages[1].content, "The following assistant response is source context from the parent branch.");
  assert.doesNotMatch(messages[1].content, /How are video models trained/);
});

test("the selected passage remains available when an old source response cannot be found", () => {
  const messages = buildMessages({
    branchContext: { selectedQuote: "a preserved selection", sourceQuestion: "", sourceResponse: "" },
    messages: [{ role: "user", content: "Explain it" }],
  });

  assert.equal(messages.length, 2);
  assert.match(messages[1].content, /a preserved selection/);
  assert.match(messages[1].content, /Explain it/);
});
