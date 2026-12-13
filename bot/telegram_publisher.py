import csv
import json
import os
import re
from pathlib import Path
import time
import uuid
from urllib.parse import quote

import requests

try:
    from google import genai
    from google.genai import types
except Exception:
    genai = None
    types = None

BOT_TOKEN = os.environ.get("BOT_TOKEN", "").strip()
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
ADMIN_IDS = {value.strip() for value in os.environ.get("ADMIN_TELEGRAM_ID", "").split(",") if value.strip()}
CHANNEL_ID = os.environ.get("TELEGRAM_CHANNEL_ID", "").strip()
TG_API = f"https://api.telegram.org/bot{BOT_TOKEN}" if BOT_TOKEN else ""
TG_FILE_API = f"https://api.telegram.org/file/bot{BOT_TOKEN}" if BOT_TOKEN else ""
CSV_PATH = Path("replies.csv")
MAX_TELEGRAM_DOWNLOAD = 20 * 1024 * 1024
ai_client = genai.Client(api_key=GEMINI_API_KEY) if genai and GEMINI_API_KEY else None
http = requests.Session()


def load_state():
    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.")
    rows = supabase_request("telegram_bot_state", params={"select": "*", "id": "eq.main", "limit": "1"})
    if not rows:
        supabase_request("telegram_bot_state", "POST", {"id": "main", "last_update_id": 0})
        last_update_id = 0
    else:
        last_update_id = int(rows[0].get("last_update_id", 0))
    chats = supabase_request("telegram_chat_history", params={"select": "chat_id,history", "order": "updated_at.desc", "limit": "1000"})
    return {"last_update_id": last_update_id, "chats": {str(row["chat_id"]): row.get("history", []) for row in (chats or [])}}


