# MARCO AI — Multi-Model AI Studio

A multi-model AI chat and studio web application built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Node.js + Express**, and **SQLite (`better-sqlite3`)**.

MARCO AI opens directly on the home chat screen with no mandatory login gate. Guests can chat immediately (with chats stored in browser `localStorage`), while optional **Email + Password** sign-in unlocks cross-device SQLite chat history, encrypted per-user API key storage, Projects, and Prompt Library.

## Core Capabilities

- **Immediate Guest Access & Optional Sign-In**: Loads straight into the chat home screen with a top-right **Sign in** button and non-blocking banner (`"Sign in to save your chats and keys across devices."`). Guest cost protections include configurable key policies (`GUEST_MODE_KEYS=byok | admin | none`), configurable hourly rate limiting (`GUEST_RATE_LIMIT=20` requests/hour per IP vs `30/min` for signed-in users), a `5 MB` guest upload cap, and guest blocks on image generation and web search unless explicitly enabled.
- **Email Allowlist & Individual Accounts (RBAC)**: Email + Password login backed by **bcrypt (cost 12)**, generic enumeration-safe errors (`"Invalid email or password."`), allowlisted first-time `"Create your password"` setup via `ALLOWED_EMAILS` or Admin Panel, sliding 7-day DB sessions (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS cookies), per-IP & per-email rate limiting (5 failed attempts / 15 min -> 15 min lock), self-service password change, and an **Admin Panel** (add/remove allowlisted emails, disable/enable users, clear passwords to trigger re-setup, delete users, audit logs) where admins cannot view other users' chats or API keys.
- **Per-User Data Isolation & Encrypted API Vault**: Signed-in users get conversations, projects, prompt templates, settings, and API keys scoped strictly to their account in SQLite. API keys are encrypted at rest with **AES-256-GCM** (`ENCRYPTION_KEY`) and never returned to the browser. In `GUEST_MODE_KEYS="byok"` (default), guest keys live only in browser `localStorage`, are forwarded only on the active request, and are never stored or logged by the server.
- **Unified Provider Streaming Pipeline**: Common async-iterator `stream(messages, model, options)` adapter interface across OpenAI, Groq, Anthropic, and Google Gemini emitting standardized SSE events (`token`, `reasoning`, `error`, `done`). Handles reasoning models (`gpt-5`, `o1`/`o3`/`o4` with `max_completion_tokens` and omitted unsupported `temperature`), automatic filtering of non-chat endpoints (`guard`, `classifier`, `embedding`, `moderation`, `whisper`, `tts`, `transcribe`, `realtime`, `audio`), client 60-second timeout with Retry button, and admin provider diagnostics (`GET /api/debug/provider?provider=openai`).
- **MARCO AI Studio**: Compare mode (2 models side-by-side), `"Thinking..."` elapsed timer, collapsible `"Reasoning"` drawer, token & cost estimates, Markdown + GFM tables + KaTeX math + Mermaid diagrams + Chart.js charts, sandboxed HTML/React/SVG/JS artifacts + Pyodide Python runner, multi-file extraction (`PDF`, `DOCX`, `XLSX`, `CSV`, `TXT`, `MD`, `JSON`, images up to `20 MB` signed in / `5 MB` guest), image generation + variations, Web Search grounding, Web Speech voice input & read-aloud, Projects, Prompt Library, `.md`/`.pdf`/`.docx`/`.pptx`/`.xlsx` exports, and English / Gujarati toggle.

---

## Account Setup & Guest Configuration

- **Guest Key Modes (`GUEST_MODE_KEYS`)**:
  - `byok` *(default)*: Guests paste their own provider API keys in **Settings** (saved only in browser `localStorage`, never stored on the server). If no key is present, MARCO AI prompts `"Add your API key in Settings to chat"` with an **Open Settings** button.
  - `admin`: Guests chat directly using server env vars (`GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`).
  - `none`: Guests see `"Sign in or add your own API key in Settings to chat."` until signed in.
- **Admin & Team Accounts**:
  1. Set required `SESSION_SECRET`, `ENCRYPTION_KEY`, and at least one provider API key (`GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`), plus optional `ADMIN_EMAIL`, `ADMIN_PASSWORD` (minimum 10 characters, must not equal `ADMIN_EMAIL`), and `ALLOWED_EMAILS`.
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

## Manual Test Checklist

Before deploying, verify each streaming path end-to-end:

