import base64
from contextlib import asynccontextmanager
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import sqlite3
import traceback
from typing import Any, Literal

import edge_tts
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

try:
    from google import genai
    from google.genai import types as genai_types
except Exception:  # pragma: no cover
    genai = None
    genai_types = None

try:
    from openpyxl import load_workbook
except Exception:  # pragma: no cover
    load_workbook = None

try:
    from pypdf import PdfReader
except Exception:  # pragma: no cover
    PdfReader = None


logger = logging.getLogger("os1")
BASE_DIR = Path(__file__).resolve().parent

# Auto-load local .env before reading environment variables
env_file = BASE_DIR / ".env"
if env_file.exists():
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))

STATIC_DIR = Path(os.getenv("OS1_STATIC_DIR", BASE_DIR / "static")).resolve()
DB_PATH = Path(os.getenv("OS1_DB_PATH", BASE_DIR / "os1.db")).resolve()
GEMINI_MODEL = os.getenv("OS1_GEMINI_MODEL", "gemini-2.5-flash").strip()
MAX_UPLOAD_BYTES = int(os.getenv("OS1_MAX_UPLOAD_MB", "10")) * 1024 * 1024

DEFAULT_FEMALE_VOICES = {
    "en": os.getenv("OS1_TTS_VOICE_EN", "en-US-AvaNeural"),
    "es": os.getenv("OS1_TTS_VOICE_ES", "es-EC-AndreaNeural"),
}

TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".csv",
    ".json",
    ".log",
    ".py",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".css",
    ".html",
    ".xml",
    ".yaml",
    ".yml",
    ".sql",
}
IMAGE_EXTENSIONS = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


class MessageItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = ""


class MemoryItem(BaseModel):
    id: str
    text: str


class AttachmentPayload(BaseModel):
    kind: Literal["image", "text", "spreadsheet", "pdf"]
    filename: str
    mime_type: str | None = None
    base64: str | None = None
    text: str | None = None


class ChatRequest(BaseModel):
    thread_id: str
    title: str | None = None
    messages: list[MessageItem] = Field(default_factory=list)
    memories: list[MemoryItem] = Field(default_factory=list)
    attachment: AttachmentPayload | None = None


class ThreadCreateRequest(BaseModel):
    id: str
    title: str = "New Chat"
    messages: list[MessageItem] | None = None


class ThreadRenameRequest(BaseModel):
    title: str


class TTSRequest(BaseModel):
    text: str
    voice: str | None = None


def _ensure_schema(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS threads (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT 'New Chat',
            messages_json TEXT NOT NULL DEFAULT '[]',
            updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
        )
        """
    )
    cols = {
        row["name"]
        for row in conn.execute("PRAGMA table_info(threads)").fetchall()
    }
    if "messages_json" not in cols:
        conn.execute("ALTER TABLE threads ADD COLUMN messages_json TEXT NOT NULL DEFAULT '[]'")
    if "updated_at" not in cols:
        conn.execute(
            "ALTER TABLE threads ADD COLUMN updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))"
        )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS memories (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
        )
        """
    )
    conn.commit()


def get_db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    _ensure_schema(conn)
    return conn


def init_db() -> None:
    with get_db() as conn:
        _ensure_schema(conn)


def load_all_threads(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, title, messages_json, updated_at FROM threads ORDER BY updated_at DESC, rowid DESC"
    ).fetchall()
    result: list[dict[str, Any]] = []
    for row in rows:
        try:
            messages = json.loads(row["messages_json"] or "[]")
            if not isinstance(messages, list):
                messages = []
        except json.JSONDecodeError:
            messages = []
        result.append(
            {
                "id": row["id"],
                "title": row["title"] or "New Chat",
                "messages": messages,
                "updated_at": row["updated_at"],
            }
        )
    return result


def load_all_memories(conn: sqlite3.Connection) -> list[dict[str, str]]:
    rows = conn.execute(
        "SELECT id, text FROM memories ORDER BY created_at ASC, rowid ASC"
    ).fetchall()
    return [{"id": row["id"], "text": row["text"]} for row in rows]


