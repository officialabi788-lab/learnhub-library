import json
import os
import secrets
import uuid
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, jsonify, request
import firebase_admin
from firebase_admin import auth, credentials, firestore

ROOT = Path(__file__).resolve().parents[1]
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "mekumhb@gmail.com").strip().lower()
ALLOWED_ORIGINS = {
    item.strip().rstrip("/")
    for item in os.getenv(
        "ALLOWED_ORIGINS",
        "https://officialabi788-lab.github.io,http://localhost:8000",
    ).split(",")
    if item.strip()
}

def utcnow():
    return datetime.now(timezone.utc)

def init_firebase():
    if firebase_admin._apps:
        return firestore.client()
    raw = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    if not raw:
        raise RuntimeError("FIREBASE_SERVICE_ACCOUNT_JSON is required on the API service.")
    try:
        service_account = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuntimeError("FIREBASE_SERVICE_ACCOUNT_JSON must contain valid JSON.") from exc
    firebase_admin.initialize_app(credentials.Certificate(service_account))
    return firestore.client()

db = init_firebase()
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024

@app.after_request
def cors(response):
    origin = request.headers.get("Origin", "").rstrip("/")
    if origin in ALLOWED_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response

@app.before_request
def preflight():
    if request.method == "OPTIONS":
        return ("", 204)

@app.errorhandler(413)
def too_large(_):
    return jsonify(error="Request is too large."), 413

def api_error(message, status):
    return jsonify(error=message), status

def json_safe(value):
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_safe(item) for item in value]
    return value

