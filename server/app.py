"""Flask + MongoDB authentication and static frontend server for Alankar Jewellery."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bson import ObjectId
from dotenv import load_dotenv
from flask import Flask, Response, abort, jsonify, request, send_from_directory, session
from pymongo import MongoClient
from pymongo.collection import Collection
from pymongo.errors import DuplicateKeyError, PyMongoError
from werkzeug.security import check_password_hash, generate_password_hash

SERVER_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = SERVER_DIR.parent

# Load environment variables from server/.env and/or ../.env.local if present
load_dotenv(SERVER_DIR / ".env")
load_dotenv(FRONTEND_DIR / ".env.local")

MONGO_URI = os.environ.get("MONGO_URI", "mongodb://localhost:27017/")
MONGO_DB = os.environ.get("MONGO_DB", "alankar_jewellery")
PORT = int(os.environ.get("PORT", "5000"))

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TROY_OUNCE_GRAMS = 31.1034768
BLOCKED_PREFIXES = ("server/", "api/", ".git/", ".env", "dev-server.mjs")

app = Flask(__name__, static_folder=None)
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "alankar-dev-secret-change-in-production")
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("FLASK_COOKIE_SECURE", "").lower() == "true",
)

_mongo_client: MongoClient[dict[str, Any]] | None = None
_index_ready = False


def get_users_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `users` collection and ensure unique email indexing."""
    global _mongo_client, _index_ready
    if _mongo_client is None:
        _mongo_client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
    db = _mongo_client[MONGO_DB]
    users = db["users"]
    if not _index_ready:
        users.create_index("email", unique=True)
        _index_ready = True
    return users


def serialize_user(doc: dict[str, Any]) -> dict[str, str]:
    """Convert a MongoDB user document into a safe public dictionary."""
    return {
        "id": str(doc["_id"]),
        "name": doc.get("name", ""),
        "email": doc.get("email", ""),
    }


def is_allowed_origin(origin: str) -> bool:
    """Allow local dev frontend origins for credentialed requests."""
    return origin.startswith(("http://localhost:", "http://127.0.0.1:"))


@app.after_request
def add_cors_headers(response: Response) -> Response:
    origin = request.headers.get("Origin", "")
    if origin and is_allowed_origin(origin):
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Vary"] = "Origin"
    return response


@app.route("/api/health", methods=["GET"])
def health() -> tuple[Response, int]:
    """Report Flask and MongoDB connectivity status."""
    try:
        users = get_users_collection()
        users.database.command("ping")
        return jsonify({"ok": True, "db": "connected", "database": MONGO_DB}), 200
    except PyMongoError as exc:
        return jsonify({"ok": False, "db": "disconnected", "error": str(exc)}), 503