def upsert_thread(
    conn: sqlite3.Connection,
    thread_id: str,
    title: str | None = None,
    messages: list[dict[str, str]] | None = None,
) -> str:
    existing = conn.execute(
        "SELECT title, messages_json FROM threads WHERE id = ?",
        (thread_id,),
    ).fetchone()

    final_title = (
        title.strip()[:60]
        if isinstance(title, str) and title.strip()
        else (existing["title"] if existing else "New Chat")
    )

    if messages is not None:
        final_messages_json = json.dumps(messages, ensure_ascii=False)
    elif existing:
        final_messages_json = existing["messages_json"]
    else:
        final_messages_json = "[]"

    conn.execute(
        """
        INSERT INTO threads (id, title, messages_json, updated_at)
        VALUES (?, ?, ?, strftime('%s', 'now'))
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            messages_json = excluded.messages_json,
            updated_at = strftime('%s', 'now')
        """,
        (thread_id, final_title, final_messages_json),
    )
    return final_title


def derive_thread_title(messages: list[MessageItem], current_title: str | None) -> str:
    clean = (current_title or "").strip()
    if clean and clean != "New Chat":
        return clean[:60]
    for msg in messages:
        if msg.role == "user" and msg.content.strip():
            single_line = " ".join(msg.content.split())
            return (single_line[:44].rstrip() + "…") if len(single_line) > 44 else single_line
    return "New Chat"


def extract_xlsx_text(raw: bytes, max_rows: int = 150) -> str:
    if load_workbook is None:
        raise RuntimeError("Install openpyxl to parse .xlsx spreadsheets.")
    wb = load_workbook(BytesIO(raw), data_only=True)
    sections: list[str] = []
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        lines = [f"### Sheet: {sheet_name}"]
        for row_idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
            if row_idx > max_rows:
                lines.append("... (truncated additional rows)")
                break
            if any(cell is not None and str(cell).strip() != "" for cell in row):
                cells = [str(cell).strip() if cell is not None else "" for cell in row]
                lines.append(" | ".join(cells))
        sections.append("\n".join(lines))
    return "\n\n".join(sections)


def extract_pdf_text(raw: bytes, max_pages: int = 30) -> str:
    if PdfReader is None:
        raise RuntimeError("Install pypdf to parse .pdf documents.")
    reader = PdfReader(BytesIO(raw))
    pages: list[str] = []
    for page_num, page in enumerate(reader.pages[:max_pages], start=1):
        extracted = (page.extract_text() or "").strip()
        if extracted:
            pages.append(f"[Page {page_num}]\n{extracted}")
    return "\n\n".join(pages)


def choose_tts_voice(text: str, explicit_voice: str | None = None) -> str:
    if explicit_voice and explicit_voice.strip():
        return explicit_voice.strip()
    lowered = text.lower()
    is_spanish = any(ch in lowered for ch in ("á", "é", "í", "ó", "ú", "ñ", "¿", "¡")) or any(
        word in lowered.split() for word in ("hola", "gracias", "por", "qué", "como", "cómo", "puedo")
    )
    return DEFAULT_FEMALE_VOICES["es" if is_spanish else "en"]


def build_system_instruction(memories: list[MemoryItem]) -> str:
    base = (
        "You are OS1, a calm, thoughtful, clear, and helpful personal companion. "
        "Match the user's language naturally and keep answers clear and well-structured."
    )
    if not memories:
        return base
    mem_lines = "\n".join(f"- {m.text.strip()}" for m in memories if m.text.strip())
    if not mem_lines:
        return base
    return f"{base}\n\nSaved user memories:\n{mem_lines}"