def save_state(state):
    supabase_request("telegram_bot_state", "POST", {"id": "main", "last_update_id": int(state.get("last_update_id", 0)), "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, {"on_conflict": "id"})
    chats = [{"chat_id": int(chat_id), "history": history[-6:], "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())} for chat_id, history in state.get("chats", {}).items()]
    if chats:
        supabase_request("telegram_chat_history", "POST", chats, {"on_conflict": "chat_id"})


def tg(method, payload=None, timeout=35):
    response = http.post(f"{TG_API}/{method}", json=payload or {}, timeout=timeout)
    response.raise_for_status()
    data = response.json()
    if not data.get("ok"):
        raise RuntimeError(f"Telegram {method} failed: {data.get('description', 'unknown error')}")
    return data.get("result")


def send_message(chat_id, text, keyboard=None, reply_to=None):
    payload = {"chat_id": chat_id, "text": text}
    if keyboard:
        payload["reply_markup"] = {"inline_keyboard": keyboard}
    if reply_to:
        payload["reply_to_message_id"] = reply_to
    return tg("sendMessage", payload)


def answer_callback(callback_id, text=""):
    try:
        tg("answerCallbackQuery", {"callback_query_id": callback_id, "text": text})
    except Exception as exc:
        print(f"Callback acknowledgement failed: {exc}")


def supabase_request(table, method="GET", data=None, params=None):
    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("Supabase publishing is not configured.")
    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if method in ("POST", "PATCH"):
        headers["Prefer"] = ("resolution=merge-duplicates,return=representation" if params and params.get("on_conflict") else "return=representation")
    response = http.request(
        method,
        f"{SUPABASE_URL}/rest/v1/{table}",
        headers=headers,
        params=params,
        json=data,
        timeout=45,
    )
    response.raise_for_status()
    return response.json() if response.content else None


def load_knowledge_base():
    rows = []
    if CSV_PATH.exists():
        with CSV_PATH.open(encoding="utf-8", newline="") as handle:
            for row in csv.reader(handle):
                if row:
                    rows.append(" - ".join(row))
    return "\n".join(rows) or "No specific facts provided."


def generate_human_reply(history, latest_message):
    if not ai_client:
        return "Thanks for your message. The administrator will respond when available."
    prompt = (
        "Reply naturally and briefly in the user's language and tone. "
        "Use only relevant facts from this knowledge base. Never invent business details.\n\n"
        f"Knowledge base:\n{load_knowledge_base()}\n\n"
        f"Conversation:\n{chr(10).join(history[-6:])}\n\n"
        f"New message:\n{latest_message}"
    )
    try:
        response = ai_client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.65),
        )
        return (response.text or "").strip() or "Thanks. I will get back to you soon."
    except Exception as exc:
        print(f"Gemini error: {exc}")
        return "Thanks for your message. I will get back to you soon."


def admin_sender(message):
    return str(message.get("from", {}).get("id", "")) in ADMIN_IDS


def media_details(message):
    media = message.get("video") or message.get("document")
    if not media:
        return None
    mime = (media.get("mime_type") or "").lower()
    name = media.get("file_name") or f"learnhub_{media.get('file_unique_id', 'upload')}"
    ext = Path(name).suffix.lower()
    is_video = "video" in message or mime.startswith("video/") or ext in {".mp4", ".m4v", ".webm", ".mov", ".ogv"}
    if is_video:
        return media, "video", name, mime if mime.startswith("video/") else "video/mp4"
    if mime == "application/pdf" or ext == ".pdf":
        return media, "ebook", name if ext else name + ".pdf", "application/pdf"
    return None


def create_draft(message, details):
    media, media_type, filename, mime = details
    draft_id = str(uuid.uuid4())
    row = {
        "id": draft_id,
        "telegram_user_id": int(message["from"]["id"]),
        "telegram_chat_id": int(message["chat"]["id"]),
        "telegram_message_id": int(message["message_id"]),
        "file_id": media["file_id"],
        "file_unique_id": media.get("file_unique_id"),
        "file_name": filename[:200],
        "mime_type": mime,
        "media_type": media_type,
        "status": "awaiting_confirmation",
    }
    supabase_request("content_drafts", "POST", row)
    return draft_id


def get_draft(user_id, chat_id):
    rows = supabase_request(
        "content_drafts",
        params={
            "select": "*",
            "telegram_user_id": f"eq.{int(user_id)}",
            "telegram_chat_id": f"eq.{int(chat_id)}",
            "status": "in.(awaiting_confirmation,awaiting_title,awaiting_description,awaiting_category,preview)",
            "order": "created_at.desc",
            "limit": "1",
        },
    )
    return rows[0] if rows else None


def update_draft(draft_id, fields):
    rows = supabase_request("content_drafts", "PATCH", fields, {"id": f"eq.{draft_id}"})
    return rows[0] if rows else None


def show_preview(chat_id, draft):
    text = (
        "📚 LearnHub publishing preview\n\n"
        f"Title: {draft.get('title') or '—'}\n"
        f"Description: {draft.get('description') or '—'}\n"
        f"Category: {draft.get('category') or '—'}\n"
        f"File: {draft.get('file_name') or 'Media'}\n"
        f"Type: {draft.get('media_type') or '—'}\n\n"
        "Publish this resource?"
    )
    keyboard = [
        [{"text": "✅ Publish", "callback_data": f"pub:{draft['id']}"}],
        [
            {"text": "Edit title", "callback_data": f"edit_title:{draft['id']}"},
            {"text": "Edit description", "callback_data": f"edit_description:{draft['id']}"},
        ],
        [
            {"text": "Edit category", "callback_data": f"edit_category:{draft['id']}"},
            {"text": "Cancel", "callback_data": f"cancel:{draft['id']}"},
        ],
    ]
    send_message(chat_id, text, keyboard)


def safe_filename(name):
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(name).name).strip("._")
    return (base or "learnhub-resource")[:150]


def publish_draft(chat_id, draft):
    if not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("Supabase publishing secret is not configured.")
    file_info = tg("getFile", {"file_id": draft["file_id"]})
    file_size = int(file_info.get("file_size") or 0)
    if file_size > MAX_TELEGRAM_DOWNLOAD:
        raise ValueError("Telegram Bot API download is limited to 20 MB for this bot.")
    download = http.get(f"{TG_FILE_API}/{file_info['file_path']}", timeout=120)
    download.raise_for_status()
    payload = download.content
    if len(payload) > MAX_TELEGRAM_DOWNLOAD:
        raise ValueError("Telegram Bot API download is limited to 20 MB for this bot.")

    extension = Path(draft.get("file_name") or "").suffix or (".mp4" if draft["media_type"] == "video" else ".pdf")
    object_path = f"telegram/{draft['id']}/{safe_filename(draft.get('file_name') or ('resource' + extension))}"
    storage_url = f"{SUPABASE_URL}/storage/v1/object/course-media/{quote(object_path, safe='/')}"
    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": draft.get("mime_type") or ("video/mp4" if draft["media_type"] == "video" else "application/pdf"),
        "x-upsert": "true",
    }
    uploaded = http.post(storage_url, headers=headers, data=payload, timeout=120)
    uploaded.raise_for_status()
    public_url = f"{SUPABASE_URL}/storage/v1/object/public/course-media/{quote(object_path, safe='/')}"

    resource_id = f"tg-{draft['id']}"
    resource = {
        "id": resource_id,
        "title": draft["title"],
        "category": draft["category"],
        "description": draft["description"],
        "media_type": draft["media_type"],
        "url": public_url,
        "storage_path": object_path,
        "status": "published",
    }
    supabase_request("library_resources", "POST", resource, {"on_conflict": "id"})
    update_draft(draft["id"], {"status": "published", "storage_path": object_path})
    if CHANNEL_ID:
        method = "sendVideo" if draft["media_type"] == "video" else "sendDocument"
        tg(method, {
            "chat_id": CHANNEL_ID,
            "video" if draft["media_type"] == "video" else "document": draft["file_id"],
            "caption": f"{draft['title']}\n{draft['description']}\nCategory: {draft['category']}",
        })
    send_message(chat_id, f"✅ Published to LearnHub.\n\n{draft['title']}\nCategory: {draft['category']}\nThe library refreshes automatically.")


