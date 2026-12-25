# RepoPilot

An AI agent that answers questions about any public GitHub repository and cites the exact files and lines it used.

Ask "How does authentication work?" and RepoPilot explores the code itself. It lists files, searches for symbols, and reads only the ranges it needs before answering, the way an engineer new to a codebase would.

## How it works

```
React UI ──► Hono API ──► Agent loop ──► Claude (tool use)
                │              │
                │              └──► Tools: list_files · search_code · read_file
                └──► RepoStore: shallow git clones in a temp dir
```

1. `POST /api/repos` validates the GitHub URL and shallow-clones it.
2. `POST /api/ask` starts the agent loop. Claude decides which tool to call. The server runs it against the clone and returns the result, until Claude produces a final answer.
3. The answer comes back with parsed `path:line` citations and a trace of every tool call.

Design choices:

- **Agentic search instead of embeddings.** No vector database or indexing step. The model searches and reads code like a developer, so a repo can be queried as soon as it's cloned.
- **Sandboxed tools.** Every path is resolved and checked against the repo root, so the model can't read outside the clone (path traversal and symlinks are covered by tests).
- **Bounded output.** File lists, search results and reads are capped so large repos don't blow up the context window, and the loop stops after a maximum number of steps.
- **Testable agent.** The model client is an interface, so the agent loop is tested with a scripted fake model and no API calls.

## The interface

- **Three-panel workspace.** A sidebar holds the repo loader, live stats (questions, tool calls, files cited) and question history. The chat sits in the middle, and an inspector panel opens on the right.
- **Linked citations.** Answers render as formatted Markdown, and every `path:line` reference links to those exact lines on GitHub.
- **Sources and Trace inspector.** For any answer, see every cited file, or step through each tool call the agent made with its input and output.
- **Built for real use.** Suggested questions, one-click example repos, a live timer while the agent explores, copy-to-clipboard, retry on errors, and Enter to send.
- **Light and dark themes**, saved per browser and defaulting to the system setting, plus a responsive layout where the panels become slide-over drawers on tablets and phones.

## Tech stack

TypeScript · Node.js 22 · Hono · Zod · Anthropic SDK (tool use) · React · Vite · Vitest · GitHub Actions

## Run locally

```bash
npm install
cp .env.example .env   # add your ANTHROPIC_API_KEY
npm run dev            # API on :8787, UI on http://localhost:5173
```

Tests and checks:

```bash
npm test
npm run typecheck
```

## Deploy

`render.yaml` and the `Dockerfile` run the API and the web UI as one service on [Render](https://render.com). Create a Blueprint from this repo and enter your `ANTHROPIC_API_KEY` when asked.

Setting `REPOPILOT_PUBLIC=true` turns on request limits, which you want on any public URL because every question spends API credits:

| Variable | Default | Limits |
|---|---|---|
| `REPOPILOT_ASKS_PER_HOUR` | 5 | questions per visitor per hour |
| `REPOPILOT_ASKS_PER_DAY` | 30 | questions from everyone per day |

The counters live in memory and reset when the server restarts, so also set a spend limit on the API key's workspace.

## Project layout

```
server/src/tools.ts    sandboxed list/search/read tools + tool schemas
server/src/agent.ts    agent loop, system prompt, citation parsing
server/src/repos.ts    GitHub URL validation + shallow clones
server/src/app.ts      HTTP API (Hono + Zod validation)
server/src/limits.ts   per-visitor and daily request limits
web/src/App.tsx        app shell: sidebar, chat thread, sources/trace inspector
web/src/render.tsx     safe Markdown rendering + GitHub citation links
web/src/styles.css     design tokens, light/dark themes, responsive layout
```

## Roadmap

- Stream answers and tool calls to the UI
- Cache clones and answers per commit
- Deploy the API to AWS Lambda
