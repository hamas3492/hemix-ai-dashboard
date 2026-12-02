"""
HEMIX AI — Flask service
========================
The brain behind the WhatsApp bot. Loads the model produced by train.py,
classifies intent, stores history in SQLite and returns a reply.

Run
    python train.py                       # once, to create artifacts/model.joblib
    python app.py                         # http://127.0.0.1:5000

Endpoints
    GET  /health
    POST /predict          {"user_id": "...", "message": "..."}
    GET  /history/<user_id>
    GET  /webhook          (Meta verification)
    POST /webhook          (WhatsApp Cloud API messages)
"""
from __future__ import annotations

import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
from flask import Flask, jsonify, request
from flask_cors import CORS

BASE = Path(__file__).resolve().parent
MODEL_PATH = Path(os.getenv("MODEL_PATH", BASE / "artifacts" / "model.joblib"))
DB_PATH = Path(os.getenv("DB_PATH", BASE / "hemix.db"))
CONF_FLOOR = float(os.getenv("CONFIDENCE_FLOOR", "0.55"))
VERIFY_TOKEN = os.getenv("WHATSAPP_VERIFY_TOKEN", "change-me")
PORT = int(os.getenv("PORT", "5000"))

app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": os.getenv("CORS_ORIGINS", "*")}})

if not MODEL_PATH.exists():
    raise SystemExit(f"model not found at {MODEL_PATH} — run: python train.py")
MODEL = joblib.load(MODEL_PATH)
MODEL_NAME = MODEL.named_steps["clf"].__class__.__name__
CLASSES = list(MODEL.named_steps["clf"].classes_)

# snake_case label -> display name used by the dashboard
DISPLAY = {c: c.replace("_", " ").title() for c in CLASSES}
DISPLAY["human_support"] = "Human Support"
DISPLAY["order_status"] = "Order Status"
DISPLAY["product_price"] = "Product Price"
DISPLAY["product_availability"] = "Product Availability"
DISPLAY["business_hours"] = "Business Hours"

# Template replies. These are fixed per intent — the *classification* is the ML part,
# the wording is not generated, so nothing here is presented as model output.
REPLIES = {
    "greeting": "Assalam o alaikum! HEMIX AI mein khush aamdeed. Kaise madad kar sakta hoon?",
    "goodbye": "Allah hafiz! Kisi bhi waqt message kar dein.",
    "order_status": "Aap ka order process mein hai. Tracking details 24 ghante mein share kar di jayengi.",
    "product_price": "Qeemat ka andaza dene ke liye product ka naam bata dein, main rate bhej deta hoon.",
    "product_availability": "Stock check kar raha hoon. Product ka naam ya code bhej dein.",
    "business_hours": "Hum Monday se Saturday, subah 10 se shaam 7 baje tak available hain.",
    "complaint": "Maazrat! Aap ki shikayat note kar li gayi hai. Team 24 ghante mein rabta karegi.",
    "human_support": "Aap ki baat hamari team tak pahunch rahi hai. Thori der mein koi reply karega.",
    "thanks": "Shukriya! Kuch aur chahiye ho to bata dein.",
}

URDU = re.compile(r"[\u0600-\u06FF]")
ROMAN_MARKERS = re.compile(
    r"\b(mera|meri|kahan|kya|hai|hain|kaise|kitna|kitne|batao|bhej|karo|kar|nahi|nahin|"
    r"chahiye|kab|ka|ki|ke|aap|ap|bhai|acha|theek|shukriya|salam|alaikum|hoga|hogi)\b", re.I)


def detect_language(text: str) -> str:
    if URDU.search(text):
        return "Urdu"
    if ROMAN_MARKERS.search(text):
        return "Roman Urdu"
    return "English"


