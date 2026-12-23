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

from dotenv import load_dotenv
from flask import Flask, Response, abort, jsonify, redirect, request, send_from_directory
from pymongo.errors import PyMongoError

try:
    from db import get_settings_collection, get_users_collection, ping_db
    from rates_service import get_live_metal_rates
    from routes.admin import admin_bp
    from routes.auth import auth_bp
    from routes.collections import collections_bp
    from routes.customer_stories import customer_stories_bp
    from routes.homepage_content import homepage_content_bp
    from routes.orders import orders_bp
    from routes.products import products_bp
except ImportError:
    from server.db import get_settings_collection, get_users_collection, ping_db
    from server.rates_service import get_live_metal_rates
    from server.routes.admin import admin_bp
    from server.routes.auth import auth_bp
    from server.routes.collections import collections_bp
    from server.routes.customer_stories import customer_stories_bp
    from server.routes.homepage_content import homepage_content_bp
    from server.routes.orders import orders_bp
    from server.routes.products import products_bp

SERVER_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = SERVER_DIR.parent

# Load environment variables from server/.env and/or ../.env.local if present
load_dotenv(SERVER_DIR / ".env")
load_dotenv(FRONTEND_DIR / ".env.local")

PORT = int(os.environ.get("PORT", "5000"))

UPLOAD_DIR = SERVER_DIR / "uploads" / "jewellery"
UPLOAD_FILENAME_RE = re.compile(r"^[a-f0-9]{32}\.(webp|png|jpg|jpeg)$")
VIDEO_UPLOAD_DIR = SERVER_DIR / "uploads" / "videos"
VIDEO_UPLOAD_FILENAME_RE = re.compile(r"^[a-f0-9]{32}\.(mp4|webm)$")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TROY_OUNCE_GRAMS = 31.1034768
BLOCKED_PREFIXES = ("server/", "api/", ".git/", ".env", "dev-server.mjs")

secret_key = (os.environ.get("FLASK_SECRET_KEY") or "").strip()
if not secret_key:
    raise RuntimeError(
        "FLASK_SECRET_KEY environment variable is not set. "
        "Configure it in server/.env before starting the server."
    )

app = Flask(__name__, static_folder=None)
app.secret_key = secret_key
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("FLASK_COOKIE_SECURE", "").lower() == "true",
)
app.register_blueprint(auth_bp)
app.register_blueprint(admin_bp)
app.register_blueprint(collections_bp)
app.register_blueprint(customer_stories_bp)
app.register_blueprint(homepage_content_bp)
app.register_blueprint(orders_bp)
app.register_blueprint(products_bp)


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
    """Report Flask and MongoDB connectivity status without exposing secrets."""
    try:
        database_name = ping_db()
        return jsonify({"ok": True, "db": "connected", "database": database_name}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({
            "ok": False,
            "db": "disconnected",
            "error": "Database connection unavailable.",
        }), 503


@app.route("/api/settings/public", methods=["GET"])
def public_settings() -> tuple[Response, int]:
    """Expose only safe public storefront flags without leaking private settings."""
    try:
        doc = get_settings_collection().find_one(
            {"settingsKey": "main"},
            {
                "_id": 0,
                "storefront.showLiveRates": 1,
                "storefront.announcementEnabled": 1,
                "storefront.announcementText": 1,
                "storefront.announcementLinkLabel": 1,
                "storefront.announcementLinkUrl": 1,
                "orders.maxQtyPerItem": 1,
                "orders.codEnabled": 1,
            },
        )
        show_live_rates = True
        announcement_enabled = False
        announcement_text = ""
        announcement_link_label = "EXPLORE"
        announcement_link_url = "/collections.html"
        max_qty_per_item = 10
        cod_enabled = True
        if isinstance(doc, dict):
            sf = doc.get("storefront")
            if isinstance(sf, dict):
                if isinstance(sf.get("showLiveRates"), bool):
                    show_live_rates = sf["showLiveRates"]
                if isinstance(sf.get("announcementEnabled"), bool):
                    announcement_enabled = sf["announcementEnabled"]
                if isinstance(sf.get("announcementText"), str):
                    announcement_text = sf["announcementText"].strip()
                if isinstance(sf.get("announcementLinkLabel"), str):
                    announcement_link_label = sf["announcementLinkLabel"].strip()
                if isinstance(sf.get("announcementLinkUrl"), str):
                    announcement_link_url = sf["announcementLinkUrl"].strip()
            od = doc.get("orders")
            if isinstance(od, dict):
                raw_max = od.get("maxQtyPerItem")
                if isinstance(raw_max, int) and not isinstance(raw_max, bool) and 1 <= raw_max <= 20:
                    max_qty_per_item = raw_max
                if isinstance(od.get("codEnabled"), bool):
                    cod_enabled = od["codEnabled"]
        razorpay_enabled = bool(
            (os.environ.get("RAZORPAY_KEY_ID") or "").strip()
            and (os.environ.get("RAZORPAY_KEY_SECRET") or "").strip()
        )
        return jsonify({
            "storefront": {
                "showLiveRates": show_live_rates,
                "announcementEnabled": announcement_enabled,
                "announcementText": announcement_text,
                "announcementLinkLabel": announcement_link_label,
                "announcementLinkUrl": announcement_link_url,
            },
            "orders": {
                "maxQtyPerItem": max_qty_per_item,
                "codEnabled": cod_enabled,
                "razorpayEnabled": razorpay_enabled,
            },
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@app.route("/api/rates", methods=["GET"])
def rates() -> tuple[Response, int]:
    """Mirror /api/rates using the shared cached live bullion rate service."""
    payload = get_live_metal_rates()
    if payload is not None:
        return jsonify(payload), 200
    if not (os.environ.get("GOLDAPI_KEY") or "").strip():
        return jsonify({"error": "GOLDAPI_KEY environment variable is not set"}), 503
    return jsonify({"error": "Unable to fetch live bullion rates"}), 502


@app.route("/uploads/jewellery/<filename>", methods=["GET"])
def serve_uploaded_jewellery_image(filename: str) -> Response:
    """Serve validated uploaded jewellery images without exposing server/ files."""
    if not UPLOAD_FILENAME_RE.fullmatch(filename):
        abort(404)
    target = (UPLOAD_DIR / filename).resolve()
    if not str(target).startswith(str(UPLOAD_DIR.resolve())) or not target.is_file():
        abort(404)
    return send_from_directory(UPLOAD_DIR, filename)


@app.route("/uploads/videos/<filename>", methods=["GET"])
def serve_uploaded_video(filename: str) -> Response:
    """Serve validated uploaded hero videos without exposing server/ files."""
    if not VIDEO_UPLOAD_FILENAME_RE.fullmatch(filename):
        abort(404)
    target = (VIDEO_UPLOAD_DIR / filename).resolve()
    if not str(target).startswith(str(VIDEO_UPLOAD_DIR.resolve())) or not target.is_file():
        abort(404)
    return send_from_directory(VIDEO_UPLOAD_DIR, filename)


@app.route("/admin", methods=["GET"])
def admin_redirect() -> Response:
    """Redirect /admin to the admin dashboard page."""
    return redirect("/admin/dashboard.html")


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
