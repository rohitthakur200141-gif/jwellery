"""Public Read-Only Customer Stories API Blueprint for Alankar Jewellery."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from flask import Blueprint, Response, jsonify
from pymongo import ASCENDING
from pymongo.errors import PyMongoError

try:
    from db import get_customer_stories_collection, get_products_collection
except ImportError:
    from server.db import get_customer_stories_collection, get_products_collection

customer_stories_bp = Blueprint("customer_stories", __name__)

DEFAULT_CUSTOMER_STORIES: list[dict[str, Any]] = [
    {
        "id": "story-deepa-shree",
        "customerName": "Deepa Shree",
        "verified": True,
        "quote": "I customised it for Size 24, mainly i used it on my middle finger in right hand:) Loved it, classy, and one ring itself makes the hand more beautiful, Its more than 1L costly- but th…",
        "image": "assets/Customer_deepa_shree.avif",
        "productId": "zip-lines-diamond-band",
        "rating": 4.5,
        "active": True,
        "order": 1,
    },
    {
        "id": "story-deepa-kumar",
        "customerName": "Deepa Kumar",
        "verified": True,
        "quote": "This earring is so pretty. It give a 3D effect with a wing coming from back of the ears.. I love this butterfly design and got a full set of necklace, earring and bracele…",
        "image": "assets/Customer_deepa_kumar.avif",
        "productId": "pinion-blue-butterfly-stud-earrings",
        "rating": 5,
        "active": True,
        "order": 2,
    },
    {
        "id": "story-suwarna-kishor",
        "customerName": "Suwarna Kishor",
        "verified": True,
        "quote": "The service was very nice and the way they celebrated our anniversary was amazing. I would surely suggest others as well.",
        "image": "assets/Customer_suwarna kishor.avif",
        "productId": "aster-solitaire-mangalsutra",
        "rating": 4.5,
        "active": True,
        "order": 3,
    },
    {
        "id": "story-surabhi-jain",
        "customerName": "Surabhi Jain",
        "verified": True,
        "quote": "Beautiful necklace, got 100% discount on making charges making it worth it",
        "image": "assets/Customer_surabhi jain.avif",
        "productId": "peepal-classic-green-stone-necklace",
        "rating": 5,
        "active": True,
        "order": 4,
    },
]


def ensure_default_customer_stories(stories_col: Any) -> None:
    """Seed the 4 default customer stories once if the collection is completely empty."""
    if stories_col.count_documents({}, limit=1) > 0:
        return
    now = datetime.now(timezone.utc)
    for item in DEFAULT_CUSTOMER_STORIES:
        doc = {**item, "createdAt": now, "updatedAt": now}
        stories_col.update_one({"id": item["id"]}, {"$setOnInsert": doc}, upsert=True)


def serialize_customer_story(
    doc: dict[str, Any],
    products_by_id: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    pid = str(doc.get("productId", ""))
    prod = products_by_id.get(pid) if products_by_id else None
    created_at = doc.get("createdAt")
    updated_at = doc.get("updatedAt")
    return {
        "id": doc.get("id", ""),
        "customerName": doc.get("customerName", ""),
        "verified": bool(doc.get("verified", True)),
        "quote": doc.get("quote", ""),
        "image": doc.get("image", ""),
        "productId": pid,
        "productName": (prod.get("name") if prod else doc.get("productName", "")) or pid,
        "productImage": (prod.get("image") if prod else doc.get("productImage", "")) or doc.get("image", ""),
        "rating": doc.get("rating", 5),
        "active": bool(doc.get("active", True)),
        "order": int(doc.get("order", 0) or 0),
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "updatedAt": updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at,
    }


@customer_stories_bp.route("/api/customer-stories", methods=["GET"])
def list_public_customer_stories() -> tuple[Response, int]:
    """Return active customer stories sorted by display order for the storefront."""
    try:
        stories_col = get_customer_stories_collection()
        products_col = get_products_collection()
        ensure_default_customer_stories(stories_col)
        docs = list(stories_col.find({"active": True}).sort([("order", ASCENDING), ("createdAt", ASCENDING)]))
        pids = [d.get("productId") for d in docs if isinstance(d.get("productId"), str)]
        products_by_id: dict[str, dict[str, Any]] = {}
        if pids:
            for p in products_col.find({"id": {"$in": pids}}, {"_id": 0, "id": 1, "name": 1, "image": 1}):
                products_by_id[p["id"]] = p
        items = [serialize_customer_story(d, products_by_id) for d in docs]
        return jsonify({"stories": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503