def handle_admin_text(message, draft):
    chat_id = message["chat"]["id"]
    text = (message.get("text") or "").strip()
    if not text:
        return
    stage = draft["status"]
    if stage == "awaiting_title":
        update_draft(draft["id"], {"title": text[:180], "status": "awaiting_description"})
        send_message(chat_id, "Now send a short description for this resource.")
    elif stage == "awaiting_description":
        update_draft(draft["id"], {"description": text[:1500], "status": "awaiting_category"})
        send_message(chat_id, "Choose a category by sending its name (for example: Business, Technology, Language, Health, or General).")
    elif stage == "awaiting_category":
        updated = update_draft(draft["id"], {"category": text[:80], "status": "preview"})
        show_preview(chat_id, updated or {**draft, "category": text[:80], "status": "preview"})
    elif stage == "awaiting_confirmation":
        send_message(chat_id, "Please confirm the upload using the buttons below.")
    elif stage == "preview":
        send_message(chat_id, "Use the preview buttons to publish, edit a field, or cancel.")


def handle_callback(callback):
    callback_id = callback["id"]
    data = callback.get("data", "")
    message = callback.get("message") or {}
    chat_id = message.get("chat", {}).get("id")
    sender_id = callback.get("from", {}).get("id")
    if not chat_id or not admin_sender({"from": {"id": sender_id}}):
        answer_callback(callback_id, "Not authorized")
        return
    try:
        action, draft_id = data.split(":", 1)
        rows = supabase_request("content_drafts", params={
            "select": "*", "id": f"eq.{draft_id}",
            "telegram_user_id": f"eq.{int(sender_id)}",
            "telegram_chat_id": f"eq.{int(chat_id)}", "limit": "1",
        })
        if not rows:
            answer_callback(callback_id, "Draft not found")
            return
        draft = rows[0]
        if action == "confirm":
            update_draft(draft_id, {"status": "awaiting_title"})
            answer_callback(callback_id, "Upload confirmed")
            send_message(chat_id, "Great. Send the resource title.")
        elif action == "cancel":
            update_draft(draft_id, {"status": "cancelled"})
            answer_callback(callback_id, "Draft cancelled")
            send_message(chat_id, "Draft cancelled. Your file was not published.")
        elif action in ("edit_title", "edit_description", "edit_category"):
            stage = {"edit_title": "awaiting_title", "edit_description": "awaiting_description", "edit_category": "awaiting_category"}[action]
            update_draft(draft_id, {"status": stage})
            answer_callback(callback_id, "Edit mode")
            prompts = {"awaiting_title": "Send the corrected title.", "awaiting_description": "Send the corrected description.", "awaiting_category": "Send the corrected category."}
            send_message(chat_id, prompts[stage])
        elif action == "pub":
            if draft["status"] != "preview" or not all(draft.get(k) for k in ("title", "description", "category")):
                answer_callback(callback_id, "Complete the preview fields first")
                return
            answer_callback(callback_id, "Publishing…")
            publish_draft(chat_id, draft)
        else:
            answer_callback(callback_id, "Unknown action")
    except Exception as exc:
        print(f"Callback error: {exc}")
        answer_callback(callback_id, "Action failed")
        send_message(chat_id, f"Unable to complete that action: {exc}")