1. **Guest Empty Key Prompt**: Open `/` signed out with `GUEST_MODE_KEYS=byok` and no key saved; send `"hi"` and verify the prompt `"Add your API key in Settings to chat"` appears with an **Open Settings** button.
2. **Send `"hi"` to Every Connected Provider**:
   - **OpenAI**: Verify default selection uses `gpt-4o-mini`, model dropdown lists only chat-capable `gpt-*` / `o1` / `o3` / `o4` models, and `"hi"` returns a live streamed response. Verify a reasoning model (`gpt-5` / `o3-mini`) also streams cleanly.
   - **Groq**: Select a connected Groq chat model (confirm `guard` / `whisper` / `tts` / `embedding` models are hidden), send `"hi"`, and confirm streamed text (and collapsible Reasoning drawer when present).
   - **Anthropic**: Select a Claude model, send `"hi"`, and confirm streamed text completes with token metrics.
   - **Google Gemini**: Select a Gemini model (e.g. `gemini-2.5-flash`), send `"hi"`, and confirm streamed text completes cleanly.
3. **Friendly Error Handling & Retry**: Enter an invalid API key, send `"hi"`, confirm `"Thinking..."` clears immediately and shows `"API key is invalid or has no access. Check it in Settings."` with **Retry** and **Open Settings** actions.
4. **Admin Diagnostics**: Sign in as an admin and call `GET /api/debug/provider?provider=openai` (plus `groq`, `anthropic`, `gemini`) to verify `{ status, provider, model, message }` returns without exposing the key.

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
   - At least one provider key (`GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`) if using server-managed / admin-guest keys
5. Optional environment variables (all others default safely if omitted):
   - `APP_URL` (your deployed `https://...onrender.com` origin for CORS)
   - `GUEST_MODE_KEYS` (`byok` default, or `admin` / `none`)
   - `GUEST_RATE_LIMIT` (`20` requests/hour per IP default)
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ALLOWED_EMAILS`
   - `SHARED_API_KEYS` (`false` default)
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTHLY`, `APP_BASE_URL`, `FREE_DAILY_LIMIT` (`50`), `PRO_DAILY_LIMIT` (`1000`)
6. Deploy — MARCO AI opens directly on the chat home screen.

---

## Branding & Logo

Logo file lives at `client/public/logo.png`. Replace it to change branding.

- `client/public/logo@2x.png` provides crisp 2x display resolution and `client/public/favicon.png` sets the browser tab icon.
- `vite.config.ts` automatically copies files from `client/public/` into `public/` and `dist/` during builds.

---

## Stripe Subscriptions Setup

MARCO AI includes built-in **Free** (`50` messages/day UTC, BYOK only, `5 MB` uploads) and **Pro** (`1,000` messages/day UTC, image generation, web search grounding, `20 MB` uploads, shared server keys when `SHARED_API_KEYS=true`) subscription plans powered by Stripe Checkout, Customer Portal, and verified webhooks.

1. **Create a Stripe Product & Monthly Price**:
   - Open your Stripe Dashboard → **Product catalog** → **Add product** (e.g. `MARCO AI Pro`).
   - Add a **Recurring** **Monthly** price and copy the Price ID (`price_...`).
2. **Set Environment Variables**:
   - `STRIPE_SECRET_KEY`: your Stripe secret key (`sk_test_...` for testing, `sk_live_...` for production).
   - `STRIPE_PRICE_PRO_MONTHLY`: the `price_...` ID from Step 1.
   - `APP_BASE_URL`: your deployed base URL (e.g. `https://your-app.onrender.com`) used for Stripe Checkout success/cancel and Portal return URLs.
   - `FREE_DAILY_LIMIT` (default `50`) and `PRO_DAILY_LIMIT` (default `1000`).
3. **Configure the Stripe Webhook**:
   - In Stripe Dashboard → **Developers** → **Webhooks** → **Add endpoint**.
   - Set **Endpoint URL** to: `https://<your-app>.onrender.com/api/billing/webhook`
   - Select events to listen to:
     - `checkout.session.completed`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
     - `invoice.payment_failed`
   - Reveal and copy the **Signing secret** (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`.
4. **Verify With Stripe Test Card Before Live**:
   - In Stripe test mode, navigate to **Plans & Pricing** in MARCO AI, click **Upgrade to Pro**, and complete Checkout using test card `4242 4242 4242 4242` (any future expiry date and any 3-digit CVC).
   - Confirm `/billing/success` updates your plan to **Pro**, test **Manage subscription** in **Settings**, and verify webhook events settle cleanly in Stripe Dashboard.

