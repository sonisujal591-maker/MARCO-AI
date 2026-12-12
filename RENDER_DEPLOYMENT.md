# MARCO AI — Render Deployment Guide

Follow these steps to deploy MARCO AI successfully on Render as a production web service.

## 1. Web Service Configuration on Render

Create a new **Web Service** on Render connected to your GitHub repository:
- **Environment**: `Node`
- **Build Command**: `npm install --include=dev && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/api/health`

---

## 2. Environment Variables (Optional Fallback & Security)

In the Render Dashboard → Your Service → **Environment**, add the following environment variables. Note: You can also connect and manage any provider directly from **Settings → Universal API Connection** in the app (encrypted in SQLite with `MARCO_ENC_KEY`).

### Core & Security
- `NODE_ENV` = `production`
- `MARCO_ENC_KEY` = `[Generate a secure 32-character random hex string for AES-256-GCM encryption]`
- `SESSION_SECRET` = `[Generate a secure random session secret]`
- `ALLOWED_ORIGIN` = `https://your-render-app-name.onrender.com`

### Chat AI Provider Keys
- `OPENROUTER_API_KEY` = `[Your OpenRouter API Key for Centralized Gateway]`
- `GROQ_API_KEY` = `[Your Groq API Key]`
- `OPENAI_API_KEY` = `[Your OpenAI API Key]`
- `ANTHROPIC_API_KEY` = `[Your Anthropic API Key]`
- `GEMINI_API_KEY` = `[Your Google Gemini API Key]`

### Image & Video Generation Keys
- `FAL_API_KEY` = `[Your Fal.ai API Key for Image & Video Studio]`
- `REPLICATE_API_TOKEN` = `[Your Replicate API Token for Image & Video Studio]`
- `STABILITY_API_KEY` = `[Your Stability AI API Key for Image Generation]`

### Optional Search & Utility Keys
- `TAVILY_API_KEY` = `[Tavily Search API Key]`
- `BRAVE_API_KEY` = `[Brave Search API Key]`
- `OPENWEATHER_API_KEY` = `[OpenWeather API Key]`
- `GOOGLE_PLACES_API_KEY` = `[Google Places API Key]`

### Authentication & Super Admin
- `ADMIN_EMAIL` = `sonisujal591@gmail.com`

---

## 3. Database Persistence on Render
MARCO AI automatically provisions a high-performance SQLite WAL database in `./data/marco.sqlite`. For persistent disk storage across deployments on Render, attach a **Render Disk** mounted at `/app/applet/data` or configure `MARCO_DB_PATH`.
