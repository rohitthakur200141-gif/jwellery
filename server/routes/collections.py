"""Public Collections API Blueprint for Alankar Jewellery."""

from __future__ import annotations

from typing import Any

from flask import Blueprint, Response, jsonify
from pymongo import DESCENDING
from pymongo.errors import PyMongoError

try:
    from db import get_collections_collection, get_products_collection
    from rates_service import resolve_effective_price
except ImportError:
    from server.db import get_collections_collection, get_products_collection
    from server.rates_service import resolve_effective_price

collections_bp = Blueprint("collections", __name__, url_prefix="/api/collections")


def _serialize_public_product(doc: dict[str, Any], rates_map: dict[str, Any] | None = None) -> dict[str, Any]:
    """Serialize a MongoDB product document into safe public storefront fields."""
    effective_price, effective_dp = resolve_effective_price(doc, rates_map)
    return {
        "id": doc.get("id", ""),
        "name": doc.get("name", ""),
        "sku": doc.get("sku", ""),
        "category": doc.get("category", ""),
        "price": effective_price,
        "discountPrice": effective_dp,
        "pricingMode": doc.get("pricingMode", "fixed"),
        "metalType": doc.get("metalType", ""),
        "weightGrams": doc.get("weightGrams", 0),
        "image": doc.get("image", ""),
        "material": doc.get("material", ""),
        "tag": doc.get("tag", ""),
        "gem": doc.get("gem", ""),
        "finish": doc.get("finish", "Yellow gold"),
        "detail": doc.get("detail", ""),
        "sizes": doc.get("sizes", ["One size"]),
        "high": bool(doc.get("high", False)),
        "description": doc.get("description", ""),
        "stockQuantity": doc.get("stockQuantity", 0),
        "inStock": bool(doc.get("stockQuantity", 0) > 0),
        "featured": bool(doc.get("featured", False)),
    }


def _serialize_public_collection(
    doc: dict[str, Any],
    products_by_id: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Serialize an active collection document along with its resolved products."""
    resolved_products: list[dict[str, Any]] = []
    resolved_ids: list[str] = []
    for pid in doc.get("productIds") or []:
        prod = products_by_id.get(pid)
        if prod is not None:
            resolved_ids.append(pid)
            resolved_products.append(prod)

    return {
        "id": doc.get("id", ""),
        "name": doc.get("name", ""),
        "description": doc.get("description", ""),
        "bannerImage": doc.get("bannerImage", ""),
        "productIds": resolved_ids,
        "productCount": len(resolved_products),
        "products": resolved_products,
    }


@collections_bp.route("", methods=["GET"])
def list_active_collections() -> tuple[Response, int]:
    """Return all active collections with their assigned storefront products."""
    try:
        collections_col = get_collections_collection()
        products_col = get_products_collection()

        active_docs = list(
            collections_col.find({"active": True}).sort([("createdAt", DESCENDING)])
        )

        all_pids: list[str] = []
        seen_pids: set[str] = set()
        for doc in active_docs:
            for pid in doc.get("productIds") or []:
                if isinstance(pid, str) and pid not in seen_pids:
                    seen_pids.add(pid)
                    all_pids.append(pid)

        products_by_id: dict[str, dict[str, Any]] = {}
        if all_pids:
            for p_doc in products_col.find({"id": {"$in": all_pids}}):
                serialized = _serialize_public_product(p_doc)
                products_by_id[serialized["id"]] = serialized

        items = [_serialize_public_collection(doc, products_by_id) for doc in active_docs]
        return jsonify({"collections": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@collections_bp.route("/<collection_id>", methods=["GET"])
def get_active_collection(collection_id: str) -> tuple[Response, int]:
    """Return one active collection with its assigned products, or 404."""
    try:
        collections_col = get_collections_collection()
        products_col = get_products_collection()

        doc = collections_col.find_one({"id": collection_id, "active": True})
        if not doc:
            return jsonify({"error": "Collection not found."}), 404

        raw_pids = [pid for pid in (doc.get("productIds") or []) if isinstance(pid, str)]
        products_by_id: dict[str, dict[str, Any]] = {}
        if raw_pids:
            for p_doc in products_col.find({"id": {"$in": raw_pids}}):
                serialized = _serialize_public_product(p_doc)
                products_by_id[serialized["id"]] = serialized

        collection_payload = _serialize_public_collection(doc, products_by_id)
        return jsonify({
            "collection": collection_payload,
            "products": collection_payload["products"],
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503
