# Campus Lost & Found Portal (AI-Powered Full Stack)

**Course:** CS1309 Web Technology Mini Project  
**Theme:** RV University (Navy, Gold & Cream)

## Architecture

- **Frontend (`public/`):** HTML5, CSS3, Bootstrap 5.3.3, Vanilla ES6 JavaScript (`index.html`, `style.css`, `script.js`).
- **Backend (`server.js`):** Node.js + Express REST API serving the frontend and persisting reports in `data/items.json`.
- **AI Engine (`services/aiService.js`):** Uses **Google Gemini (`gemini-2.5-flash`)** when `GEMINI_API_KEY` is configured in `.env`, with an automatic **Smart Local NLP Fallback** (token + synonym similarity) so all search, matching, claim verification, and Q&A features still work offline or without an API key.

## AI Capabilities

1. **AI Photo Auto-Fill (`POST /api/ai/analyze-photo`)** — Upload an item photo in the report form and click **AI Auto-Fill from Photo** to detect the item name, category, and visual description using Gemini Vision.
2. **Automatic Lost ↔ Found Matching (`GET /api/ai/matches/:id`, `POST /api/items`)** — Every new report automatically checks opposite-type open items and displays confidence-scored matches.
3. **AI Semantic Search (`POST /api/ai/search`)** — Understands natural-language queries like *"something to charge my macbook"* or *"specs near canteen"*.
4. **AI Claim Verification (`POST /api/items/:id/claim`)** — Evaluates a claimant's proof of ownership against the reported details (and photo, when Gemini is enabled) and records a verdict (`Likely Match`, `Needs Review`, `Low Match`).
5. **Campus AI Assistant (`POST /api/ai/chat`)** — Answers natural-language questions about reported items and office hours/rules.

## Setup & Run

1. Install dependencies:
   ```bash
   npm install
   ```
2. *(Optional, recommended for Gemini Vision & LLM)* Copy `.env.example` to `.env` and add your free key from [Google AI Studio](https://aistudio.google.com/apikey):
   ```env
   GEMINI_API_KEY=your_key_here
   ```
3. Start the server:
   ```bash
   npm start
   ```
4. Open [http://localhost:3000](http://localhost:3000) in your browser.
