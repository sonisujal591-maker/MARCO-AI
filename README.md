# Cairn — Multi-Model AI Chat

A password-protected, single-service multi-LLM chat workspace built with **React**, **TypeScript**, **Tailwind CSS**, and **Node.js + Express**.  
All provider API keys (`Groq`, `OpenAI`, `Anthropic`, `Google Gemini`) live strictly on the server via environment variables and are never sent to the browser.

---

## Features

- **Password-Protected Sessions**: Single-password gate checked against `APP_PASSWORD` with `httpOnly` signed cookies, 24-hour expiration, logout invalidation, and IP rate limiting on login.
- **Multi-Provider Model Picker**: Groups chat/completion models across **Groq**, **OpenAI**, **Anthropic**, and **Google Gemini**, showing live connection status and automatically filtering out non-chat models (`classifier`, `guard`, `embedding`, `tts`, `whisper`, `moderation`, image/audio models).
- **Real-Time Streaming & Auto-Fallback**: SSE streaming responses with automatic non-streaming retry if a model/provider reports that streaming is not supported.
- **Rich Chat Controls**: Stop generation, regenerate last reply, edit last user message, mid-conversation model switching (history preserved), Markdown with syntax-highlighted code blocks and copy buttons, and `localStorage` conversation history.
- **Refined Dark & Light UI**: Dark mode by default with warm copper (`#E07A5F`) accents, Fraunces serif headings, DM Sans body copy, and a Three.js 3D wireframe torus empty state that pauses for `prefers-reduced-motion`.
- **Settings**: Configure default model, temperature, and max tokens, and inspect which provider environment keys are connected without exposing any secrets.

---

## Local Development

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and fill in `APP_PASSWORD` plus at least one provider API key:
   ```bash
   cp .env.example .env
   ```
   ```env
   APP_PASSWORD="your-strong-password"
   GROQ_API_KEY="gsk_..."
   OPENAI_API_KEY="sk-..."
   ANTHROPIC_API_KEY="sk-ant-..."
   GEMINI_API_KEY="AIza..."
   ```

3. **Run the development server** (Express API + Vite middleware on port `3000`):
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

4. **Run type checks, unit tests, and production build**:
   ```bash
   npm run lint
   node --test src/server/cairn.test.ts
   npm run build
   ```

---

## Deploying to Render (Free Tier)

Cairn runs as a **single Render Web Service** serving both `/api/*` endpoints and the built React frontend from `dist/`.

### Option A: Deploy with `render.yaml` (Blueprint)

1. Push this repository to GitHub or GitLab.
2. In the [Render Dashboard](https://dashboard.render.com), click **New +** → **Blueprint**.
3. Connect your repository; Render will automatically detect `render.yaml`.
4. When prompted for environment variables (`sync: false`), fill in:
   - `APP_PASSWORD` — your chosen workspace password
   - One or more provider keys: `GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`
5. Click **Apply** and wait for the build (`npm install --include=dev && npm run build`) and deploy (`npm start`) to finish.

### Option B: Manual Web Service Setup

1. In Render, click **New +** → **Web Service** and connect your repo.
2. Set:
   - **Runtime**: `Node`
   - **Instance Type**: `Free`
   - **Build Command**: `npm install --include=dev && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
3. Under **Environment** → **Environment Variables**, add:
   - `NODE_ENV` = `production`
   - `APP_PASSWORD` = `<your-password>`
   - `GROQ_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` (add whichever providers you want enabled)
4. Click **Create Web Service**. Once live, visit your `*.onrender.com` URL and sign in with `APP_PASSWORD`.

> **Note on Render Free Tier**: Free web services spin down after 15 minutes of inactivity and wake up on the next request. Conversation history is stored in your browser's `localStorage`, while server sessions expire after 24 hours (or upon server restart unless you add a fixed `SESSION_SECRET` env var).