def handle_message(message, state):
    chat_id = message["chat"]["id"]
    sender_id = str(message.get("from", {}).get("id", ""))
    if admin_sender(message):
        details = media_details(message)
        if details:
            if not SUPABASE_SERVICE_ROLE_KEY:
                send_message(chat_id, "Publishing is not configured yet. The administrator must add the Supabase server secret.")
                return
            try:
                draft_id = create_draft(message, details)
                keyboard = [[
                    {"text": "✅ Confirm upload", "callback_data": f"confirm:{draft_id}"},
                    {"text": "Cancel", "callback_data": f"cancel:{draft_id}"},
                ]]
                send_message(chat_id, "I received your file. Confirm that you want to prepare it for LearnHub publishing.", keyboard)
            except Exception as exc:
                print(f"Draft creation error: {exc}")
                send_message(chat_id, f"Could not start the publishing draft: {exc}")
            return
        pending = get_draft(sender_id, chat_id) if SUPABASE_SERVICE_ROLE_KEY else None
        if pending and message.get("text") and not message["text"].startswith("/"):
            handle_admin_text(message, pending)
            return
    text_value = (message.get("text") or "").strip()
    if text_value.startswith("/start") or text_value.startswith("/help"):
        send_message(chat_id, "Welcome to LearnHub. Send learning questions here. Authorized administrators can upload a video or PDF and follow the guided publishing steps.")
        return
    if not text_value:
        return
    history = state["chats"].get(str(chat_id), [])
    try:
        tg("sendChatAction", {"chat_id": chat_id, "action": "typing"})
    except Exception:
        pass
    reply = generate_human_reply(history, text_value)
    if reply:
        send_message(chat_id, reply)
        history.extend([f"Them: {text_value}", f"You: {reply}"])
        state["chats"][str(chat_id)] = history[-6:]


def main():
    if not BOT_TOKEN:
        raise RuntimeError("BOT_TOKEN secret is required.")
    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("Supabase publishing secrets are required.")
    state = load_state()
    offset = int(state.get("last_update_id", 0)) + 1
    try:
        response = http.get(
            f"{TG_API}/getUpdates",
            params={"offset": offset, "timeout": 10, "allowed_updates": json.dumps(["message", "callback_query"])},
            timeout=20,
        )
        response.raise_for_status()
        data = response.json()
        if not data.get("ok"):
            raise RuntimeError(data.get("description", "Telegram getUpdates failed"))
        updates = data.get("result", [])
    except requests.RequestException as exc:
        raise RuntimeError(f"Telegram polling failed: {exc}") from exc
    if not updates:
        print("No new Telegram updates.")
        return
    print(f"Received {len(updates)} Telegram update(s).")
    for update in updates:
        state["last_update_id"] = int(update["update_id"])
        try:
            if update.get("callback_query"):
                handle_callback(update["callback_query"])
            elif update.get("message"):
                handle_message(update["message"], state)
        except Exception as exc:
            print(f"Update {update.get('update_id')} failed: {exc}")
        save_state(state)


if __name__ == "__main__":
    main()
