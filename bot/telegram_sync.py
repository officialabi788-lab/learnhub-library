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
    updates = tg_request("getUpdates", {"offset": last_id + 1, "timeout": 5}).get("result", [])
    if not updates:
        print("No new Telegram updates.")
        return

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
        msg = update.get("message") or update.get("channel_post")
        if not msg or str(msg.get("from", {}).get("id", "")) != ADMIN_ID:
            continue
        media = msg.get("video") or msg.get("document")
        if not media:
            continue
        file_name = media.get("file_name") or f"learnhub_{update_id}"
        mime = media.get("mime_type", "")
        ext = os.path.splitext(file_name)[1].lower()
        if "video" in msg:
            media_type = "video"
        elif mime.startswith("video/") or ext in {".mp4", ".mov", ".webm"}:
            media_type = "video"
        elif mime == "application/pdf" or ext == ".pdf":
            media_type = "ebook"
        else:
            print(f"Skipping unsupported upload: {file_name}")
            continue
        caption = (msg.get("caption") or "").strip()
        parts = [part.strip() for part in caption.split("|")]
        if len(parts) < 3 or not all(parts[:3]):
            print(f"Skipping update {update_id}: caption must be Title | Category | Description")
            continue
        file_info = tg_request("getFile", {"file_id": media["file_id"]})["result"]
        payload = download_bytes(f"{TG_FILE_API}/{file_info['file_path']}", file_info.get("file_size"))
        if release is None:
            release = get_or_create_release()
        upload_name = f"{update_id}_{safe_filename(file_name)}"
        upload_url = release["upload_url"].split("{")[0] + "?name=" + urllib.parse.quote(upload_name)
        asset = gh_request(upload_url, method="POST", data=payload, content_type="application/octet-stream")
        items = [entry for entry in items if entry.get("id") != f"tg-{update_id}"]
        items.insert(0, {
            "id": f"tg-{update_id}", "title": parts[0], "category": parts[1],
            "description": parts[2], "type": media_type, "url": asset["browser_download_url"],
            "createdAt": datetime.now(timezone.utc).isoformat()
        })
        chat_id = msg.get("chat", {}).get("id")
        if chat_id:
            tg_request("sendMessage", {"chat_id": chat_id, "text": f"Published to LearnHub!\nTitle: {parts[0]}\nCategory: {parts[1]}"})

    library["items"] = items
    library["updatedAt"] = datetime.now(timezone.utc).isoformat()
    save_json(LIBRARY_FILE, library)
    save_json(OFFSET_FILE, {"last_update_id": max_update_id})
    print(f"Processed Telegram updates through update_id {max_update_id}.")


if __name__ == "__main__":
    main()
