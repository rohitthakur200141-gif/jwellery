"""Role helpers and admin-only authorization decorator for Alankar Jewellery."""

from __future__ import annotations

from functools import wraps
from typing import Any, Callable, TypeVar

from bson import ObjectId
from bson.errors import InvalidId
from flask import g, jsonify, session
from pymongo.errors import PyMongoError

try:
    from db import get_users_collection
except ImportError:
    from server.db import get_users_collection

VALID_ROLES = {"user", "admin"}
F = TypeVar("F", bound=Callable[..., Any])


def get_user_role(doc: dict[str, Any] | None) -> str:
    """Return 'admin' only when explicitly set; treat missing/other roles as 'user'."""
    if isinstance(doc, dict) and doc.get("role") == "admin":
        return "admin"
    return "user"


def admin_required(fn: F) -> F:
    """Protect a route so only authenticated MongoDB users with role='admin' can access it."""

    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        user_id = session.get("user_id")
        if not user_id:
            return jsonify({"error": "Authentication required."}), 401

        try:
            object_id = ObjectId(user_id)
        except (InvalidId, TypeError):
            session.clear()
            return jsonify({"error": "Authentication required."}), 401

        try:
            users = get_users_collection()
            doc = users.find_one({"_id": object_id})
        except (PyMongoError, RuntimeError):
            return jsonify({"error": "Database connection unavailable."}), 503

        if not doc:
            session.clear()
            return jsonify({"error": "Authentication required."}), 401

        if get_user_role(doc) != "admin":
            return jsonify({"error": "Admin access required."}), 403

        g.current_user = doc
        return fn(*args, **kwargs)

    return wrapper  # type: ignore[return-value]