def generate_gemini_reply(
    messages: list[MessageItem],
    memories: list[MemoryItem],
    attachment: AttachmentPayload | None = None,
) -> str:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="GEMINI_API_KEY is not set in .env or environment variables.",
        )
    if genai is None or genai_types is None:
        raise HTTPException(
            status_code=500,
            detail="google-genai SDK is not installed.",
        )

    contents: list[Any] = []

    for idx, msg in enumerate(messages):
        role = "user" if msg.role == "user" else "model"
        parts: list[Any] = []
        if msg.content:
            parts.append(genai_types.Part.from_text(text=msg.content))

        is_last_user_msg = idx == len(messages) - 1 and role == "user"
        if is_last_user_msg and attachment:
            if attachment.kind == "image" and attachment.base64:
                try:
                    img_bytes = base64.b64decode(attachment.base64)
                    parts.append(
                        genai_types.Part.from_bytes(
                            data=img_bytes,
                            mime_type=attachment.mime_type or "image/png",
                        )
                    )
                except Exception as exc:
                    raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}")
            elif attachment.kind in ("text", "spreadsheet", "pdf") and attachment.text:
                parts.append(
                    genai_types.Part.from_text(
                        text=f"\n\n[Attached file: {attachment.filename}]\n{attachment.text}"
                    )
                )

        if parts:
            contents.append(genai_types.Content(role=role, parts=parts))

    while contents and contents[0].role == "model":
        contents.pop(0)

    if not contents:
        contents = [genai_types.Content(role="user", parts=[genai_types.Part.from_text(text="Hello")])]

    config = genai_types.GenerateContentConfig(
        system_instruction=build_system_instruction(memories),
    )

    try:
        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config=config,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Gemini error:\n%s", traceback.format_exc())
        raise HTTPException(status_code=502, detail=f"Gemini request failed: {exc}")

    return (response.text or "").strip()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="OS1", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="static/index.html not found.")
    return FileResponse(str(index_file))


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    try:
        with get_db() as conn:
            return {
                "threads": load_all_threads(conn),
                "memories": load_all_memories(conn),
            }
    except sqlite3.DatabaseError as exc:
        logger.error("Corrupt SQLite DB at %s:\n%s", DB_PATH, traceback.format_exc())
        backup_path = DB_PATH.with_suffix(".db.bak")
        if DB_PATH.exists():
            DB_PATH.replace(backup_path)
        init_db()
        with get_db() as conn:
            return {
                "threads": load_all_threads(conn),
                "memories": load_all_memories(conn),
                "recovered_from_corrupt_db": True,
                "note": str(exc),
            }
    except Exception as exc:
        logger.error("GET /api/state failed:\n%s", traceback.format_exc())
        raise HTTPException(status_code=500, detail=f"State load error: {exc}")


@app.post("/api/threads")
def create_thread(payload: ThreadCreateRequest) -> dict[str, Any]:
    thread_id = payload.id.strip()
    if not thread_id:
        raise HTTPException(status_code=400, detail="Thread id is required.")

    title = payload.title.strip()[:60] if payload.title and payload.title.strip() else "New Chat"
    messages = (
        [{"role": m.role, "content": m.content} for m in payload.messages]
        if payload.messages
        else [{"role": "assistant", "content": "Hello. What's on your mind today?"}]
    )

    with get_db() as conn:
        existing = conn.execute(
            "SELECT id, title, messages_json FROM threads WHERE id = ?",
            (thread_id,),
        ).fetchone()
        if existing:
            return {
                "ok": True,
                "id": existing["id"],
                "title": existing["title"],
                "messages": json.loads(existing["messages_json"] or "[]"),
            }

        saved_title = upsert_thread(conn, thread_id=thread_id, title=title, messages=messages)
        conn.commit()

    return {"ok": True, "id": thread_id, "title": saved_title, "messages": messages}


