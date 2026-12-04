# Ultro Studium — Interactive Study Mind Maps, Spaced Flashcards & Quizzes

Ultro Studium is a calm, interactive learning workspace designed for studying any subject through radial mind maps, Anki-style spaced repetition decks, MCQ + Free Response quizzes with conceptual rubric grading and wrong-answer drilling, PDF/TXT document section labeling, and optional official AI APIs.

## Features
- **Radial Mind Maps**: Color-coded branches, inline editing, drag-to-reparent, Blind Recall mode, live minimap, Concept Inspector with built-in Dictionary lookup & AI Explain, and Markdown / SVG / Anki TSV exports.
- **Spaced Retention (`1h → 3h → 1d → 3d → 7d → 30d → 2mo`)**: Per-mind-map on/off toggle, in-app review reminders bell, and true mastery progression + Archive/Retire lifecycle.
- **Flashcards (Spaced Decks) + PDF/TXT Uploader & Labeler**: Upload `.pdf` or `.txt` files (parsed locally with zero API key), label sections you want to be quizzed on, and convert directly into Flashcards, Mind Maps, or Quizzes.
- **Quiz Studio**: Multiple Choice & Free Response with missing-concept diagnostics, Missed Questions Drill Bank, and hard-lockout Pressure Timers (in both Quiz and Flashcards).
- **6 Themes & Manrope Typography**: Cream & Orange, Light Blue & Cream, Light Mode, Dark Mode, Light Blue & Black, and Orange & Black.
- **Official AI APIs**: Easy setup for Claude (Anthropic), OpenAI, Google Gemini, or local Ollama (keys stay in session memory by default).
- **Cloud Sync**: Official Google Account Sign-In (Google Drive AppData sync) or deployable Cloudflare Workers + KV sync (`cloudflare/worker.js`), plus automatic local disk backup when running locally.

## Run Locally
```bash
npm install
npm start
```
Then open `http://127.0.0.1:4173`.
