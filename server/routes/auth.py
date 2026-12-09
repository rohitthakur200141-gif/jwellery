"""Authentication Blueprint (Registration & Login) for Alankar Jewellery."""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from flask import Blueprint, Response, jsonify, request, session
from pymongo.errors import DuplicateKeyError, PyMongoError
from werkzeug.security import check_password_hash, generate_password_hash

try:
    from db import get_settings_collection, get_users_collection
except ImportError:
    from server.db import get_settings_collection, get_users_collection

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_RE = re.compile(r"^[0-9+\-\s]{10,15}$")
PINCODE_RE = re.compile(r"^[0-9]{4,10}$")
PROFILE_ALLOWED_FIELDS = {"name", "phone", "savedAddress"}
ADDRESS_ALLOWED_FIELDS = {"street", "city", "state", "pincode"}
SAVED_ADDR_ALLOWED_FIELDS = {"label", "street", "city", "state", "pincode", "isDefault"}

auth_bp = Blueprint("auth", __name__)


def _serialize_user(doc: dict[str, Any]) -> dict[str, str]:
    """Convert a MongoDB user document into a safe public dictionary."""
    return {
        "id": str(doc["_id"]),
        "name": doc.get("name", ""),
        "email": doc.get("email", ""),
    }


@auth_bp.route("/api/auth/register", methods=["POST", "OPTIONS"])
def register() -> tuple[Response, int] | Response:
    """Register a new user in MongoDB and initialize their Flask session."""
    if request.method == "OPTIONS":
        return Response(status=204)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    raw_name = data.get("name")
    raw_email = data.get("email")
    raw_password = data.get("password")

    if not isinstance(raw_name, str) or len(raw_name.strip()) < 2:
        return jsonify({"error": "Please enter your full name (at least 2 characters)."}), 400
    name = raw_name.strip()

    if not isinstance(raw_email, str) or not EMAIL_RE.match(raw_email.strip().lower()):
        return jsonify({"error": "Please enter a valid email address."}), 400
    email = raw_email.strip().lower()

    if not isinstance(raw_password, str) or len(raw_password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long."}), 400
    password = raw_password

    try:
        users = get_users_collection()
        doc = {
            "name": name,
            "email": email,
            "password_hash": generate_password_hash(password),
            "role": "user",
            "created_at": datetime.now(timezone.utc),
        }
        result = users.insert_one(doc)
        doc["_id"] = result.inserted_id
    except DuplicateKeyError:
        return jsonify({"error": "An account with this email already exists."}), 409
    except (PyMongoError, RuntimeError):
        return jsonify({
            "error": "Database unavailable. Please ensure MongoDB is running and MONGO_URI is configured."
        }), 503

    user = _serialize_user(doc)
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    session["user_email"] = user["email"]
    return jsonify({"message": "Account created successfully.", "user": user}), 201


@auth_bp.route("/api/auth/login", methods=["POST", "OPTIONS"])
def login() -> tuple[Response, int] | Response:
    """Authenticate an existing user against MongoDB and initialize Flask session."""
    if request.method == "OPTIONS":
        return Response(status=204)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    raw_email = data.get("email")
    raw_password = data.get("password")

    if not isinstance(raw_email, str) or not isinstance(raw_password, str):
        return jsonify({"error": "Please enter both a valid email and your password."}), 400

    email = raw_email.strip().lower()
    password = raw_password

    if not EMAIL_RE.match(email) or not password:
        return jsonify({"error": "Please enter both a valid email and your password."}), 400

    try:
        users = get_users_collection()
        doc = users.find_one({"email": email})
    except (PyMongoError, RuntimeError):
        return jsonify({
            "error": "Database unavailable. Please ensure MongoDB is running and MONGO_URI is configured."
        }), 503

    if not doc or not check_password_hash(doc.get("password_hash", ""), password):
        return jsonify({"error": "Invalid email or password."}), 401

    user = _serialize_user(doc)
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    session["user_email"] = user["email"]
    return jsonify({"message": "Signed in successfully.", "user": user}), 200


@auth_bp.route("/api/auth/me", methods=["GET"])
def me() -> tuple[Response, int]:
    """Return the current authenticated user from the Flask session and MongoDB."""
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"authenticated": False, "user": None}), 200

    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        session.clear()
        return jsonify({"authenticated": False, "user": None}), 200

    try:
        users = get_users_collection()
        doc = users.find_one({"_id": object_id})
        if not doc:
            session.clear()
            return jsonify({"authenticated": False, "user": None}), 200
        return jsonify({"authenticated": True, "user": _serialize_user(doc)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({
            "authenticated": True,
            "user": {
                "id": str(user_id),
                "name": session.get("user_name", ""),
                "email": session.get("user_email", ""),
            },
        }), 200


@auth_bp.route("/api/auth/logout", methods=["POST", "OPTIONS"])
def logout() -> tuple[Response, int] | Response:
    """Clear the active Flask session safely."""
    if request.method == "OPTIONS":
        return Response(status=204)

    user_id = session.get("user_id")
    if user_id:
        try:
            get_users_collection().update_one(
                {"_id": ObjectId(user_id)},
                {"$set": {"bag": [], "updatedAt": datetime.now(timezone.utc)}},
            )
        except (InvalidId, TypeError, PyMongoError, RuntimeError):
            pass

    session.clear()
    return jsonify({"ok": True, "message": "Signed out successfully."}), 200


def _serialize_profile(doc: dict[str, Any]) -> dict[str, Any]:
    addr = doc.get("savedAddress") if isinstance(doc.get("savedAddress"), dict) else {}
    return {
        "id": str(doc["_id"]),
        "name": doc.get("name", ""),
        "email": doc.get("email", ""),
        "phone": doc.get("phone", ""),
        "savedAddress": {
            "street": addr.get("street", ""),
            "city": addr.get("city", ""),
            "state": addr.get("state", ""),
            "pincode": addr.get("pincode", ""),
        },
    }


def _get_session_user() -> tuple[dict[str, Any] | None, tuple[Response, int] | None]:
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Authentication required."}), 401)
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        session.clear()
        return None, (jsonify({"error": "Authentication required."}), 401)
    try:
        doc = get_users_collection().find_one({"_id": object_id})
    except (PyMongoError, RuntimeError):
        return None, (jsonify({"error": "Database connection unavailable."}), 503)
    if not doc:
        session.clear()
        return None, (jsonify({"error": "Authentication required."}), 401)
    return doc, None


@auth_bp.route("/api/profile", methods=["GET"])
def get_profile() -> tuple[Response, int]:
    """Return the logged-in customer's profile without exposing role or password_hash."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]
    return jsonify({"profile": _serialize_profile(doc)}), 200


@auth_bp.route("/api/profile", methods=["PUT"])
def update_profile() -> tuple[Response, int]:
    """Update only name, optional phone, and optional savedAddress for the logged-in customer."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    disallowed = sorted(k for k in data.keys() if k not in PROFILE_ALLOWED_FIELDS)
    if disallowed:
        return jsonify({"error": f"Unsupported or read-only fields: {', '.join(disallowed)}."}), 400

    updates: dict[str, Any] = {}

    if "name" in data:
        raw_name = data.get("name")
        if not isinstance(raw_name, str) or len(raw_name.strip()) < 2:
            return jsonify({"error": "Full name must be at least 2 characters."}), 400
        updates["name"] = raw_name.strip()

    if "phone" in data:
        raw_phone = data.get("phone")
        if not isinstance(raw_phone, str):
            return jsonify({"error": "Phone number must be a string."}), 400
        phone = raw_phone.strip()
        if phone and not PHONE_RE.match(phone):
            return jsonify({"error": "Please enter a valid 10 to 15 digit phone number."}), 400
        updates["phone"] = phone

    if "savedAddress" in data:
        raw_addr = data.get("savedAddress")
        if not isinstance(raw_addr, dict):
            return jsonify({"error": "savedAddress must be an object."}), 400
        bad_addr = sorted(k for k in raw_addr.keys() if k not in ADDRESS_ALLOWED_FIELDS)
        if bad_addr:
            return jsonify({"error": f"Unsupported address fields: {', '.join(bad_addr)}."}), 400
        existing_addr = doc.get("savedAddress") if isinstance(doc.get("savedAddress"), dict) else {}
        merged_addr = {
            "street": str(existing_addr.get("street", "")),
            "city": str(existing_addr.get("city", "")),
            "state": str(existing_addr.get("state", "")),
            "pincode": str(existing_addr.get("pincode", "")),
        }
        for key in ADDRESS_ALLOWED_FIELDS:
            if key in raw_addr:
                val = raw_addr.get(key)
                if not isinstance(val, str):
                    return jsonify({"error": f"Address field '{key}' must be a string."}), 400
                merged_addr[key] = val.strip()
        updates["savedAddress"] = merged_addr

    if not updates:
        return jsonify({"error": "No profile fields provided to update."}), 400

    updates["updatedAt"] = datetime.now(timezone.utc)
    try:
        users = get_users_collection()
        users.update_one({"_id": doc["_id"]}, {"$set": updates})
        updated = users.find_one({"_id": doc["_id"]})
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    if "name" in updates:
        session["user_name"] = updates["name"]

    return jsonify({
        "message": "Profile updated successfully.",
        "profile": _serialize_profile(updated or doc),
    }), 200


def _get_saved_addresses(doc: dict[str, Any]) -> list[dict[str, Any]]:
    raw = doc.get("savedAddresses")
    return [dict(a) for a in raw if isinstance(a, dict)] if isinstance(raw, list) else []


def _validate_saved_address(data: dict[str, Any], *, is_create: bool) -> tuple[dict[str, Any] | None, str | None]:
    disallowed = sorted(k for k in data.keys() if k not in SAVED_ADDR_ALLOWED_FIELDS)
    if disallowed:
        return None, f"Unsupported address fields: {', '.join(disallowed)}."

    cleaned: dict[str, Any] = {}
    if "label" in data:
        lbl = data.get("label")
        if not isinstance(lbl, str) or not lbl.strip():
            return None, "Address label must be a non-empty string."
        cleaned["label"] = lbl.strip()[:40]
    elif is_create:
        cleaned["label"] = "Home"

    for field, min_len, msg in (
        ("street", 4, "Street address must be at least 4 characters."),
        ("city", 2, "City is required."),
        ("state", 2, "State is required."),
    ):
        if is_create or field in data:
            val = data.get(field)
            if not isinstance(val, str) or len(val.strip()) < min_len:
                return None, msg
            cleaned[field] = val.strip()

    if is_create or "pincode" in data:
        pin = data.get("pincode")
        if not isinstance(pin, str) or not PINCODE_RE.match(pin.strip()):
            return None, "Please enter a valid PIN code."
        cleaned["pincode"] = pin.strip()

    if "isDefault" in data:
        is_def = data.get("isDefault")
        if not isinstance(is_def, bool):
            return None, "isDefault must be a boolean."
        cleaned["isDefault"] = is_def

    return cleaned, None


@auth_bp.route("/api/profile/addresses", methods=["GET"])
def list_saved_addresses() -> tuple[Response, int]:
    """Return all saved delivery addresses for the logged-in customer."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]
    return jsonify({"addresses": _get_saved_addresses(doc)}), 200


@auth_bp.route("/api/profile/addresses", methods=["POST"])
def add_saved_address() -> tuple[Response, int]:
    """Add a new saved delivery address for the logged-in customer."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    cleaned, err = _validate_saved_address(data, is_create=True)
    if err or cleaned is None:
        return jsonify({"error": err or "Invalid address."}), 400

    addresses = _get_saved_addresses(doc)
    make_default = cleaned.pop("isDefault", False) or len(addresses) == 0
    if make_default:
        for addr in addresses:
            addr["isDefault"] = False

    new_addr = {
        "id": f"addr-{secrets.token_hex(4)}",
        "label": cleaned["label"],
        "street": cleaned["street"],
        "city": cleaned["city"],
        "state": cleaned["state"],
        "pincode": cleaned["pincode"],
        "isDefault": make_default,
    }
    addresses.append(new_addr)

    try:
        get_users_collection().update_one(
            {"_id": doc["_id"]},
            {"$set": {"savedAddresses": addresses, "updatedAt": datetime.now(timezone.utc)}},
        )
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    return jsonify({"message": "Address saved.", "address": new_addr, "addresses": addresses}), 201


@auth_bp.route("/api/profile/addresses/<address_id>", methods=["PUT"])
def update_saved_address(address_id: str) -> tuple[Response, int]:
    """Update a saved delivery address belonging to the logged-in customer."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not data:
        return jsonify({"error": "Invalid or empty JSON payload."}), 400

    cleaned, err = _validate_saved_address(data, is_create=False)
    if err or cleaned is None:
        return jsonify({"error": err or "Invalid address."}), 400

    addresses = _get_saved_addresses(doc)
    target = next((a for a in addresses if a.get("id") == address_id), None)
    if not target:
        return jsonify({"error": "Address not found."}), 404

    if cleaned.get("isDefault") is True:
        for addr in addresses:
            addr["isDefault"] = False
        target["isDefault"] = True
    elif cleaned.get("isDefault") is False and target.get("isDefault") and len(addresses) > 1:
        target["isDefault"] = False
        other = next(a for a in addresses if a.get("id") != address_id)
        other["isDefault"] = True

    for key in ("label", "street", "city", "state", "pincode"):
        if key in cleaned:
            target[key] = cleaned[key]

    try:
        get_users_collection().update_one(
            {"_id": doc["_id"]},
            {"$set": {"savedAddresses": addresses, "updatedAt": datetime.now(timezone.utc)}},
        )
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    return jsonify({"message": "Address updated.", "address": target, "addresses": addresses}), 200


@auth_bp.route("/api/profile/addresses/<address_id>", methods=["DELETE"])
def delete_saved_address(address_id: str) -> tuple[Response, int]:
    """Delete a saved delivery address belonging to the logged-in customer."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    addresses = _get_saved_addresses(doc)
    remaining = [a for a in addresses if a.get("id") != address_id]
    if len(remaining) == len(addresses):
        return jsonify({"error": "Address not found."}), 404

    if remaining and not any(a.get("isDefault") for a in remaining):
        remaining[0]["isDefault"] = True

    try:
        get_users_collection().update_one(
            {"_id": doc["_id"]},
            {"$set": {"savedAddresses": remaining, "updatedAt": datetime.now(timezone.utc)}},
        )
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    return jsonify({"ok": True, "message": "Address deleted.", "addresses": remaining}), 200


def _get_max_qty_per_item() -> int:
    try:
        doc = get_settings_collection().find_one(
            {"settingsKey": "main"},
            {"_id": 0, "orders.maxQtyPerItem": 1},
        )
        if isinstance(doc, dict) and isinstance(doc.get("orders"), dict):
            val = doc["orders"].get("maxQtyPerItem")
            if isinstance(val, int) and not isinstance(val, bool) and 1 <= val <= 20:
                return val
    except (PyMongoError, RuntimeError):
        pass
    return 10


@auth_bp.route("/api/profile/storefront-state", methods=["GET"])
def get_storefront_state() -> tuple[Response, int]:
    """Return the logged-in customer's persisted wishlist and shopping bag."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    max_qty = _get_max_qty_per_item()
    raw_wishlist = doc.get("wishlist")
    wishlist = [x for x in raw_wishlist if isinstance(x, str) and x] if isinstance(raw_wishlist, list) else []

    raw_unseen = doc.get("unseenWishlist")
    if isinstance(raw_unseen, list):
        wishlist_set = set(wishlist)
        unseen_wishlist = [x for x in raw_unseen if isinstance(x, str) and x in wishlist_set]
    else:
        unseen_wishlist = []

    raw_bag = doc.get("bag")
    bag = []
    if isinstance(raw_bag, list):
        for item in raw_bag:
            if (
                isinstance(item, dict)
                and isinstance(item.get("id"), str)
                and item.get("id")
                and isinstance(item.get("qty"), int)
                and not isinstance(item.get("qty"), bool)
                and 1 <= item["qty"] <= max_qty
            ):
                bag.append({
                    "id": item["id"],
                    "size": item.get("size") if isinstance(item.get("size"), str) and item.get("size") else "One size",
                    "qty": item["qty"],
                })

    return jsonify({"wishlist": wishlist, "unseenWishlist": unseen_wishlist, "bag": bag}), 200


@auth_bp.route("/api/profile/storefront-state", methods=["PUT"])
def update_storefront_state() -> tuple[Response, int]:
    """Persist the logged-in customer's wishlist and shopping bag in MongoDB."""
    doc, err_resp = _get_session_user()
    if err_resp or doc is None:
        return err_resp  # type: ignore[return-value]

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    updates: dict[str, Any] = {"updatedAt": datetime.now(timezone.utc)}

    if "wishlist" in data:
        raw_w = data.get("wishlist")
        if not isinstance(raw_w, list):
            return jsonify({"error": "Wishlist must be an array."}), 400
        seen: set[str] = set()
        cleaned_w: list[str] = []
        for pid in raw_w:
            if isinstance(pid, str) and pid.strip() and pid not in seen:
                seen.add(pid)
                cleaned_w.append(pid)
            if len(cleaned_w) >= 100:
                break
        updates["wishlist"] = cleaned_w

    if "unseenWishlist" in data:
        raw_u = data.get("unseenWishlist")
        if not isinstance(raw_u, list):
            return jsonify({"error": "unseenWishlist must be an array."}), 400
        seen_u: set[str] = set()
        cleaned_u: list[str] = []
        for pid in raw_u:
            if isinstance(pid, str) and pid.strip() and pid not in seen_u:
                seen_u.add(pid)
                cleaned_u.append(pid)
            if len(cleaned_u) >= 100:
                break
        updates["unseenWishlist"] = cleaned_u

    if "bag" in data:
        max_qty = _get_max_qty_per_item()
        raw_b = data.get("bag")
        if not isinstance(raw_b, list):
            return jsonify({"error": "Bag must be an array."}), 400
        cleaned_b: list[dict[str, Any]] = []
        for item in raw_b:
            if not isinstance(item, dict):
                return jsonify({"error": "Invalid bag item format."}), 400
            pid = item.get("id")
            qty = item.get("qty")
            size = item.get("size") or "One size"
            if (
                not isinstance(pid, str)
                or not pid.strip()
                or not isinstance(size, str)
                or not isinstance(qty, int)
                or isinstance(qty, bool)
                or qty < 1
                or qty > max_qty
            ):
                return jsonify({"error": f"Item quantity must be between 1 and {max_qty}."}), 400
            cleaned_b.append({"id": pid.strip(), "size": size.strip() or "One size", "qty": qty})
            if len(cleaned_b) >= 50:
                break
        updates["bag"] = cleaned_b

    try:
        get_users_collection().update_one({"_id": doc["_id"]}, {"$set": updates})
        updated = get_users_collection().find_one({"_id": doc["_id"]}) or doc
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    return jsonify({
        "ok": True,
        "wishlist": updated.get("wishlist", []),
        "unseenWishlist": updated.get("unseenWishlist", []),
        "bag": updated.get("bag", []),
    }), 200
