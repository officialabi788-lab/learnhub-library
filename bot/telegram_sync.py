import base64
import json
import os
import re
import time
from datetime import datetime, timezone
import urllib.request
import urllib.parse
import urllib.error

BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()
ADMIN_ID = int(os.getenv("ADMIN_TELEGRAM_ID", "0") or "0")
GITHUB_TOKEN = (os.getenv("GH_TOKEN") or os.getenv("GITHUB_TOKEN", "")).strip()
REPO = os.getenv("GITHUB_REPOSITORY", "").strip()
BRANCH = os.getenv("GITHUB_BRANCH", "feature/learnhub-production-upgrade").strip()

TG_HOST = "api." + "telegram.org"
GH_API_HOST = "api." + "github.com"

TG_API = f"https://{TG_HOST}/bot{BOT_TOKEN}"
TG_FILE_API = f"https://{TG_HOST}/file/bot{BOT_TOKEN}"
GH_API = f"https://{GH_API_HOST}/repos/{REPO}"

OFFSET_FILE = "data/telegram_offset.json"
LIBRARY_FILE = "data/library.json"
RELEASE_TAG = "media-library"


def tg_request(method, params=None):
    url = f"{TG_API}/{method}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "LearnHub-Telegram-Sync/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_bytes_with_retry(url, retries=3):
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "LearnHub-Telegram-Sync/1.0"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                return resp.read()
        except Exception as e:
            print(f"Download attempt {attempt}/{retries} failed: {e}")
            if attempt == retries:
                raise
            time.sleep(2 * attempt)


def gh_request(url, method="GET", data=None, content_type="application/json"):
    headers = {
        "Authorization": f"Bearer {GITHUB_TOKEN}",
        "Accept": "application/vnd.github+json",
        "User-Agent": "LearnHub-Telegram-Sync",
    }
    if data is not None and isinstance(data, (dict, list)):
        data = json.dumps(data).encode("utf-8")
    if data is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def get_or_create_release():
    try:
        return gh_request(f"{GH_API}/releases/tags/{RELEASE_TAG}")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return gh_request(
                f"{GH_API}/releases",
                method="POST",
                data={
                    "tag_name": RELEASE_TAG,
                    "name": "LearnHub Media Library",
                    "body": "Automated storage for LearnHub videos and e-books.",
                    "draft": False,
                    "prerelease": False,
                },
            )
        raise


def load_json(path, default):
    if not os.path.exists(path):
        return default
    with open(path, "r", encoding="utf-8") as f:
        content = f.read().strip()
        return json.loads(content) if content else default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")


def sanitize_filename(name):
    return re.sub(r"[^a-zA-Z0-9._-]", "_", name)


def load_remote_library():
    url = f"{GH_API}/contents/data/library.json?ref={urllib.parse.quote(BRANCH)}"
    response = gh_request(url)
    raw = base64.b64decode(response["content"]).decode("utf-8")
    payload = json.loads(raw)
    return payload, response["sha"]


def publish_library(payload, sha):
    encoded = base64.b64encode(
        (json.dumps(payload, indent=2, ensure_ascii=False) + "\\n").encode("utf-8")
    ).decode("ascii")
    gh_request(
        f"{GH_API}/contents/data/library.json",
        method="PUT",
        data={
            "message": "Update LearnHub library from Telegram upload",
            "content": encoded,
            "sha": sha,
            "branch": BRANCH,
        },
    )


def main():
    missing = [name for name, value in {
        "BOT_TOKEN": BOT_TOKEN,
        "ADMIN_TELEGRAM_ID": str(ADMIN_ID) if ADMIN_ID > 0 else "",
        "GH_TOKEN": GITHUB_TOKEN,
        "GITHUB_REPOSITORY": REPO,
    }.items() if not value]
    if missing:
        raise RuntimeError("Missing required environment variables: " + ", ".join(missing))
    offset_data = load_json(OFFSET_FILE, {"last_update_id": 0})
    last_id = offset_data.get("last_update_id", 0)

    updates = tg_request("getUpdates", {"offset": last_id + 1, "timeout": 5}).get("result", [])
    if not updates:
        print("No new Telegram updates.")
        return

    library, library_sha = load_remote_library()
    if isinstance(library, dict) and "items" in library:
        items_list = library["items"]
    else:
        items_list = library

    release = None
    max_update_id = last_id

    for upd in updates:
        uid = upd["update_id"]
        if uid > max_update_id:
            max_update_id = uid

        msg = upd.get("message") or upd.get("channel_post")
        if not msg:
            continue

        sender = msg.get("from", {})
        chat_id = msg.get("chat", {}).get("id")
        if sender.get("id") != ADMIN_ID:
            continue

        media_type = None
        file_id = None
        orig_name = None

        if "video" in msg:
            media_type = "video"
            file_id = msg["video"]["file_id"]
            orig_name = msg["video"].get("file_name") or f"video_{uid}.mp4"
        elif "document" in msg:
            doc = msg["document"]
            mime = doc.get("mime_type", "")
            fname = doc.get("file_name", f"file_{uid}")
            if mime.startswith("video/") or fname.lower().endswith(".mp4"):
                media_type = "video"
            else:
                media_type = "book"
            file_id = doc["file_id"]
            orig_name = fname

        if not file_id:
            continue

        caption = (msg.get("caption") or "").strip()
        parts = [p.strip() for p in caption.split("|")]
        title = parts[0] if len(parts) > 0 and parts[0] else os.path.splitext(orig_name)[0]
        category = parts[1] if len(parts) > 1 and parts[1] else "General"
        description = parts[2] if len(parts) > 2 and parts[2] else f"Uploaded via Telegram on {datetime.now(timezone.utc).strftime('%Y-%m-%d')}"

        file_info = tg_request("getFile", {"file_id": file_id})["result"]
        if int(file_info.get("file_size", 0)) > 20 * 1024 * 1024:
            if chat_id:
                tg_request("sendMessage", {"chat_id": chat_id, "text": "This file exceeds Telegram Bot API's 20 MB download limit. Please upload a smaller file."})
            continue
        file_path = file_info["file_path"]
        download_url = f"{TG_FILE_API}/{file_path}"

        file_bytes = download_bytes_with_retry(download_url)

        if release is None:
            release = get_or_create_release()

        upload_base = release["upload_url"].split("{")[0]
        safe_name = f"{uid}_{sanitize_filename(orig_name)}"
        asset = gh_request(
            f"{upload_base}?name={urllib.parse.quote(safe_name)}",
            method="POST",
            data=file_bytes,
            content_type="application/octet-stream",
        )

        entry = {
            "id": f"tg-{uid}",
            "title": title,
            "category": category,
            "description": description,
            "type": media_type,
            "url": asset["browser_download_url"],
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
        items_list.insert(0, entry)

        if chat_id:
            tg_request(
                "sendMessage",
                {
                    "chat_id": chat_id,
                    "text": f"✅ Published to LearnHub!\nTitle: {title}\nCategory: {category}\nType: {media_type}",
                },
            )

    save_json(OFFSET_FILE, {"last_update_id": max_update_id})
    if max_update_id > last_id:
        publish_library(library, library_sha)
    print(f"Processed up to update_id {max_update_id} on branch {BRANCH}.")


if __name__ == "__main__":
    main()
