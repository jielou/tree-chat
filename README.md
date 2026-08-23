# Tree Chat

<p align="center">
  <img src="public/assets/tree-chat-logo.png" alt="Tree Chat branching passage logo" width="180" />
</p>

Branch a conversation from any selected passage without losing where it came
from.

![Tree Chat step-by-step demo](docs/assets/tree-chat-demo.gif)

Tree Chat is a local-first research prototype for conversations that naturally
branch. Highlight part of an answer, open a focused child chat, and later return
to the exact source passage. Each branch remains independently explorable while
the minimap keeps the whole learning path visible.

> **Status:** `v0.0.1` is the first public prototype. Expect rough edges and
> changes to local data structures.

## What it demonstrates

- Create a child chat from any selected passage.
- Use **Deep dive** for an immediate structured explanation.
- Use **Explore in a new branch** for a custom follow-up question.
- Give a new child the relevant parent question, answer, and selected passage.
- Keep later child messages isolated instead of repeatedly injecting the parent.
- Return from a child to the exact highlighted location in its parent.
- Create nested and sibling branches and navigate them with a tree minimap.
- Render common Markdown, including responsive tables.

## Run locally

Tree Chat has no runtime dependencies. It requires Node.js 20 or newer.

```bash
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Without a model connection,
the app runs in demo mode so you can test the branching interaction immediately.

Run the test suite with:

```bash
npm test
```

## Connect Kimi Code

Live chat is optional. Copy the environment template and add an OAuth client ID
that Kimi has explicitly authorized for your application:

```bash
cp .env.example .env
```

```dotenv
KIMI_OAUTH_CLIENT_ID=your_authorized_client_id
KIMI_MODEL=k3-256k
```

Then restart Tree Chat and choose **Connect Kimi**. The repository deliberately
does not ship or impersonate another application's OAuth client identity.

Access and refresh tokens are encrypted at rest in `~/.tree-chat-local/`. Chat
state stays in the browser's local storage. Both `.env` and generated local data
are excluded from Git.

## How branch context works

When a child is created, Tree Chat freezes a small inherited-context snapshot:

1. The root learning question.
2. The parent question that produced the selected answer.
3. The complete parent answer.
4. The selected passage.

That source context is attached only to the child's first real question. The
child's own conversation then continues normally. The inherited snapshot is
also shown in the interface so the user can see what the new chat received.

## Project structure

```text
server.mjs                 Local HTTP server, Kimi OAuth, and SSE proxy
lib/branch-context.mjs     Model-context construction
public/app.js              Conversation state and UI interaction
public/branch-state.js     Branch creation and local-data migration
public/markdown.js         Lightweight Markdown renderer
test/                      Node test suite
design.md                  Product principles and interaction model
```

## Scope and limitations

- This is a local prototype, not a hosted multi-user service.
- Conversations live in browser storage and are not synchronized.
- Tree Chat calls Kimi directly; it does not provide tools or local-file access
  to the model.
- OAuth setup is intended for developers with a Kimi-authorized client.

The interaction rationale and V1 boundaries are documented in
[design.md](design.md).

## License

[MIT](LICENSE)
