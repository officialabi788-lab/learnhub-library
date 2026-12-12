"""GitHub Actions Telegram media sync. All credentials are supplied as secrets."""
import json
import os
import re
import time
from datetime import datetime, timezone
import urllib.request
import urllib.parse
import urllib.error

BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
ADMIN_ID = os.environ.get("ADMIN_TELEGRAM_ID", "").strip()
GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
REPO = os.environ.get("GITHUB_REPOSITORY", "").strip()
BRANCH = os.environ.get("GITHUB_BRANCH", "main").strip()

TG_API = f"https://api.telegram.org/bot{BOT_TOKEN}" if BOT_TOKEN else ""
TG_FILE_API = f"https://api.telegram.org/file/bot{BOT_TOKEN}" if BOT_TOKEN else ""
GH_API = f"https://api.github.com/repos/{REPO}" if REPO else ""
OFFSET_FILE = "data/telegram_offset.json"
LIBRARY_FILE = "data/library.json"
RELEASE_TAG = "media-library"
MAX_TELEGRAM_DOWNLOAD = 20 * 1024 * 1024


def validate_config():
    missing = [name for name, value in {
        "TELEGRAM_BOT_TOKEN": BOT_TOKEN, "ADMIN_TELEGRAM_ID": ADMIN_ID,
        "GITHUB_TOKEN": GITHUB_TOKEN, "GITHUB_REPOSITORY": REPO
    }.items() if not value]
    if missing:
        raise RuntimeError("Missing required environment variables: " + ", ".join(missing))
    if not ADMIN_ID.isdigit():
        raise RuntimeError("ADMIN_TELEGRAM_ID must be a numeric Telegram user ID.")


def tg_request(method, params=None):
    url = f"{TG_API}/{method}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "LearnHub-Telegram-Sync/2.0"})
    with urllib.request.urlopen(req, timeout=35) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not data.get("ok"):
        raise RuntimeError(f"Telegram API rejected {method}: {data.get('description', 'unknown error')}")
    return data


def send_message(msg, text):
    """Send a reply, including the required Business connection identifier."""
    chat_id = msg.get("chat", {}).get("id")
    if not chat_id:
        print("Cannot reply: update has no chat ID.")
        return
    params = {"chat_id": chat_id, "text": text}
    if msg.get("business_connection_id"):
        params["business_connection_id"] = msg["business_connection_id"]
    last_error = None
    for attempt in range(4):
        try:
            tg_request("sendMessage", params)
            return
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last_error = exc
            wait_seconds = 2 ** attempt
            print(f"Telegram sendMessage network error (attempt {attempt + 1}/4): {exc}. Retrying in {wait_seconds}s.")
            time.sleep(wait_seconds)
    raise RuntimeError(f"Could not deliver Telegram reply after 4 attempts: {last_error}") from last_error


def handle_text_message(msg, sender_id):
    incoming = (msg.get("text") or "").strip()
    command = incoming.split(maxsplit=1)[0].split("@", 1)[0].lower() if incoming else ""
    if command in ("/start", "/help"):
        reply = (
            "Welcome to LearnHub Library! 📚\n\n"
            "I publish learning videos and PDF books to the LearnHub website.\n"
            "To submit content, send an MP4 video or PDF with this caption format:\n"
            "Title | Category | Description\n\n"
            "Example:\n"
            "Digital Marketing Basics | Business | Introduction to digital marketing"
        )
    elif sender_id == ADMIN_ID:
        reply = (
            "I received your message. To publish a resource, attach an MP4 video or PDF "
            "and include: Title | Category | Description. Text messages are not published."
        )
    else:
        reply = (
            "Hello! Welcome to LearnHub Library. 📚 "
            "This bot publishes learning videos and PDF books. "
            "Please contact the LearnHub administrator to submit content."
        )
    send_message(msg, reply)