@app.patch("/api/threads/{thread_id}")
def rename_thread(thread_id: str, payload: ThreadRenameRequest) -> dict[str, Any]:
    clean_title = payload.title.strip()[:60]
    if not clean_title:
        raise HTTPException(status_code=400, detail="Title cannot be empty.")
    with get_db() as conn:
        row = conn.execute("SELECT id FROM threads WHERE id = ?", (thread_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Thread not found.")
        upsert_thread(conn, thread_id=thread_id, title=clean_title)
        conn.commit()
    return {"id": thread_id, "title": clean_title}


@app.delete("/api/threads/{thread_id}")
def delete_thread(thread_id: str) -> dict[str, str]:
    with get_db() as conn:
        conn.execute("DELETE FROM threads WHERE id = ?", (thread_id,))
        conn.commit()
    return {"status": "deleted", "id": thread_id}


@app.post("/api/memories")
def add_memory(payload: MemoryItem) -> dict[str, str]:
    mem_id = payload.id.strip()
    text = payload.text.strip()
    if not mem_id or not text:
        raise HTTPException(status_code=400, detail="Memory id and text are required.")
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO memories (id, text)
            VALUES (?, ?)
            ON CONFLICT(id) DO UPDATE SET text = excluded.text
            """,
            (mem_id, text),
        )
        conn.commit()
    return {"id": mem_id, "text": text}


@app.delete("/api/memories/{memory_id}")
def delete_memory(memory_id: str) -> dict[str, str]:
    with get_db() as conn:
        conn.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
        conn.commit()
    return {"status": "deleted", "id": memory_id}


@app.post("/api/upload")
async def upload_file(file: UploadFile = File(...)) -> dict[str, Any]:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")

    ext = Path(file.filename).suffix.lower()
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds 10 MB limit.")

    if ext in TEXT_EXTENSIONS:
        return {
            "filename": file.filename,
            "kind": "text",
            "text": raw.decode("utf-8", errors="replace")[:12000],
        }

    if ext == ".xlsx":
        try:
            text = extract_xlsx_text(raw)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Spreadsheet error: {exc}")
        return {"filename": file.filename, "kind": "spreadsheet", "text": text[:12000]}

    if ext == ".pdf":
        try:
            text = extract_pdf_text(raw)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"PDF error: {exc}")
        return {"filename": file.filename, "kind": "pdf", "text": text[:12000]}

    if ext in IMAGE_EXTENSIONS:
        return {
            "filename": file.filename,
            "kind": "image",
            "mime_type": IMAGE_EXTENSIONS[ext],
            "base64": base64.b64encode(raw).decode("ascii"),
            "text": f"[Image attached: {file.filename}]",
        }

    raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}")


@app.post("/api/chat")
def chat_endpoint(payload: ChatRequest) -> dict[str, str]:
    thread_id = payload.thread_id.strip()
    if not thread_id:
        raise HTTPException(status_code=400, detail="thread_id is required.")

    reply = generate_gemini_reply(
        messages=payload.messages,
        memories=payload.memories,
        attachment=payload.attachment,
    )

    serialized_messages = [
        {"role": m.role, "content": m.content} for m in payload.messages
    ] + [{"role": "assistant", "content": reply}]

    next_title = derive_thread_title(payload.messages, payload.title)

    with get_db() as conn:
        saved_title = upsert_thread(
            conn,
            thread_id=thread_id,
            title=next_title,
            messages=serialized_messages,
        )
        conn.commit()

    return {"reply": reply, "title": saved_title}


@app.post("/api/tts")
async def tts_endpoint(payload: TTSRequest) -> Response:
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is required for TTS.")

    primary_voice = choose_tts_voice(text, payload.voice)
    candidates = [primary_voice, "en-US-JennyNeural", "es-ES-ElviraNeural"]
    seen: set[str] = set()
    last_error = "TTS returned empty audio."

    for voice in candidates:
        if not voice or voice in seen:
            continue
        seen.add(voice)

        audio_buffer = BytesIO()
        try:
            communicate = edge_tts.Communicate(text=text, voice=voice)
            async for chunk in communicate.stream():
                if chunk.get("type") == "audio" and chunk.get("data"):
                    audio_buffer.write(chunk["data"])
        except Exception as exc:
            last_error = str(exc)
            logger.warning("TTS voice %s failed: %s", voice, exc)
            continue

        audio_bytes = audio_buffer.getvalue()
        if audio_bytes:
            return Response(content=audio_bytes, media_type="audio/mpeg")

    raise HTTPException(status_code=502, detail=f"TTS synthesis failed: {last_error}")