def confidence_of(text: str) -> tuple[str, float, float]:
    """Returns (label, relative_confidence, raw_top_probability).

    Nine classes spread probability thin, so the raw top probability of a *correct*
    prediction is often only 0.2-0.4. The bot therefore uses relative confidence:
    how clearly the winning intent beats the runner-up.

        relative = p1 / (p1 + p2)

    This is a margin, not a probability. Both numbers are returned so the dashboard
    and the report can show the raw probability alongside it.
    """
    clf = MODEL.named_steps["clf"]
    vec = MODEL.named_steps["tfidf"]
    label = MODEL.predict([text])[0]
    X = vec.transform([text])

    if hasattr(clf, "predict_proba"):
        probs = np.sort(clf.predict_proba(X)[0])[::-1]
    else:
        scores = np.atleast_2d(clf.decision_function(X))[0]
        e = np.exp(scores - np.max(scores))
        probs = np.sort(e / e.sum())[::-1]

    p1 = float(probs[0])
    p2 = float(probs[1]) if len(probs) > 1 else 0.0
    relative = p1 / (p1 + p2) if (p1 + p2) > 0 else p1
    return label, round(relative, 4), round(p1, 4)


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with db() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            role TEXT NOT NULL,
            message TEXT NOT NULL,
            intent TEXT,
            language TEXT,
            confidence REAL,
            action TEXT,
            created_at TEXT NOT NULL
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_user ON messages(user_id, id)")


def save(user_id, role, message, intent=None, language=None, confidence=None, action=None):
    with db() as conn:
        conn.execute(
            "INSERT INTO messages (user_id, role, message, intent, language, confidence, action, created_at)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (user_id, role, message, intent, language, confidence, action,
             datetime.now(timezone.utc).isoformat()))


@app.get("/health")
def health():
    return jsonify({
        "status": "ok",
        "service": "HEMIX AI",
        "model": MODEL_NAME,
        "intents": [DISPLAY[c] for c in CLASSES],
        "confidence_floor": CONF_FLOOR,
        "time": datetime.now(timezone.utc).isoformat(),
    })


@app.post("/predict")
def predict():
    data = request.get_json(silent=True) or {}
    user_id = str(data.get("user_id") or "").strip()
    message = str(data.get("message") or "").strip()
    if not user_id or not message:
        return jsonify({"error": "user_id and message are required"}), 400

    label, conf, raw = confidence_of(message)
    intent = DISPLAY[label]
    language = detect_language(message)
    action = "human_support" if conf < CONF_FLOOR or label == "human_support" else "auto_reply"
    response = REPLIES.get(label, "Aap ka message mil gaya hai.")

    save(user_id, "user", message, intent, language, conf, None)
    save(user_id, "bot", response, intent, language, conf, action)

    return jsonify({
        "service": "HEMIX AI",
        "user_id": user_id,
        "message": message,
        "intent": intent,
        "language": language,
        "confidence": conf,
        "probability": raw,
        "action": action,
        "response": response,
    })


@app.get("/history/<user_id>")
def history(user_id):
    with db() as conn:
        rows = conn.execute(
            "SELECT role, message, intent, language, confidence, action, created_at AS timestamp"
            " FROM messages WHERE user_id = ? ORDER BY id", (user_id,)).fetchall()
    return jsonify([dict(r) for r in rows])


# ---------------- WhatsApp Cloud API webhook (optional, official route) ----------------
@app.get("/webhook")
def verify():
    if request.args.get("hub.mode") == "subscribe" and request.args.get("hub.verify_token") == VERIFY_TOKEN:
        return request.args.get("hub.challenge", ""), 200
    return "verification failed", 403


@app.post("/webhook")
def incoming():
    payload = request.get_json(silent=True) or {}
    try:
        entry = payload["entry"][0]["changes"][0]["value"]
        msg = entry["messages"][0]
        user_id = msg["from"]
        text = msg.get("text", {}).get("body", "")
    except (KeyError, IndexError, TypeError):
        return jsonify({"status": "ignored"}), 200
    if not text:
        return jsonify({"status": "ignored"}), 200

    label, conf, raw = confidence_of(text)
    intent = DISPLAY[label]
    action = "human_support" if conf < CONF_FLOOR or label == "human_support" else "auto_reply"
    response = REPLIES.get(label, "Aap ka message mil gaya hai.")
    save(user_id, "user", text, intent, detect_language(text), conf, None)
    save(user_id, "bot", response, intent, detect_language(text), conf, action)
    # Sending back requires the Cloud API token — kept in env, never in this repo.
    return jsonify({"status": "ok", "intent": intent, "confidence": round(conf, 4), "action": action}), 200


if __name__ == "__main__":
    init_db()
    print(f"HEMIX AI · {MODEL_NAME} · {len(CLASSES)} intents · http://127.0.0.1:{PORT}")
    app.run(host="0.0.0.0", port=PORT, debug=False)
