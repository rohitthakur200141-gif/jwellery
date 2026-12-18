"""Public Read-Only Products API Blueprint for Alankar Jewellery."""

from __future__ import annotations

import re
from typing import Any

from flask import Blueprint, Response, jsonify, request
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import PyMongoError

try:
    from db import get_products_collection
    from routes.collections import _serialize_public_product
    from routes.orders import _maybe_release_expired_pending_orders
except ImportError:
    from server.db import get_products_collection
    from server.routes.collections import _serialize_public_product
    from server.routes.orders import _maybe_release_expired_pending_orders

products_bp = Blueprint("products", __name__, url_prefix="/api/products")

CATEGORY_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
PRODUCT_ID_ALIASES: dict[str, str] = {
    "eternelle": "ÉÉternelle",
    "ternelle": "ÉÉternelle",
}


@products_bp.route("", methods=["GET"])
def list_public_products() -> tuple[Response, int]:
    """Return customer-visible products from MongoDB with optional filter/search/sort."""
    query: dict[str, Any] = {}

    category = re.sub(r"[^a-z0-9]+", "-", (request.args.get("category") or "").strip().lower()).strip("-")
    if category == "diamonds":
        query["high"] = True
    elif category and category != "all" and CATEGORY_SLUG_RE.fullmatch(category):
        query["category"] = category

    search = (request.args.get("search") or "").strip()
    if search:
        safe_pattern = re.escape(search)
        regex = {"$regex": safe_pattern, "$options": "i"}
        query["$or"] = [
            {"name": regex},
            {"category": regex},
            {"material": regex},
            {"description": regex},
        ]

    sort_param = (request.args.get("sort") or "featured").strip().lower()
    sort_spec: list[tuple[str, int]] = [("featured", DESCENDING), ("createdAt", ASCENDING)]
    if sort_param == "price-low":
        sort_spec = [("price", ASCENDING)]
    elif sort_param == "price-high":
        sort_spec = [("price", DESCENDING)]
    elif sort_param == "name":
        sort_spec = [("name", ASCENDING)]

    try:
        col = get_products_collection()
        _maybe_release_expired_pending_orders(products_col=col)
        docs = list(col.find(query).sort(sort_spec))
        items = [_serialize_public_product(doc) for doc in docs]
        return jsonify({"products": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@products_bp.route("/<product_id>", methods=["GET"])
def get_public_product(product_id: str) -> tuple[Response, int]:
    """Return a single customer-visible product by id or legacy alias."""
    try:
        col = get_products_collection()
        doc = col.find_one({"id": product_id})
        if not doc:
            canonical = PRODUCT_ID_ALIASES.get(product_id.lower())
            if canonical:
                doc = col.find_one({"id": canonical})
        if not doc:
            return jsonify({"error": "Product not found."}), 404
        return jsonify({"product": _serialize_public_product(doc)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503
