# MARCO AI — Multi-Model AI Studio

A multi-model AI chat and studio web application built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Node.js + Express**, and **SQLite (`better-sqlite3`)**.

MARCO AI opens directly on the home chat screen with no mandatory login gate. Guests can chat immediately (with chats stored in browser `localStorage`), while optional **Email + Password** sign-in unlocks cross-device SQLite chat history, encrypted per-user API key storage, Projects, and Prompt Library.

## Core Capabilities

- **Immediate Guest Access & Optional Sign-In**: Loads straight into the chat home screen with a top-right **Sign in** button and non-blocking banner (`"Sign in to save your chats and keys across devices."`). Guest cost protections include configurable key policies (`GUEST_MODE_KEYS=byok | admin | none`), configurable hourly rate limiting (`GUEST_RATE_LIMIT=20` requests/hour per IP vs `30/min` for signed-in users), a `5 MB` guest upload cap, and guest blocks on image generation and web search unless explicitly enabled.
- **Email Allowlist & Individual Accounts (RBAC)**: Email + Password login backed by **bcrypt (cost 12)**, generic enumeration-safe errors (`"Invalid email or password."`), allowlisted first-time `"Create your password"` setup via `ALLOWED_EMAILS` or Admin Panel, sliding 7-day DB sessions (`httpOnly`, `SameSite=Strict` cookies), per-IP & per-email rate limiting (5 failed attempts / 15 min -> 15 min lock), self-service password change, and an **Admin Panel** (add/remove allowlisted emails, disable/enable users, clear passwords to trigger re-setup, delete users, audit logs) where admins cannot view other users' chats or API keys.
- **Per-User Data Isolation & Encrypted API Vault**: Signed-in users get conversations, projects, prompt templates, settings, and API keys scoped strictly to their account in SQLite. API keys are encrypted at rest with **AES-256-GCM** (`ENCRYPTION_KEY`) and never returned to the browser. In `GUEST_MODE_KEYS="byok"` (default), guest keys live only in browser `localStorage`, are forwarded only on the active request, and are never stored or logged by the server.
- **Auto-Detected Providers & Models**: Validates keys against Groq, OpenAI, Anthropic, and Google Gemini model-list endpoints, classifies `chat`, `vision`, `reasoning`, and `image-gen`, hides non-chat endpoints, supports 6-hour auto-sync + manual Re-sync, and transparently retries non-streaming when a model reports streaming is unsupported.
- **MARCO AI Studio**: Real-time SSE streaming, Compare mode (2 models side-by-side), `"Thinking..."` elapsed timer, collapsible real `"Reasoning"` drawer, token & cost estimates, Markdown + GFM tables + KaTeX math + Mermaid diagrams + Chart.js charts, sandboxed HTML/React/SVG/JS artifacts + Pyodide Python runner, multi-file extraction (`PDF`, `DOCX`, `XLSX`, `CSV`, `TXT`, `MD`, `JSON`, images up to `20 MB` signed in / `5 MB` guest), image generation + variations, Web Search grounding, Web Speech voice input & read-aloud, Projects, Prompt Library, `.md`/`.pdf`/`.docx`/`.pptx`/`.xlsx` exports, and English / Gujarati toggle.

---

## Account Setup & Guest Configuration

- **Guest Key Modes (`GUEST_MODE_KEYS`)**:
  - `byok` *(default)*: Guests paste their own provider API keys in **Settings** (saved only in browser `localStorage`, never stored on the server).
  - `admin`: Guests chat directly using server env vars (`GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`).
  - `none`: Guests see `"Sign in or add your own API key in Settings to chat."` until signed in.
- **Admin & Team Accounts**:
  1. Optionally set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (minimum 10 characters, must not equal `ADMIN_EMAIL`), and `ALLOWED_EMAILS` (comma-separated emails) alongside required `SESSION_SECRET` and `ENCRYPTION_KEY`.
  2. Click **Sign in** in the top-right header when you want cross-device SQLite persistence, Projects, Prompt Library, image generation, or encrypted server keys.
  3. On first boot with zero users and no `ADMIN_EMAIL`, clicking **First-time sign in** / **Initialize admin account** inside the Sign-in modal creates the initial admin once.

---

## Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

Run tests, type checks, and production build:

```bash
npx tsx --test server/marco.test.ts
npm run lint
npm run build
```

---

## Step-by-Step Render Deployment (Free Tier)

1. Push this repository to GitHub or GitLab.
2. In the [Render Dashboard](https://dashboard.render.com), click **New +** → **Blueprint** (or **Web Service**) and connect your repository.
3. Render reads `render.yaml`:
   - **Build Command**: `npm install --include=dev && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/healthz`
4. Set required environment variables:
   - `SESSION_SECRET` (random secret)
   - `ENCRYPTION_KEY` (32+ char random secret)
5. Optional environment variables (all others default safely if omitted):
   - `GUEST_MODE_KEYS` (`byok` default, or `admin` / `none`)
   - `GUEST_RATE_LIMIT` (`20` requests/hour per IP default)
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ALLOWED_EMAILS`
   - `SHARED_API_KEYS` (`false` default)
   - `GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`
6. Deploy — MARCO AI opens directly on the chat home screen.
