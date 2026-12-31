# Project Ω

A full-stack AI assistant and reasoning workspace built with React 19, Express, TypeScript, and Node 22 built-in SQLite (`node:sqlite`). It performs genuine server-side language model inference with native SSE streaming, validated tool calling, isolated per-user persistence, inspectable long-term memory, hybrid document retrieval (RAG), and reproducible mathematical benchmarks.

## Environment Capabilities & Available Providers

| Component | Status | Notes |
| --- | --- | --- |
| Google Gemini (`@google/genai` Interactions API) | Live when `GEMINI_API_KEY` is set | `gemini-helium` and `gemini-3.5-flash-lite` enabled on free tier; `gemini-4-neon` / `gemini-4-carbon` require a billing-enabled key and are never auto-selected. |
| Embeddings (`gemini-embedding-2`) | Live when `GEMINI_API_KEY` is set | Falls back transparently to `lexical-tfidf` when unavailable. |
| OpenAI-compatible / OpenRouter / Anthropic / Ollama | Adapter implemented | Honestly reported as unavailable unless `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, or `OLLAMA_BASE_URL` is configured. |
| Persistent Database | SQLite (`node:sqlite`, WAL mode) | Versioned schema migrations, foreign keys, indexes, and transactional writes. |
| Python Compute Sandbox | Python 3.11 (`python3 -I`) | Stripped env, temp directory, `RLIMIT_CPU=4s`, `RLIMIT_AS=256MB`, import filter, wall-clock timeout. |

## Architecture

- **Frontend (`src/`)**: React 19 + Tailwind CSS v4 with dual light/dark themes, safe Markdown + GFM + KaTeX + syntax-highlighted code rendering (`react-markdown`, `skipHtml={true}`), real SSE streaming client with `AbortController` cancellation, and dedicated views for Chat, Memory, Knowledge (RAG), Models & Usage, and Benchmarks.
- **Backend (`server.ts`, `server/`)**:
  - `server/auth.ts`: Salted `scrypt` password hashing, `timingSafeEqual` verification, SHA-256 hashed session tokens in SQLite, `HttpOnly; Secure; SameSite=None; Partitioned` cookies (with Bearer header support), and CSRF origin/custom-header checks.
  - `server/providers/`: Provider-independent `ProviderAdapter` interface, Gemini Interactions API adapter, OpenAI-compatible/OpenRouter adapter, Anthropic Messages adapter, Ollama local adapter, circuit-breaker cooldowns, and capability-aware router that never silently overrides explicit selections or auto-routes to paid models.
  - `server/tools/`: Validated tool registry (`calculator` via `mathjs` + exact `BigInt` modPow, `datetime`, `python_compute`, `data_analysis`, `document_search`, SSRF-hardened `fetch_url`).
  - `server/memory/`: Categorized long-term memory (`preference`, `context`, `conversation`) with secret/credential rejection.
  - `server/rag/`: Document extraction, boundary-preserving chunking, Gemini embeddings / lexical hybrid retrieval, and `<untrusted_retrieved_documents>` prompt-injection delimiters.
  - `server/inference/`: Context-window manager preserving recent turns and full streaming + bounded tool-execution pipeline.
  - `server/benchmarks/`: Exact `BigInt` DP solver, candidate verifier, and runnable evaluation suite report.

## API Endpoints

- `GET /api/health` — Database, runtime, sandbox, and provider availability.
- `GET /api/models` — Configured models, capabilities, cooldowns, and honest availability.
- `GET /api/tools` — Registered tool metadata and permission tiers.
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/guest`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/:id`, `PATCH/DELETE /api/conversations/:id/messages/:msgId`, `GET /api/conversations/:id/export`
- `POST /api/chat`, `POST /api/chat/stream` (SSE), `POST /api/chat/cancel`
- `GET/POST /api/memory`, `PATCH/DELETE /api/memory/:id`
- `GET/POST /api/documents`, `GET/DELETE /api/documents/:id`, `POST /api/documents/search`
- `GET /api/benchmarks/combo20`, `POST /api/benchmarks/verify-candidate`, `GET /api/benchmarks/latest`, `POST /api/benchmarks/run`
- `GET /api/usage`

## Verified 20-Digit Combinatorial Benchmark

Problem: Count 20-digit integers (nonzero first digit) with **exact** constraints:
1. Exactly 8 even digits
2. No adjacent identical digits
3. Digit sum divisible by 9
4. Integer divisible by 11
5. Substring `"2026"` occurs exactly once

Cross-verified between TypeScript `BigInt` DP (`server/benchmarks/combinatorics20.ts`) and an independent Python 3.11.2 dictionary DP (`scripts/verify_combo20.py`):

- **Exact count**: `6612562844676` (`6,612,562,844,676`)
- **Smallest valid integer**: `10101010120261313517`
- **Largest valid integer**: `98989898979792026151`

## Inference vs. Memory vs. RAG vs. Training

- **Prompt engineering / system instructions** shape behavior per request without modifying model weights.
- **Conversation memory & long-term memory** persist approved user facts in SQLite and inject relevant entries into context.
- **RAG** segments uploaded documents and retrieves source excerpts as untrusted reference data.
- **Fine-tuning / foundation model training** modifies model weights and requires curated datasets, train/val splits, evaluation baselines, and GPU compute. This deployment does **not** perform weight training or fine-tuning on user chats.

## Scripts & Verification

```bash
npm run dev       # Start Express + Vite dev server on port 3000
npm run lint      # Type-check with tsc --noEmit
npm run test      # Run Node unit tests & Python cross-verification
npm run build     # Build client (dist/) and bundle server (dist/server.js)
npm start         # Run production server from dist/server.js
python3 scripts/verify_combo20.py   # Independent Python verifier
```

## Configuration

Copy `.env.example` to `.env` for local runs (never commit secrets):

- `GEMINI_API_KEY` — Required for live Gemini inference and embeddings (injected automatically in AI Studio Secrets).
- `DATABASE_PATH` — Optional SQLite path (defaults to `./data/project-omega.db`).
- `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL` — Optional additional providers.
- `USER_RATE_LIMIT_RPM` — Per-user requests-per-minute limit (default `30`).
- `ENABLE_PYTHON_TOOL` — Enable/disable the restricted Python compute sandbox (default `true`).

## Known Limitations

- External providers without configured server keys (`openai`, `anthropic`, `openrouter`, `ollama`) cannot run inference until credentials/endpoints are supplied.
- Local offline PDF text extraction is not installed; PDFs can still be attached directly for multimodal Gemini requests.
- `python_compute` runs in a resource-limited subprocess (`python3 -I`) with disabled `open()`/`input()` and blocked OS/network imports; for hostile multi-tenant production workloads, deploy inside a dedicated microVM or container sandbox (e.g., gVisor/Firecracker).
- `node:sqlite` emits an experimental feature notice in Node 22.x while providing native ACID SQLite persistence.


## Production Deployment (Railway)

The repository includes a Dockerfile and Railway configuration for the full-stack application. This app must run as a Node.js server; GitHub Pages cannot host its API, SQLite database, or server-side model inference.

1. Create a Railway project and deploy this repository from GitHub. Railway will use the included `Dockerfile`.
2. Add a Railway Volume mounted at `/data`. **Do this before accepting user sign-ups or uploads.** The SQLite database is stored at `/data/project-omega.db`; without persistent storage, user accounts, conversations, memories, and documents can be lost when the container is replaced.
3. Add `GEMINI_API_KEY` as a server-side Railway variable. Never put provider keys in frontend code, commit them, or paste them into public issues. Without this variable, the site can load but Gemini inference and embeddings will be unavailable.
4. Generate a public Railway domain. The service listens on Railway's injected `PORT` and exposes `/api/health` as its deployment health check.
5. Set `APP_URL` to the generated HTTPS domain if the deployment needs an explicit canonical app URL.

The container uses Node.js 22 and Python 3, runs the app as the unprivileged `node` user, and keeps the SQLite data directory separate from the application image. Hosting and persistent-volume usage may incur charges under the selected Railway plan; check the account's current billing details before enabling the public service.