@app.route("/api/auth/register", methods=["POST", "OPTIONS"])
def register() -> tuple[Response, int] | Response:
    if request.method == "OPTIONS":
        return Response(status=204)

    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if len(name) < 2:
        return jsonify({"error": "Please enter your full name (at least 2 characters)."}), 400
    if not EMAIL_RE.match(email):
        return jsonify({"error": "Please enter a valid email address."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long."}), 400

    try:
        users = get_users_collection()
        doc = {
            "name": name,
            "email": email,
            "password_hash": generate_password_hash(password),
            "created_at": datetime.now(timezone.utc),
        }
        result = users.insert_one(doc)
        doc["_id"] = result.inserted_id
    except DuplicateKeyError:
        return jsonify({"error": "An account with this email already exists."}), 409
    except PyMongoError:
        return jsonify({
            "error": "Database unavailable. Please ensure MongoDB is running and MONGO_URI is configured."
        }), 503

    user = serialize_user(doc)
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    session["user_email"] = user["email"]
    return jsonify({"message": "Account created successfully.", "user": user}), 201


@app.route("/api/auth/login", methods=["POST", "OPTIONS"])
def login() -> tuple[Response, int] | Response:
    if request.method == "OPTIONS":
        return Response(status=204)

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if not EMAIL_RE.match(email) or not password:
        return jsonify({"error": "Please enter both a valid email and your password."}), 400

    try:
        users = get_users_collection()
        doc = users.find_one({"email": email})
    except PyMongoError:
        return jsonify({
            "error": "Database unavailable. Please ensure MongoDB is running and MONGO_URI is configured."
        }), 503

    if not doc or not check_password_hash(doc.get("password_hash", ""), password):
        return jsonify({"error": "Invalid email or password."}), 401

    user = serialize_user(doc)
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    session["user_email"] = user["email"]
    return jsonify({"message": "Signed in successfully.", "user": user}), 200


@app.route("/api/auth/logout", methods=["POST", "OPTIONS"])
def logout() -> tuple[Response, int] | Response:
    if request.method == "OPTIONS":
        return Response(status=204)

    session.clear()
    return jsonify({"ok": True, "message": "Signed out successfully."}), 200


@app.route("/api/auth/me", methods=["GET"])
def me() -> tuple[Response, int]:
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"authenticated": False, "user": None}), 200

    try:
        users = get_users_collection()
        doc = users.find_one({"_id": ObjectId(user_id)})
        if not doc:
            session.clear()
            return jsonify({"authenticated": False, "user": None}), 200
        return jsonify({"authenticated": True, "user": serialize_user(doc)}), 200
    except PyMongoError:
        # Fall back to the signed session payload if MongoDB is temporarily unreachable
        return jsonify({
            "authenticated": True,
            "user": {
                "id": user_id,
                "name": session.get("user_name", ""),
                "email": session.get("user_email", ""),
            },
        }), 200


@app.route("/api/rates", methods=["GET"])
def rates() -> tuple[Response, int]:
    """Mirror /api/rates so the full app works when served directly from Flask."""
    api_key = os.environ.get("GOLDAPI_KEY")
    if not api_key:
        return jsonify({"error": "GOLDAPI_KEY environment variable is not set"}), 503

    def fetch_metal(symbol: str) -> dict[str, Any]:
        req = urllib.request.Request(
            f"https://www.goldapi.io/api/{symbol}/INR",
            headers={"x-access-token": api_key, "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            return json.loads(resp.read().decode("utf-8"))

    try:
        xau = fetch_metal("XAU")
        xag = fetch_metal("XAG")
        gold24 = round(xau.get("price_gram_24k") or (xau["price"] / TROY_OUNCE_GRAMS))
        gold22 = round(xau.get("price_gram_22k") or (gold24 * 0.916))
        gold18 = round(xau.get("price_gram_18k") or (gold24 * 0.75))
        gold9 = round(gold24 * 0.375)
        silver = round(xag.get("price_gram_24k") or (xag["price"] / TROY_OUNCE_GRAMS))
        return jsonify({
            "source": "goldapi.io",
            "updatedAt": datetime.now(timezone.utc).isoformat(),
            "rates": {
                "gold24": gold24,
                "gold22": gold22,
                "gold18": gold18,
                "gold9": gold9,
                "silver": silver,
            },
        }), 200
    except (urllib.error.URLError, KeyError, ValueError):
        return jsonify({"error": "Unable to fetch live bullion rates"}), 502


@app.route("/", defaults={"path": "index.html"})
@app.route("/<path:path>")
def serve_frontend(path: str) -> Response:
    """Serve frontend static assets while blocking backend/secret/hidden files."""
    normalized = path.lstrip("/")
    parts = Path(normalized).parts
    if any(part.startswith(".") for part in parts):
        abort(404)
    if any(normalized == p.rstrip("/") or normalized.startswith(p) for p in BLOCKED_PREFIXES):
        abort(404)

    target = (FRONTEND_DIR / normalized).resolve()
    if not str(target).startswith(str(FRONTEND_DIR)) or not target.is_file():
        abort(404)
    return send_from_directory(FRONTEND_DIR, normalized)


if __name__ == "__main__":
    print(f"Alankar Flask + MongoDB server running at http://localhost:{PORT}")
    app.run(host="0.0.0.0", port=PORT, debug=os.environ.get("FLASK_DEBUG", "").lower() == "true")
