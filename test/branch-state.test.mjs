import test from "node:test";
import assert from "node:assert/strict";
import {
  LEGACY_BRANCH_GREETING,
  branchSourceContext,
  captureInheritedContext,
  createBranchThread,
  deepDivePrompt,
  sourceBranchForReturn,
  withInheritedBranchContexts,
  withoutLegacyBranchGreeting,
  withoutLegacyBranchGreetings,
} from "../public/branch-state.js";

test("deep dive prompts follow the parent user's language", () => {
  assert.match(deepDivePrompt("我想学习视频智能体", "VideoAgent (CVPR 2024)"), /深入解释/);
  assert.match(deepDivePrompt("Explain temporal reasoning", "时序推理"), /Explain the selected passage in depth/);
  assert.match(deepDivePrompt("", "时序推理"), /深入解释/);
});

test("new highlighted branches start without a synthetic assistant message", () => {
  const branch = createBranchThread({
    id: "branch-1",
    title: "selected detail",
    source: { threadId: "root", messageId: "answer-1", quote: "selected detail", sourceStart: 12 },
  });

  assert.deepEqual(branch.messages, []);
  assert.equal(branch.parentId, "root");
  assert.equal(branch.sourceMessageId, "answer-1");
  assert.equal(branch.sourceQuote, "selected detail");
  assert.equal(branch.draft, "");
});

test("return navigation identifies only the highlighted child whose parent is opening", () => {
  const child = { id: "branch-1", parentId: "root", sourceQuote: "selected detail" };
  assert.equal(sourceBranchForReturn(child, "root"), "branch-1");
  assert.equal(sourceBranchForReturn(child, "another-thread"), null);
  assert.equal(sourceBranchForReturn({ ...child, sourceQuote: "" }, "root"), null);
  assert.equal(sourceBranchForReturn({ id: "root", parentId: null }, "root"), null);
});

test("saved branches lose only the obsolete first greeting", () => {
  const realReply = { id: "answer-2", role: "assistant", content: "A real answer" };
  const migrated = withoutLegacyBranchGreeting({
    id: "branch-1",
    parentId: "root",
    messages: [
      { id: "legacy", role: "assistant", content: LEGACY_BRANCH_GREETING },
      { id: "question", role: "user", content: "Explain this" },
      realReply,
    ],
  });

  assert.deepEqual(migrated.messages, [
    { id: "question", role: "user", content: "Explain this" },
    realReply,
  ]);
  assert.equal(withoutLegacyBranchGreeting({ id: "root", parentId: null, messages: [{ role: "assistant", content: LEGACY_BRANCH_GREETING }] }).messages.length, 1);
});

test("all branches in a saved conversation are migrated together", () => {
  const migrated = withoutLegacyBranchGreetings({
    focusedThreadId: "branch-2",
    threads: {
      root: { id: "root", parentId: null, messages: [] },
      "branch-1": { id: "branch-1", parentId: "root", messages: [{ role: "assistant", content: LEGACY_BRANCH_GREETING }] },
      "branch-2": { id: "branch-2", parentId: "root", messages: [{ role: "assistant", content: LEGACY_BRANCH_GREETING }, { role: "user", content: "Real question" }] },
    },
  });

  assert.deepEqual(migrated.threads["branch-1"].messages, []);
  assert.deepEqual(migrated.threads["branch-2"].messages, [{ role: "user", content: "Real question" }]);
  assert.equal(migrated.focusedThreadId, "branch-2");
});

test("branch source context includes the nearest parent question and full answer", () => {
  const threads = {
    root: {
      messages: [
        { id: "q1", role: "user", content: "What is a virtual DOM?" },
        { id: "a1", role: "assistant", content: "It is an in-memory UI representation used to calculate changes before updating the DOM." },
      ],
    },
  };
  const context = branchSourceContext({
    parentId: "root",
    sourceMessageId: "a1",
    sourceQuote: "calculate changes",
  }, threads);

  assert.deepEqual(context, {
    selectedQuote: "calculate changes",
    sourceQuestion: "What is a virtual DOM?",
    sourceResponse: "It is an in-memory UI representation used to calculate changes before updating the DOM.",
  });
});

test("branch source context uses the user message immediately before the selected answer", () => {
  const threads = {
    root: {
      messages: [
        { id: "q1", role: "user", content: "Start in English" },
        { id: "a1", role: "assistant", content: "First answer" },
        { id: "q2", role: "user", content: "请继续解释视频模型" },
        { id: "a2", role: "assistant", content: "VideoAgent coordinates perception and reasoning." },
      ],
    },
  };
  const context = branchSourceContext({
    parentId: "root",
    sourceMessageId: "a2",
    sourceQuote: "VideoAgent",
  }, threads);

  assert.equal(context.sourceQuestion, "请继续解释视频模型");
  assert.match(deepDivePrompt(context.sourceQuestion, context.selectedQuote), /深入解释/);
});

test("a child keeps a fixed inherited-context snapshot after its parent changes", () => {
  const threads = {
    root: {
      messages: [
        { id: "q1", role: "user", content: "How do video models learn?" },
        { id: "a1", role: "assistant", content: "They compare features across frames." },
      ],
    },
  };
  const child = {
    id: "branch-1",
    parentId: "root",
    sourceMessageId: "a1",
    sourceQuote: "across frames",
  };
  child.inheritedContext = captureInheritedContext(child, threads);
  threads.root.messages[0].content = "A changed parent question";
  threads.root.messages[1].content = "A changed parent answer";

  assert.deepEqual(child.inheritedContext, {
    rootQuestion: "How do video models learn?",
    selectedQuote: "across frames",
    sourceQuestion: "How do video models learn?",
    sourceResponse: "They compare features across frames.",
    sourceQuestionRepeatsRoot: true,
  });
  assert.deepEqual(branchSourceContext(child, threads), {
    selectedQuote: "across frames",
    sourceQuestion: "How do video models learn?",
    sourceResponse: "They compare features across frames.",
    sourceQuestionRepeatsRoot: true,
  });
});

test("existing saved children receive an inherited-context snapshot once", () => {
  const migrated = withInheritedBranchContexts({
    threads: {
      root: { id: "root", messages: [{ id: "q1", role: "user", content: "Parent question" }, { id: "a1", role: "assistant", content: "Parent answer" }] },
      child: { id: "child", parentId: "root", sourceMessageId: "a1", sourceQuote: "Parent" },
    },
  });
  assert.equal(migrated.threads.child.inheritedContext.sourceResponse, "Parent answer");
  assert.equal(migrated.threads.child.inheritedContext.sourceQuestionRepeatsRoot, true);

  migrated.threads.root.messages[1].content = "Changed later";
  const migratedAgain = withInheritedBranchContexts(migrated);
  assert.equal(migratedAgain.threads.child.inheritedContext.sourceResponse, "Parent answer");
});
