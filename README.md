# AI Chat Bot

A multi-tenant customer-support chat backend built with Node.js, TypeScript, Express and the [Vercel AI SDK](https://ai-sdk.dev). Each tenant ("project") gets its own assistant persona, system prompt, knowledge base and model settings, defined by files in a folder, with no code changes needed. Replies stream to the browser token by token over Server-Sent Events.

The included project, `tirun`, is **Tia**, a FAQ assistant for a cruise travel company. It covers three cruise brands: Royal Caribbean, Celebrity and Silversea.

## Features

- **Streaming chat API**: `POST /v1/chat` streams the reply over SSE, with heartbeats and nginx-safe headers. Set `stream: false` to get a single JSON body instead, for example for WhatsApp or server-to-server calls.
- **Multi-tenant by configuration**: drop a folder into `projects/` with a `project.json`, a prompt template and a knowledge file. Every project is validated with Zod at startup, so a bad config stops the server from booting instead of failing on a live request.
- **Conversation sessions**: the server keeps history per session, capped at 20 messages and expiring after 2 hours of inactivity. An unknown or expired session quietly starts a new one.
- **Provider-agnostic model layer**: only [src/model/provider.ts](src/model/provider.ts) names a vendor. It uses Google Gemini today, and adding Anthropic or OpenAI means one package install plus one line in `project.json`.
- **Stops generating when the client leaves**: if the user closes the tab mid-reply, the model call is aborted so you don't pay for tokens nobody reads.
- **Friendly errors**: rate limits and upstream outages are turned into messages users can understand. Stack traces never reach the client.
- **Eval harness**: fast string-based regression tests for the prompt, with no LLM judge. They retry automatically on rate limits.
- **Ops basics**: structured JSON logging, `/health` and `/ready` probes, and graceful shutdown that lets in-flight streams finish.
- **Demo page and terminal chat**: try the bot in a browser at `/demo` or in your terminal.

## Tech stack

| Area | Choice |
| --- | --- |
| Runtime | Node.js 20+ (ES modules) |
| Language | TypeScript (strict) |
| HTTP | Express 5 |
| LLM | Vercel AI SDK with `@ai-sdk/google` (Gemini) |
| Validation | Zod |
| Dev runner | tsx |

## Getting started

### Prerequisites

- Node.js 20 or newer
- A Google Gemini API key, free from [Google AI Studio](https://aistudio.google.com/apikey)

### Installation

```bash
git clone https://github.com/<your-username>/ai_chat_bot.git
cd ai_chat_bot
npm install
```

### Configuration

Copy the example environment file and add your API key:

```bash
cp .env.example .env
```

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Yes | — | Gemini API key |
| `PORT` | No | `3000` | HTTP port |
| `NODE_ENV` | No | `development` | `development`, `test` or `production` |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn` or `error` |
| `PROJECTS_DIR` | No | `projects` | Folder that holds the project configs |

Environment variables are validated at startup. If one is missing or invalid, the server prints a clear error and exits.

### Run it

```bash
npm run dev
```

Then open **http://localhost:3000/demo** in your browser.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server with auto-reload |
| `npm run chat` | Chats with the bot in your terminal |
| `npm run eval` | Runs the prompt eval suite |
| `npm run typecheck` | Type-checks without emitting files |
| `npm run build` | Compiles TypeScript to `dist/` |
| `npm start` | Runs the compiled server |

`npm run chat` and `npm run eval` use the `tirun` project unless you set the `PROJECT_ID` environment variable. For evals you can also set `ONLY=<case-id>` to run a single case, and `EVAL_DELAY_MS` to change the pause between cases, which is 13000 by default to stay within free-tier rate limits.

## API

### `POST /v1/chat`

Request body:

```json
{
  "projectId": "tirun",
  "message": "Are gratuities included?",
  "sessionId": "optional-uuid-from-a-previous-reply",
  "stream": true,
  "channel": "web"
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `projectId` | string | Required. Must match a folder in `projects/`. |
| `message` | string | Required. 1–4000 characters, and also limited by the project's `maxMessageLength`. |
| `sessionId` | UUID | Optional. Pass the ID from a previous reply to continue that conversation. |
| `stream` | boolean | Optional, default `true`. Set to `false` for a single JSON response. |
| `channel` | `"web"` or `"whatsapp"` | Optional, default `"web"`. |

**Streaming response** (`text/event-stream`):

```
event: session
data: {"sessionId":"3f1c..."}

event: delta
data: {"text":"Gratuities depend on the "}

event: delta
data: {"text":"cruise line..."}

event: done
data: {"finishReason":"stop","truncated":false,"inputTokens":5120,"outputTokens":96,"latencyMs":1840}
```

If something fails after the stream has started, the server sends `event: error` with `{"code": "...", "message": "..."}`.

**Non-streaming response** (`"stream": false`):

```json
{ "sessionId": "3f1c...", "text": "Gratuities depend on the cruise line...", "truncated": false }
```

**Error codes**

| HTTP status | `code` | Cause |
| --- | --- | --- |
| 400 | `invalid_request` | The body failed validation. An `issues` array lists the problems. |
| 400 | `message_too_long` | The message is longer than the project's limit. |
| 404 | `unknown_project` | No project has that ID. |
| 429 | `rate_limited` | The model provider's quota was exceeded. |
| 502 | `upstream_unavailable` / `internal_error` | The model call failed. |

Try it with curl:

```bash
curl -N -X POST http://localhost:3000/v1/chat \
  -H "Content-Type: application/json" \
  -d '{"projectId":"tirun","message":"Is there a dress code?"}'
```

### Health checks

- `GET /health`: liveness check. Returns `{ "status": "ok", "uptimeSeconds": 42 }`.
- `GET /ready`: readiness check. Returns `200` with the loaded project IDs, or `503` if no projects are loaded.

## Adding a project

Create a folder in `projects/` whose name matches the project `id`:

```
projects/
└── my-company/
    ├── project.json   # persona, model, contacts, limits
    ├── prompt.md      # system prompt template
    └── knowledge.md   # facts the assistant may answer from
```

Example `project.json`:

```json
{
  "id": "my-company",
  "displayName": "My Company",
  "assistantName": "Ava",
  "model": {
    "provider": "google",
    "model": "gemini-3.5-flash",
    "temperature": 0.2,
    "maxOutputTokens": 800,
    "reasoning": "none"
  },
  "contacts": {
    "website": "www.example.com",
    "email": "support@example.com",
    "phoneTollFree": "1800-000-000",
    "phoneAlternate": "+1-000-000-0000"
  },
  "prompt": { "file": "prompt.md", "version": "2026-01-01.1" },
  "knowledge": { "file": "knowledge.md", "sourceLabel": "My Company FAQ", "lastUpdated": "1 January 2026" },
  "allowedOrigins": ["http://localhost:5173"],
  "limits": { "messagesPerSessionPerHour": 40, "messagesPerIpPerHour": 120, "maxMessageLength": 1000 }
}
```

`prompt.md` can use these placeholders, which are filled in from the config when the server loads the project: `{{ASSISTANT_NAME}}`, `{{COMPANY_NAME}}`, `{{WEBSITE}}`, `{{EMAIL}}`, `{{PHONE_TOLLFREE}}`, `{{PHONE_ALTERNATE}}`, `{{KNOWLEDGE_SOURCE}}`, `{{LAST_UPDATED}}` and `{{KNOWLEDGE}}`, which inserts the contents of `knowledge.md`. An unknown placeholder is an error at startup.

Restart the server and the new project is live.

## Evals

Test cases live in [evals/cases.json](evals/cases.json). Each case sends one or more user turns and checks the final reply:

```json
{
  "id": "brand-memory-gratuities",
  "why": "Brand named in an earlier turn must narrow the answer",
  "turns": ["I'm sailing Celebrity next year.", "are gratuities included?"],
  "includesAll": ["Celebrity"],
  "excludes": ["Silversea"]
}
```

The available checks are `includesAll`, `includesAny`, `excludes` and `maxChars`. Every reply is also checked for Markdown such as bold text, bullet lists and headings, because WhatsApp shows those characters literally. If any case fails, the run exits with code 1, so it can block a deploy in CI.

## Project structure

```
src/
├── server.ts            # entry point: loads config, starts HTTP, graceful shutdown
├── cli/chat.ts          # terminal chat client
├── config/
│   ├── env.ts           # validated environment variables
│   └── project.ts       # project loader, schema and prompt templating
├── evals/run.ts         # eval runner
├── http/
│   ├── app.ts           # Express app (no listen, so it's easy to test)
│   ├── routes/          # /v1/chat, /health, /ready
│   ├── sessions.ts      # session store
│   └── sse.ts           # Server-Sent Events writer
├── lib/                 # logger and error classification
└── model/
    ├── agent.ts         # model call loop, streaming and non-streaming
    └── provider.ts      # the only file that names a model vendor
projects/                # one folder per tenant
evals/cases.json         # eval cases
public/demo.html         # browser demo page
```

## Roadmap

- [ ] Persistent sessions in Postgres. The current store is in memory, so sessions are lost on restart and not shared between instances.
- [ ] Enforce the per-project `allowedOrigins` (CORS) and `limits` rate limits. They are already in the config schema.
- [ ] Tool calling, for example searching sailings. The agent loop is already set up for tools.
- [ ] A WhatsApp channel integration
- [ ] An embeddable website widget
- [ ] Automated tests and CI

## License

ISC
