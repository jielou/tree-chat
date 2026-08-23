# Tree Chat Interface — V1 Design

## Purpose

Tree Chat is a learning-oriented chat interface for conversations that naturally
branch. It preserves the ease of a familiar linear chat while allowing a user to
open focused, independent explorations from any part of an earlier response.

The problem with a purely linear conversation is not that it lacks messages; it
is that following one detail forces the user to leave behind other questions they
still intend to explore. Tree Chat should let the user follow several lines of
thought in parallel without losing their origin or their progress.

## Product Principles

1. **A branch is always user-created.**
   The system must not preemptively split an answer into branches or decide which
   concepts deserve one.

2. **The active thread gets the user's attention.**
   The interface has one focused conversation at a time. Other threads remain
   available but do not compete with the text being read or written.

3. **Branches are independent and non-blocking.**
   A user can leave a branch open, return to its parent, start another sibling
   branch, and resume any of them later. Completing one branch is never required
   before exploring another.

4. **Structure should preserve context, not create work.**
   A branch retains a visible link to the exact source passage that created it.
   Its discussion is otherwise independent of its siblings.

5. **Depth is allowed, but visible.**
   The product may gently signal that an exploration has become deep; it must not
   block or automatically restructure the user's reasoning.

## Core Interaction Model

### Starting point

A new topic opens as a standard, centered chat. For example, the user asks,
"What is Kubernetes?" and receives a normal linear answer.

### Creating a branch

The user selects text in any response and chooses one action:

> Explore in a new branch

This creates a child thread anchored to the selected text. The selected passage
is retained as the branch's source context, so a question such as "What does
stable endpoint mean here?" remains meaningful to the agent.

The user can also simply continue typing in the current thread. Continuing a
thread does not create a tree node. A child node exists only when the user
explicitly selects content and creates a branch.

### Parallel exploration

For a Kubernetes topic, a conversation may grow like this:

```text
What is Kubernetes?
└── Main conversation
    ├── Explore: Service
    │   └── Explore: How does a selector match Pods?
    ├── Explore: Deployment
    └── Explore: Ingress
```

`Service`, `Deployment`, and `Ingress` are sibling threads. The user may work
in any one of them, switch back to the main conversation, or open another
branch without closing the others. Each thread keeps its own messages, scroll
position, and unfinished input draft.

### Completing a branch

The user may mark a branch as complete. The agent then creates a short learning
summary containing:

- What was learned.
- Important distinctions or conclusions.
- Remaining questions, if any.

The summary remains on the tree as a compact record, while the full conversation
is still available on demand. A completed branch is not automatically injected
into the parent conversation. The user can later ask the parent thread to
integrate completed learning when that is useful.

## Layout and Navigation

### Default: one centered conversation

Before a branch exists, the active main conversation is centered and uses the
full reading width. It should feel like a conventional chat interface.

### Focused branch view

When the user enters a branch, the new branch becomes the large, centered
conversation. Its parent moves to a narrower, visually quieter panel on the
left.

```text
┌── Source / parent ───────────┐  ┌── Current exploration ──────────────┐
│ Main conversation             │  │ Explore: Service                    │
│                                │  │ Source: selected Service passage    │
│ Selected source passage        │  │                                     │
│                                │  │ Messages and composer               │
└────────────────────────────────┘  └─────────────────────────────────────┘
```

The left panel is a context window, not a tiny copy of the entire parent
conversation. It shows the parent title, the source passage, and only enough
surrounding context to explain the branch's origin. Selecting the parent returns
the user to it.

When the user returns to the parent, the parent becomes centered again. Open
child branches move into a compact panel on the right, where each is represented
by a small card with its title, status, and latest question or summary.

```text
┌── Current: main conversation ────────┐  ┌── Open branches ──────────────┐
│ Main-thread messages and composer     │  │ Service      In progress       │
│                                        │  │ Deployment   Complete          │
└────────────────────────────────────────┘  └────────────────────────────────┘
```

Clicking a branch card brings that branch back to the center. This is a focus
change, not a close/open lifecycle: no active work is lost.

### Deeper paths

The layout always favors the current thread and its immediate parent. At greater
depth, more distant ancestors collapse into a breadcrumb rather than consuming
additional full-width panels.

```text
Kubernetes > Service > Selector matching Pods
```

This prevents a deep tree from making the reading area unusably narrow.

## Compare Mode

Users may need to read two responses or threads side by side. Compare mode is
optional and user-initiated: the user can pin either a single response or an
entire thread.

```text
┌── Pinned reference ────────────────┐  ┌── Current thread ──────────────┐
│ Original explanation of Service     │  │ Selector discussion              │
│ Independent scroll position          │  │ Messages and composer             │
└─────────────────────────────────────┘  └─────────────────────────────────┘
```

- A pinned response is the lightweight default for reference material.
- A pinned thread supports comparing two full discussions.
- The pinned view never auto-scrolls when new messages arrive.
- The current thread remains the only default destination for new user input.

V1 should show at most two full, readable conversation panels at once. A third
item, when needed, is a compact reference or summary card rather than a third
equal-width chat. This keeps long-form chat text readable and preserves a clear
notion of the active thread.

## Conversation Minimap

A small floating minimap shows the tree's shape and gives users a persistent
sense of their current location. It is a structural overview, not a second
message list.

```text
Kubernetes ●───────────┬── Service ○──── selector ●
                       ├── Deployment ✓
                       └── Ingress ○
```

- The tree flows from left to right: parents precede children.
- The focused thread is highlighted.
- In-progress, completed, and inactive threads have distinct lightweight states.
- Hovering or focusing a node reveals its title, source passage, and latest
  question or summary.
- Clicking a node makes it the centered current conversation.
- In compare mode, this changes only the current panel; a pinned reference stays
  pinned.

For large trees, the minimap collapses dense subtrees (for example, `+4 child
branches`) instead of rendering unreadable labels. A separate expanded, searchable
tree view can be added later for detailed management.

## Depth Guidance

Tree depth is not itself a problem: some learning paths legitimately need several
levels. However, when a user attempts to create a branch beyond a reasonable
depth threshold, the UI should show a non-blocking cue such as:

> This exploration is already several levels deep. You can continue branching,
> or later make it a separate topic.

The user can ignore the suggestion and create the child normally. The minimap can
briefly highlight the ancestor path to make the cue concrete.

## Explicitly Out of Scope for V1

- Automatically identifying concepts and creating branches for the user.
- Automatically merging branch content into the parent context.
- Automatically summarizing, closing, or flattening deep branches.
- A full graph model with arbitrary links between unrelated conversations.
- Multi-agent orchestration.
- Turning a deep branch into a new top-level conversation.

The final item is a likely future feature: a user could promote a sufficiently
deep branch into a new topic while retaining a backlink to its original source
and its accumulated summary. It is intentionally not part of V1.

## V1 Success Criteria

The interface succeeds if a learner can:

1. Read a normal long answer without premature structure imposed by the system.
2. Turn any meaningful passage into an independently explorable branch.
3. Keep multiple learning questions alive without one blocking another.
4. Return to any prior thread without losing its source or local progress.
5. Understand the shape and depth of the conversation at a glance.
6. Compare a current exploration against one pinned response or thread when needed.
