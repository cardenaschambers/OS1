# OS1 — Personal AI Companion

OS1 is a lightweight, self-hosted AI assistant web application built with **FastAPI**, **SQLite**, **Google Gemini**, and **Edge TTS**, paired with a custom HTML/CSS/JavaScript interface.

## Features

- **Conversational AI (`Gemini`)**: Multi-turn chat powered by the Google GenAI SDK (`gemini-2.5-flash` by default).
- **Persistent Threads & Memories (`SQLite`)**: Automatically saves chat threads, titles, message history, and custom user memories in `os1.db`.
- **Voice Synthesis (`Edge TTS`)**: Natural text-to-speech playback with automatic English/Spanish voice selection.
- **File & Image Context Support**: Supports `.txt`, `.md`, `.csv`, `.json`, `.py`, `.js`, `.xlsx`, `.pdf`, and image attachments (`.png`, `.jpg`, `.jpeg`, `.webp`).
- **Responsive Web UI**: Custom frontend served directly from FastAPI with mobile and desktop layouts.

## Project Structure

```text
.
├── app.py              # FastAPI backend, SQLite persistence, Gemini & TTS endpoints
├── requirements.txt    # Python dependencies
├── .env.example        # Environment variable template
├── os1.db              # Auto-generated SQLite database (created on startup)
└── static/
    ├── index.html      # Main web interface
    ├── styles.css      # Responsive styling
    └── app.js          # Frontend state, chat logic, audio & UI interactions
```

## Setup & Run

```powershell
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env
# Add your GEMINI_API_KEY in .env
.\venv\Scripts\python.exe -m uvicorn app:app --reload --port 8000
```

Then open `http://localhost:8000`.
