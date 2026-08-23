export const LEGACY_BRANCH_GREETING = "This is a new, independent exploration. What would you like to understand about the selected passage?";

export function deepDivePrompt(parentUserMessage = "", fallbackText = "") {
  const languageSample = parentUserMessage.trim() || fallbackText;
  return /[\u3400-\u9fff]/.test(languageSample)
    ? "请深入解释选中的内容：先用直白语言说明它是什么，再解释为什么重要，并给出一个具体例子。"
    : "Explain the selected passage in depth: first say what it means in plain language, then why it matters, and give one concrete example.";
}

export function createBranchThread({ id, title, source }) {
  return {
    id,
    parentId: source.threadId,
    title,
    sourceQuote: source.quote,
    sourceMessageId: source.messageId,
    sourceStart: source.sourceStart,
    status: "active",
    draft: "",
    messages: [],
  };
}

export function sourceBranchForReturn(currentThread, targetThreadId) {
  return currentThread?.parentId === targetThreadId && currentThread.sourceQuote
    ? currentThread.id
    : null;
}

export function withoutLegacyBranchGreeting(item) {
  const first = item?.messages?.[0];
  if (!item?.parentId || first?.role !== "assistant" || first.content !== LEGACY_BRANCH_GREETING) return item;
  return { ...item, messages: item.messages.slice(1) };
}

export function withoutLegacyBranchGreetings(treeState) {
  if (!treeState?.threads) return treeState;
  return {
    ...treeState,
    threads: Object.fromEntries(
      Object.entries(treeState.threads).map(([id, item]) => [id, withoutLegacyBranchGreeting(item)]),
    ),
  };
}

function liveBranchSourceContext(item, threads) {
  if (!item?.parentId || !item.sourceQuote) return null;
  const parent = threads[item.parentId];
  if (!parent) return { selectedQuote: item.sourceQuote, sourceQuestion: "", sourceResponse: "" };

  let sourceIndex = parent.messages.findIndex(message => message.id === item.sourceMessageId && message.role === "assistant");
  if (sourceIndex < 0) {
    sourceIndex = parent.messages.findIndex(message => message.role === "assistant" && message.content.includes(item.sourceQuote));
  }
  const sourceMessage = sourceIndex >= 0 ? parent.messages[sourceIndex] : null;
  let sourceQuestion = "";
  for (let index = sourceIndex - 1; index >= 0; index -= 1) {
    if (parent.messages[index].role === "user") {
      sourceQuestion = parent.messages[index].content;
      break;
    }
  }
  return {
    selectedQuote: item.sourceQuote,
    sourceQuestion,
    sourceResponse: sourceMessage?.content || "",
  };
}

export function captureInheritedContext(item, threads) {
  const source = liveBranchSourceContext(item, threads);
  if (!source) return null;
  const rootQuestion = threads.root?.messages?.find(message => message.role === "user")?.content || "";
  return {
    rootQuestion,
    ...source,
    sourceQuestionRepeatsRoot: sameContextText(rootQuestion, source.sourceQuestion),
  };
}

function sameContextText(left, right) {
  const normalize = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim().toLocaleLowerCase() : "";
  const normalizedLeft = normalize(left);
  return Boolean(normalizedLeft) && normalizedLeft === normalize(right);
}

export function branchSourceContext(item, threads) {
  if (item?.inheritedContext) {
    return {
      selectedQuote: item.inheritedContext.selectedQuote || item.sourceQuote || "",
      sourceQuestion: item.inheritedContext.sourceQuestion || "",
      sourceResponse: item.inheritedContext.sourceResponse || "",
      sourceQuestionRepeatsRoot: Boolean(item.inheritedContext.sourceQuestionRepeatsRoot),
    };
  }
  return liveBranchSourceContext(item, threads);
}

export function withInheritedBranchContexts(treeState) {
  if (!treeState?.threads) return treeState;
  const threads = Object.fromEntries(Object.entries(treeState.threads).map(([id, item]) => {
    if (!item?.parentId) return [id, item];
    if (item.inheritedContext) {
      const sourceQuestionRepeatsRoot = sameContextText(item.inheritedContext.rootQuestion, item.inheritedContext.sourceQuestion);
      return [id, item.inheritedContext.sourceQuestionRepeatsRoot === sourceQuestionRepeatsRoot
        ? item
        : { ...item, inheritedContext: { ...item.inheritedContext, sourceQuestionRepeatsRoot } }];
    }
    const inheritedContext = captureInheritedContext(item, treeState.threads);
    return [id, inheritedContext ? { ...item, inheritedContext } : item];
  }));
  return { ...treeState, threads };
}