def require_user(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return api_error("Sign in to continue.", 401)
        try:
            decoded = auth.verify_id_token(header[7:].strip(), check_revoked=True)
        except Exception:
            return api_error("Your session is invalid or expired. Sign in again.", 401)
        request.user = decoded
        return fn(*args, **kwargs)
    return wrapped

def require_admin(fn):
    @wraps(fn)
    @require_user
    def wrapped(*args, **kwargs):
        email = str(request.user.get("email", "")).lower()
        if email != ADMIN_EMAIL or request.user.get("email_verified") is not True:
            return api_error("Administrator access is required. Verify the administrator email first.", 403)
        return fn(*args, **kwargs)
    return wrapped

def user_id():
    return request.user["uid"]

def progress_ref(uid, item_id):
    return db.collection("users").document(uid).collection("progress").document(item_id)

def get_library_item(item_id):
    path = ROOT / "data" / "library.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        rows = payload if isinstance(payload, list) else payload.get("items", [])
    except (OSError, json.JSONDecodeError):
        rows = []
    return next((item for item in rows if item.get("id") == item_id), None)

def quiz_ref(course_id):
    return db.collection("quizzes").document(course_id)

@app.get("/health")
def health():
    return jsonify(status="ok", service="learnhub-api")

@app.get("/api/progress")
@require_user
def list_progress():
    docs = db.collection("users").document(user_id()).collection("progress").stream()
    return jsonify(items=[json_safe(doc.to_dict() | {"itemId": doc.id}) for doc in docs])

@app.post("/api/progress/start")
@require_user
def start_progress():
    body = request.get_json(silent=True) or {}
    item_id = str(body.get("itemId", "")).strip()
    item = get_library_item(item_id)
    if not item:
        return api_error("Learning resource was not found.", 404)
    session_id = secrets.token_urlsafe(24)
    now = utcnow()
    db.collection("learningSessions").document(session_id).set({
        "uid": user_id(),
        "itemId": item_id,
        "type": item.get("type"),
        "startedAt": now,
        "lastHeartbeat": now,
        "lastPosition": 0.0,
        "duration": 0.0,
        "active": True,
    })
    return jsonify(sessionId=session_id)

@app.post("/api/progress/heartbeat")
@require_user
def progress_heartbeat():
    body = request.get_json(silent=True) or {}
    session_id = str(body.get("sessionId", "")).strip()
    try:
        position = float(body.get("currentTime", 0))
        duration = float(body.get("duration", 0))
    except (TypeError, ValueError):
        return api_error("Invalid playback position.", 400)
    if not session_id or position < 0 or duration <= 0 or position > duration + 2:
        return api_error("Invalid playback data.", 400)
    ref = db.collection("learningSessions").document(session_id)
    snap = ref.get()
    if not snap.exists:
        return api_error("Learning session expired. Restart the resource.", 404)
    session = snap.to_dict()
    if session.get("uid") != user_id() or session.get("type") not in ("video", "ebook"):
        return api_error("This learning session does not belong to you.", 403)
    now = utcnow()
    elapsed = max(0.0, (now - session["lastHeartbeat"]).total_seconds())
    previous = float(session.get("lastPosition", 0))
    # Limit forward jumps to elapsed server time plus a small buffering allowance.
    if position - previous > max(12.0, elapsed * 1.8 + 4.0):
        return api_error("Playback jumped too far ahead. Continue watching normally.", 409)
    highest = max(previous, min(position, duration))
    percent = min(100, int((highest / duration) * 100))
    completed = percent >= 95
    ref.update({
        "lastHeartbeat": now,
        "lastPosition": highest,
        "duration": duration,
        "percent": percent,
        "active": not completed,
    })
    if completed:
        progress_ref(user_id(), session["itemId"]).set({
            "itemId": session["itemId"],
            "percent": 100,
            "contentCompleted": True,
            "completedAt": now,
            "updatedAt": now,
        }, merge=True)
    else:
        progress_ref(user_id(), session["itemId"]).set({
            "itemId": session["itemId"],
            "percent": percent,
            "contentCompleted": False,
            "updatedAt": now,
        }, merge=True)
    return jsonify(percent=percent, contentCompleted=completed)

@app.post("/api/progress/book-complete")
@require_user
def complete_book():
    body = request.get_json(silent=True) or {}
    item_id = str(body.get("itemId", "")).strip()
    session_id = str(body.get("sessionId", "")).strip()
    item = get_library_item(item_id)
    if not item or item.get("type") not in ("book", "ebook"):
        return api_error("E-book was not found.", 404)
    snap = db.collection("learningSessions").document(session_id).get() if session_id else None
    if not snap or not snap.exists:
        return api_error("Start the e-book before marking it finished.", 400)
    session = snap.to_dict()
    if session.get("uid") != user_id() or session.get("itemId") != item_id:
        return api_error("This learning session does not belong to you.", 403)
    now = utcnow()
    progress_ref(user_id(), item_id).set({
        "itemId": item_id,
        "percent": 100,
        "contentCompleted": True,
        "completedAt": now,
        "updatedAt": now,
    }, merge=True)
    db.collection("learningSessions").document(session_id).update({"active": False, "completedAt": now})
    return jsonify(contentCompleted=True)

@app.get("/api/quizzes/<course_id>")
@require_user
def get_quiz(course_id):
    progress = progress_ref(user_id(), course_id).get()
    if not progress.exists or not progress.to_dict().get("contentCompleted"):
        return api_error("Complete the learning material before taking its assessment.", 403)
    snap = quiz_ref(course_id).get()
    if not snap.exists:
        return api_error("The administrator has not published this course assessment yet.", 404)
    quiz = snap.to_dict()
    safe_questions = [
        {"id": q["id"], "question": q["question"], "options": q["options"]}
        for q in quiz.get("questions", [])
    ]
    return jsonify(courseId=course_id, title=quiz.get("title", "Final assessment"), questions=safe_questions)

@app.post("/api/quizzes/<course_id>/submit")
@require_user
def submit_quiz(course_id):
    progress = progress_ref(user_id(), course_id).get()
    if not progress.exists or not progress.to_dict().get("contentCompleted"):
        return api_error("Complete the learning material before taking its assessment.", 403)
    snap = quiz_ref(course_id).get()
    if not snap.exists:
        return api_error("Assessment not found.", 404)
    quiz = snap.to_dict()
    questions = quiz.get("questions", [])
    body = request.get_json(silent=True) or {}
    answers = body.get("answers")
    if not isinstance(answers, list) or len(answers) != len(questions):
        return api_error("Answer every question before submitting.", 400)
    correct = 0
    normalized = []
    for question, answer in zip(questions, answers):
        try:
            answer_index = int(answer)
        except (TypeError, ValueError):
            answer_index = -1
        is_correct = answer_index == int(question["correctIndex"])
        correct += int(is_correct)
        normalized.append({"questionId": question["id"], "selectedIndex": answer_index, "correct": is_correct})
    score = round((correct / len(questions)) * 100) if questions else 0
    passed = score >= 70
    attempt_id = uuid.uuid4().hex
    record = {
        "attemptId": attempt_id,
        "uid": user_id(),
        "courseId": course_id,
        "score": score,
        "correct": correct,
        "total": len(questions),
        "passed": passed,
        "answers": normalized,
        "createdAt": utcnow(),
    }
    db.collection("quizAttempts").document(attempt_id).set(record)
    if passed:
        db.collection("users").document(user_id()).collection("quizPasses").document(course_id).set({
            "courseId": course_id,
            "attemptId": attempt_id,
            "score": score,
            "passedAt": utcnow(),
        }, merge=True)
        progress_ref(user_id(), course_id).set({"passed": True, "score": score, "updatedAt": utcnow()}, merge=True)
    return jsonify(score=score, correct=correct, total=len(questions), passed=passed, attemptId=attempt_id)

@app.post("/api/certificates/issue")
@require_user
def issue_certificate():
    body = request.get_json(silent=True) or {}
    course_id = str(body.get("courseId", "")).strip()
    item = get_library_item(course_id)
    if not item:
        return api_error("Learning resource was not found.", 404)
    progress = progress_ref(user_id(), course_id).get()
    passed = db.collection("users").document(user_id()).collection("quizPasses").document(course_id).get()
    if not progress.exists or not progress.to_dict().get("contentCompleted"):
        return api_error("Complete the learning material first.", 403)
    if not passed.exists or int(passed.to_dict().get("score", 0)) < 70:
        return api_error("Pass the final assessment with at least 70% to earn this certificate.", 403)
    existing_id = progress.to_dict().get("certificateId")
    if existing_id:
        existing = db.collection("certificates").document(existing_id).get()
        if existing.exists:
            existing_record = existing.to_dict()
            return jsonify(certificate={
                **existing_record,
                "completedAt": existing_record["completedAt"].isoformat(),
                "verificationUrl": os.getenv("PUBLIC_SITE_URL", "https://officialabi788-lab.github.io/learnhub-library/") + "?verify=" + existing_id,
            })
    certificate_id = "LH-" + uuid.uuid4().hex[:16].upper()
    profile = db.collection("users").document(user_id()).get()
    profile_data = profile.to_dict() if profile.exists else {}
    name = str(profile_data.get("fullName") or request.user.get("name") or request.user.get("email") or "Learner")
    record = {
        "certificateId": certificate_id,
        "uid": user_id(),
        "studentName": name,
        "title": item.get("title", "Learning resource"),
        "category": item.get("category", "Learning"),
        "score": int(passed.to_dict().get("score", 0)),
        "completedAt": utcnow(),
        "issuer": "LearnHub",
    }
    db.collection("certificates").document(certificate_id).set(record)
    progress_ref(user_id(), course_id).set({"certificateId": certificate_id, "updatedAt": utcnow()}, merge=True)
    return jsonify(certificate={
        **record,
        "completedAt": record["completedAt"].isoformat(),
        "verificationUrl": os.getenv("PUBLIC_SITE_URL", "https://officialabi788-lab.github.io/learnhub-library/") + "?verify=" + certificate_id,
    })

@app.get("/api/certificates/<certificate_id>")
def verify_certificate(certificate_id):
    snap = db.collection("certificates").document(certificate_id).get()
    if not snap.exists:
        return api_error("Certificate ID was not found.", 404)
    record = snap.to_dict()
    return jsonify(valid=True, certificate={
        "certificateId": record.get("certificateId"),
        "studentName": record.get("studentName"),
        "title": record.get("title"),
        "category": record.get("category"),
        "score": record.get("score"),
        "completedAt": record.get("completedAt").isoformat() if record.get("completedAt") else None,
        "issuer": record.get("issuer", "LearnHub"),
    })

@app.get("/api/admin/overview")
@require_admin
def admin_overview():
    users = list(db.collection("users").limit(200).stream())
    attempts = list(db.collection("quizAttempts").limit(500).stream())
    certificates = list(db.collection("certificates").limit(500).stream())
    return jsonify(students=len(users), attempts=len(attempts), certificates=len(certificates))

@app.get("/api/admin/students")
@require_admin
def admin_students():
    users = db.collection("users").limit(100).stream()
    return jsonify(students=[
        {
            "uid": doc.id,
            "fullName": (doc.to_dict() or {}).get("fullName", ""),
            "email": (doc.to_dict() or {}).get("email", ""),
            "createdAt": json_safe((doc.to_dict() or {}).get("createdAt", "")),
        }
        for doc in users
    ])

@app.get("/api/admin/quizzes/<course_id>")
@require_admin
def admin_get_quiz(course_id):
    snap = quiz_ref(course_id).get()
    return jsonify(quiz=json_safe(snap.to_dict()) if snap.exists else None)

@app.post("/api/admin/quizzes")
@require_admin
def admin_save_quiz():
    body = request.get_json(silent=True) or {}
    course_id = str(body.get("courseId", "")).strip()
    title = str(body.get("title", "")).strip()
    questions = body.get("questions")
    item = get_library_item(course_id)
    if not item:
        return api_error("Choose a course from the current library.", 400)
    if not title or not isinstance(questions, list) or len(questions) != 10:
        return api_error("A quiz must have a title and exactly 10 questions.", 400)
    cleaned = []
    for index, question in enumerate(questions, start=1):
        if not isinstance(question, dict):
            return api_error("Question " + str(index) + " is invalid.", 400)
        text = str(question.get("question", "")).strip()
        options = question.get("options")
        try:
            correct_index = int(question.get("correctIndex"))
        except (TypeError, ValueError):
            correct_index = -1
        if not text or not isinstance(options, list) or len(options) != 4 or any(not str(x).strip() for x in options) or correct_index not in range(4):
            return api_error("Question " + str(index) + " needs text, four options and a correctIndex from 0 to 3.", 400)
        cleaned.append({
            "id": "q" + str(index),
            "question": text,
            "options": [str(x).strip() for x in options],
            "correctIndex": correct_index,
        })
    quiz_ref(course_id).set({
        "courseId": course_id,
        "title": title,
        "questions": cleaned,
        "updatedAt": utcnow(),
        "updatedBy": user_id(),
    })
    return jsonify(saved=True, courseId=course_id, questionCount=10)

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "10000")))