def download_bytes(url, expected_size=None):
    if expected_size and expected_size > MAX_TELEGRAM_DOWNLOAD:
        raise ValueError("Telegram Bot API download limit is 20 MB for this bot.")
    req = urllib.request.Request(url, headers={"User-Agent": "LearnHub-Telegram-Sync/2.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = resp.read(MAX_TELEGRAM_DOWNLOAD + 1)
    if len(data) > MAX_TELEGRAM_DOWNLOAD:
        raise ValueError("Telegram Bot API download limit is 20 MB for this bot.")
    return data


def gh_request(url, method="GET", data=None, content_type="application/json"):
    headers = {"Authorization": f"Bearer {GITHUB_TOKEN}", "Accept": "application/vnd.github+json", "User-Agent": "LearnHub-Telegram-Sync"}
    if isinstance(data, (dict, list)):
        data = json.dumps(data).encode("utf-8")
    if data is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=90) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def get_or_create_release():
    try:
        return gh_request(f"{GH_API}/releases/tags/{RELEASE_TAG}")
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
        return gh_request(f"{GH_API}/releases", method="POST", data={
            "tag_name": RELEASE_TAG, "name": "LearnHub Media Library",
            "body": "Automated storage for LearnHub videos and e-books.",
            "draft": False, "prerelease": False
        })


def load_json(path, default):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as handle:
        content = handle.read().strip()
    return json.loads(content) if content else default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temp = path + ".tmp"
    with open(temp, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    os.replace(temp, path)


def safe_filename(name):
    return re.sub(r"[^a-zA-Z0-9._-]", "_", name)[:150]


def main():
    validate_config()
    offset_data = load_json(OFFSET_FILE, {"last_update_id": 0})
    last_id = int(offset_data.get("last_update_id", 0))
    try:
        updates = tg_request("getUpdates", {
            "offset": last_id + 1, "timeout": 5,
            "allowed_updates": json.dumps([
                "message", "edited_message", "channel_post", "edited_channel_post",
                "business_message", "edited_business_message"
            ])
        }).get("result", [])
    except urllib.error.HTTPError as exc:
        if exc.code == 409:
            raise RuntimeError(
                "Telegram polling conflict (409): another service is using getUpdates "
                "for this bot token. Stop the other poller or use only one polling service."
            ) from exc
        if exc.code == 401:
            raise RuntimeError(
                "Telegram rejected the bot token (401). Replace TELEGRAM_BOT_TOKEN "
                "in GitHub Actions secrets with the current BotFather token."
            ) from exc
        raise
    if not updates:
        print(f"No new Telegram updates. Last acknowledged update_id: {last_id}.")
        return

    print(f"Received {len(updates)} Telegram update(s) after update_id {last_id}.")

    library = load_json(LIBRARY_FILE, {"version": 1, "updatedAt": None, "items": []})
    if isinstance(library, list):
        items = library
        library = {"version": 1, "updatedAt": None, "items": items}
    items = library.setdefault("items", [])
    release = None
    max_update_id = last_id
    for update in updates:
        update_id = int(update["update_id"])
        max_update_id = max(max_update_id, update_id)
        msg = (
            update.get("message")
            or update.get("edited_message")
            or update.get("business_message")
            or update.get("edited_business_message")
            or update.get("channel_post")
            or update.get("edited_channel_post")
        )
        if not msg:
            print(f"Update {update_id}: no supported message payload; acknowledging.")
            continue
        sender_id = str(msg.get("from", {}).get("id", ""))
        media = msg.get("video") or msg.get("document")

        if not media:
            if msg.get("text"):
                print(f"Update {update_id}: replying to text message from {sender_id or 'unknown sender'}.")
                handle_text_message(msg, sender_id)
            elif msg.get("caption"):
                send_message(msg, "I received your message. Attach an MP4 video or PDF document to publish it.")
            else:
                print(f"Update {update_id}: message has no text or supported media.")
            continue

        if sender_id != ADMIN_ID:
            print(f"Update {update_id}: media upload rejected; sender is not the configured admin.")
            send_message(msg, "Thanks for contacting LearnHub. Only the configured administrator can publish videos and PDF books.")
            continue

        mime = (media.get("mime_type") or "").lower()
        file_extension = os.path.splitext(media.get("file_name", ""))[1].lower()
        # Telegram may label an MP4 sent as a Document as application/octet-stream.
        # Trust the explicit MP4/video extension as well as Telegram's MIME metadata.
        is_video = (
            "video" in msg
            or mime.startswith("video/")
            or file_extension in (".mp4", ".m4v", ".webm", ".mov", ".ogv")
        )
        if is_video:
            media_type = "video"
            extension = file_extension or ".mp4"
            upload_mime = mime if mime.startswith("video/") else "video/mp4"
        elif mime == "application/pdf" or file_extension == ".pdf":
            media_type = "ebook"
            extension = ".pdf"
            upload_mime = "application/pdf"
        else:
            file_name = media.get("file_name") or f"learnhub_{update_id}"
            feedback = f"LearnHub cannot publish this file type: {file_name}. Send an MP4 video or PDF document."
            print(f"Update {update_id}: {feedback}")
            send_message(msg, feedback)
            continue

        file_name = media.get("file_name") or f"learnhub_{update_id}{extension}"
        if not os.path.splitext(file_name)[1]:
            file_name += extension
        print(
            f"Update {update_id}: accepted {media_type} candidate "
            f"(filename={file_name!r}, mime={mime or 'missing'})."
        )
        caption = (msg.get("caption") or "").strip()
        parts = [part.strip() for part in caption.split("|", 2)]
        if len(parts) != 3 or not all(parts):
            feedback = (
                "Your file reached LearnHub, but it was not published. "
                "Please resend it with this caption format:\n"
                "Course title | Category | Description"
            )
            print(f"Update {update_id}: invalid/missing caption; upload not published.")
            send_message(msg, feedback)
            continue
        file_info = tg_request("getFile", {"file_id": media["file_id"]})["result"]
        payload = download_bytes(f"{TG_FILE_API}/{file_info['file_path']}", file_info.get("file_size"))
        if release is None:
            release = get_or_create_release()
        upload_name = f"{update_id}_{safe_filename(file_name)}"
        upload_url = release["upload_url"].split("{")[0] + "?name=" + urllib.parse.quote(upload_name)
        asset = gh_request(upload_url, method="POST", data=payload, content_type=upload_mime)
        items = [entry for entry in items if entry.get("id") != f"tg-{update_id}"]
        items.insert(0, {
            "id": f"tg-{update_id}", "title": parts[0], "category": parts[1],
            "description": parts[2], "type": media_type, "url": asset["browser_download_url"],
            "createdAt": datetime.now(timezone.utc).isoformat()
        })
        send_message(msg, f"Published to LearnHub!\nTitle: {parts[0]}\nCategory: {parts[1]}\nIt will appear on the website after the next deployment.")
        print(f"Published update {update_id}: {parts[0]} ({media_type}, {len(payload)} bytes).")

    library["items"] = items
    library["updatedAt"] = datetime.now(timezone.utc).isoformat()
    save_json(LIBRARY_FILE, library)
    save_json(OFFSET_FILE, {"last_update_id": max_update_id})
    print(f"Processed {len(updates)} update(s) through update_id {max_update_id}; library now has {len(items)} item(s).")


if __name__ == "__main__":
    main()
