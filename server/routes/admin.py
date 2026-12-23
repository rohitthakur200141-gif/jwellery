"""Admin API Blueprint for Alankar Jewellery."""

from __future__ import annotations

import copy
import re
import secrets
import string
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from flask import Blueprint, Response, g, jsonify, request
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError, PyMongoError

try:
    from auth_utils import admin_required
    from db import (
        get_collections_collection,
        get_customer_stories_collection,
        get_db,
        get_homepage_content_collection,
        get_orders_collection,
        get_products_collection,
        get_settings_collection,
        get_users_collection,
    )
    from rates_service import (
        VALID_METAL_TYPES,
        VALID_PRICING_MODES,
        resolve_effective_price,
    )
    from routes.customer_stories import ensure_default_customer_stories, serialize_customer_story
    from routes.homepage_content import (
        VALID_HOMEPAGE_SECTION_KEYS,
        get_merged_homepage_content,
        merge_homepage_section,
        validate_homepage_section_update,
    )
except ImportError:
    from server.auth_utils import admin_required
    from server.db import (
        get_collections_collection,
        get_customer_stories_collection,
        get_db,
        get_homepage_content_collection,
        get_orders_collection,
        get_products_collection,
        get_settings_collection,
        get_users_collection,
    )
    from server.rates_service import (
        VALID_METAL_TYPES,
        VALID_PRICING_MODES,
        resolve_effective_price,
    )
    from server.routes.customer_stories import ensure_default_customer_stories, serialize_customer_story
    from server.routes.homepage_content import (
        VALID_HOMEPAGE_SECTION_KEYS,
        get_merged_homepage_content,
        merge_homepage_section,
        validate_homepage_section_update,
    )

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")

CATEGORY_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DEFAULT_CATEGORIES = (
    "rings",
    "necklaces",
    "earrings",
    "bracelets",
    "pendants",
    "chains",
    "watch-accessories",
    "gold-coins",
    "bangles",
    "kadas",
    "anklets",
    "kids-jewellery",
    "nose-pins",
    "solitaires",
    "mangalsutras",
    "mens-jewellery",
)
CATEGORY_SKU_PREFIX = {
    "rings": "RG",
    "necklaces": "NK",
    "earrings": "ER",
    "bracelets": "BR",
    "pendants": "PD",
    "chains": "CH",
    "watch-accessories": "WA",
    "gold-coins": "GC",
    "bangles": "BG",
    "kadas": "KD",
    "anklets": "AN",
    "kids-jewellery": "KJ",
    "nose-pins": "NP",
    "solitaires": "SL",
    "mangalsutras": "MG",
    "mens-jewellery": "MJ",
}


def _normalize_category_slug(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    slug = re.sub(r"[^a-z0-9]+", "-", raw.strip().lower()).strip("-")
    return slug[:40]

POST_ALLOWED_FIELDS = {
    "id",
    "name",
    "sku",
    "category",
    "price",
    "discountPrice",
    "image",
    "material",
    "tag",
    "gem",
    "finish",
    "detail",
    "sizes",
    "high",
    "description",
    "stockQuantity",
    "featured",
    "pricingMode",
    "metalType",
    "weightGrams",
    "makingCharge",
    "stoneCharge",
}
PUT_ALLOWED_FIELDS = POST_ALLOWED_FIELDS - {"id"}
STRING_FIELDS = ("image", "material", "tag", "gem", "finish", "detail", "description")

UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads" / "jewellery"
VIDEO_UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads" / "videos"
ALLOWED_IMAGE_EXTENSIONS = {".webp", ".png", ".jpg", ".jpeg"}
ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".webm"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_VIDEO_BYTES = 30 * 1024 * 1024  # 30 MB

VALID_ORDER_STATUSES = ("CONFIRMED", "PREPARING_ORDER", "DISPATCHED", "DELIVERED", "CANCELLED")
VALID_PAYMENT_STATUSES = ("PENDING", "PAID", "FAILED")


def _serialize_order(doc: dict[str, Any]) -> dict[str, Any]:
    created_at = doc.get("createdAt")
    updated_at = doc.get("updatedAt")
    return {
        "orderId": doc.get("orderId", ""),
        "customer": doc.get("customer", {}),
        "address": doc.get("address", {}),
        "items": doc.get("items", []),
        "totalAmount": doc.get("totalAmount", 0),
        "paymentMethod": doc.get("paymentMethod", "COD"),
        "paymentStatus": doc.get("paymentStatus", "PENDING"),
        "orderStatus": doc.get("orderStatus", "CONFIRMED"),
        "notes": doc.get("notes", ""),
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "updatedAt": updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at,
    }


def _has_valid_image_signature(ext: str, data: bytes) -> bool:
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "jewel"


def _generate_unique_id(col: Any, name: str) -> str:
    base = _slugify(name)
    if not col.find_one({"id": base}, {"_id": 1}):
        return base
    for _ in range(10):
        candidate = f"{base}-{secrets.token_hex(2)}"
        if not col.find_one({"id": candidate}, {"_id": 1}):
            return candidate
    return f"{base}-{secrets.token_hex(4)}"


def _generate_unique_sku(col: Any, category: str) -> str:
    prefix = CATEGORY_SKU_PREFIX.get(category)
    if not prefix:
        parts = [p for p in category.split("-") if p]
        if len(parts) >= 2:
            prefix = (parts[0][0] + parts[1][0]).upper()
        else:
            letters = re.sub(r"[^A-Z0-9]", "", category.upper())
            prefix = (letters[:2] or "JW").ljust(2, "X")
    alphabet = string.ascii_uppercase + string.digits
    for _ in range(20):
        suffix = "".join(secrets.choice(alphabet) for _ in range(4))
        candidate = f"{prefix}-{suffix}"
        if not col.find_one({"sku": candidate}, {"_id": 1}):
            return candidate
    return f"{prefix}-{secrets.token_hex(3).upper()}"


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def _is_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _serialize_product(doc: dict[str, Any], rates_map: dict[str, Any] | None = None) -> dict[str, Any]:
    created_at = doc.get("createdAt")
    updated_at = doc.get("updatedAt")
    effective_price, effective_dp = resolve_effective_price(doc, rates_map)
    return {
        "id": doc.get("id", ""),
        "name": doc.get("name", ""),
        "sku": doc.get("sku", ""),
        "category": doc.get("category", ""),
        "price": effective_price,
        "basePrice": doc.get("price", 0),
        "discountPrice": effective_dp,
        "pricingMode": doc.get("pricingMode", "fixed"),
        "metalType": doc.get("metalType", ""),
        "weightGrams": doc.get("weightGrams", 0),
        "makingCharge": doc.get("makingCharge", 0),
        "stoneCharge": doc.get("stoneCharge", 0),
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
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "updatedAt": updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at,
    }


def _validate_product_fields(payload: dict[str, Any], *, is_create: bool) -> tuple[dict[str, Any] | None, str | None]:
    allowed = POST_ALLOWED_FIELDS if is_create else PUT_ALLOWED_FIELDS
    disallowed = sorted(k for k in payload.keys() if k not in allowed)
    if disallowed:
        return None, f"Unsupported or immutable fields: {', '.join(disallowed)}."

    cleaned: dict[str, Any] = {}

    if is_create or "name" in payload:
        name = payload.get("name")
        if not isinstance(name, str) or len(name.strip()) < 2:
            return None, "Product name must be at least 2 characters."
        cleaned["name"] = name.strip()

    if is_create or "category" in payload:
        category = _normalize_category_slug(payload.get("category"))
        if not category or not CATEGORY_SLUG_RE.fullmatch(category):
            return None, "Category must contain letters or numbers (e.g. 'anklets' or 'bridal-chokers')."
        cleaned["category"] = category

    if "pricingMode" in payload or is_create:
        pm = payload.get("pricingMode", "fixed")
        if not isinstance(pm, str) or pm not in VALID_PRICING_MODES:
            return None, f"Pricing mode must be one of: {', '.join(VALID_PRICING_MODES)}."
        cleaned["pricingMode"] = pm

    if "metalType" in payload or is_create:
        mt = payload.get("metalType", "")
        if not isinstance(mt, str):
            return None, "Metal type must be a string."
        mt = mt.strip()
        if cleaned.get("pricingMode") == "live_metal":
            if mt not in VALID_METAL_TYPES:
                return None, f"Metal type must be one of: {', '.join(VALID_METAL_TYPES)}."
        elif mt and mt not in VALID_METAL_TYPES:
            return None, f"Metal type must be one of: {', '.join(VALID_METAL_TYPES)}."
        cleaned["metalType"] = mt

    if "weightGrams" in payload or is_create:
        wg = payload.get("weightGrams", 0)
        if not _is_number(wg) or wg < 0:
            return None, "Weight (grams) must be a non-negative number."
        if cleaned.get("pricingMode") == "live_metal" and wg <= 0:
            return None, "Weight (grams) must be greater than 0 for live gold/silver pricing."
        cleaned["weightGrams"] = round(float(wg), 3)

    for charge_field, label in (("makingCharge", "Making charge"), ("stoneCharge", "Stone charge")):
        if charge_field in payload or is_create:
            cv = payload.get(charge_field, 0)
            if cv is None:
                cv = 0
            if not _is_number(cv) or cv < 0:
                return None, f"{label} must be a non-negative number."
            cleaned[charge_field] = round(float(cv), 2)

    if cleaned.get("pricingMode") == "live_metal":
        if is_create or "price" not in payload or not payload.get("price"):
            live_p, _ = resolve_effective_price(cleaned)
            cleaned["price"] = live_p
        cleaned["discountPrice"] = None
    elif is_create or "price" in payload:
        price = payload.get("price")
        if not _is_number(price) or price < 0:
            return None, "Price must be a non-negative number."
        cleaned["price"] = price

    if "discountPrice" in payload:
        dp = payload.get("discountPrice")
        if dp is not None and (not _is_number(dp) or dp < 0):
            return None, "Discount price must be a non-negative number or null."
        cleaned["discountPrice"] = dp

    if "stockQuantity" in payload:
        qty = payload.get("stockQuantity")
        if not _is_int(qty) or qty < 0:
            return None, "Stock quantity must be a non-negative integer."
        cleaned["stockQuantity"] = qty
        cleaned["inStock"] = qty > 0
    elif is_create:
        cleaned["stockQuantity"] = 0
        cleaned["inStock"] = False

    if "sizes" in payload:
        sizes = payload.get("sizes")
        if (
            not isinstance(sizes, list)
            or len(sizes) == 0
            or not all(isinstance(s, str) and s.strip() for s in sizes)
        ):
            return None, "Sizes must be a non-empty list of strings."
        cleaned["sizes"] = [s.strip() for s in sizes]
    elif is_create:
        cleaned["sizes"] = ["One size"]

    for bool_field in ("high", "featured"):
        if bool_field in payload:
            val = payload.get(bool_field)
            if not isinstance(val, bool):
                return None, f"Field '{bool_field}' must be a boolean."
            cleaned[bool_field] = val
        elif is_create:
            cleaned[bool_field] = False

    for str_field in STRING_FIELDS:
        if str_field in payload:
            val = payload.get(str_field)
            if not isinstance(val, str):
                return None, f"Field '{str_field}' must be a string."
            cleaned[str_field] = val.strip()
        elif is_create:
            cleaned[str_field] = "Yellow gold" if str_field == "finish" else ""

    if is_create and "id" in payload:
        raw_id = payload.get("id")
        if not isinstance(raw_id, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", raw_id.strip()):
            return None, "Product id must be lowercase alphanumeric with hyphens."
        cleaned["id"] = raw_id.strip()

    if "sku" in payload:
        raw_sku = payload.get("sku")
        if not isinstance(raw_sku, str) or not raw_sku.strip():
            return None, "SKU must be a non-empty string."
        cleaned["sku"] = raw_sku.strip().upper()

    return cleaned, None


@admin_bp.route("/health", methods=["GET"])
@admin_required
def admin_health() -> tuple[Response, int]:
    """Protected health check verifying admin authentication and authorization."""
    return jsonify({"ok": True, "status": "admin_ready"}), 200


@admin_bp.route("/dashboard", methods=["GET"])
@admin_required
def get_dashboard_summary() -> tuple[Response, int]:
    """Return aggregated KPIs, recent orders, sales overview, and top 5 popular products."""
    try:
        products_col = get_products_collection()
        orders_col = get_orders_collection()
        users_col = get_users_collection()

        total_products = products_col.count_documents({})
        total_orders = orders_col.count_documents({})
        total_customers = users_col.count_documents({"role": {"$ne": "admin"}})

        rev_pipeline = [
            {
                "$group": {
                    "_id": None,
                    "totalRevenue": {
                        "$sum": {
                            "$cond": [{"$ne": ["$orderStatus", "CANCELLED"]}, "$totalAmount", 0]
                        }
                    },
                    "paidRevenue": {
                        "$sum": {
                            "$cond": [
                                {
                                    "$and": [
                                        {"$ne": ["$orderStatus", "CANCELLED"]},
                                        {"$eq": ["$paymentStatus", "PAID"]},
                                    ]
                                },
                                "$totalAmount",
                                0,
                            ]
                        }
                    },
                    "pendingRevenue": {
                        "$sum": {
                            "$cond": [
                                {
                                    "$and": [
                                        {"$ne": ["$orderStatus", "CANCELLED"]},
                                        {"$eq": ["$paymentStatus", "PENDING"]},
                                    ]
                                },
                                "$totalAmount",
                                0,
                            ]
                        }
                    },
                    "activeOrders": {
                        "$sum": {
                            "$cond": [{"$ne": ["$orderStatus", "CANCELLED"]}, 1, 0]
                        }
                    },
                    "cancelledOrders": {
                        "$sum": {
                            "$cond": [{"$eq": ["$orderStatus", "CANCELLED"]}, 1, 0]
                        }
                    },
                }
            }
        ]
        rev_rows = list(orders_col.aggregate(rev_pipeline))
        rev_doc = rev_rows[0] if rev_rows else {}

        status_rows = list(orders_col.aggregate([
            {"$group": {"_id": "$orderStatus", "count": {"$sum": 1}}}
        ]))
        status_counts = {s: 0 for s in VALID_ORDER_STATUSES}
        for row in status_rows:
            st = row.get("_id")
            if st in status_counts:
                status_counts[st] = int(row.get("count", 0))

        daily_rows = list(orders_col.aggregate([
            {"$match": {"orderStatus": {"$ne": "CANCELLED"}, "createdAt": {"$type": "date"}}},
            {
                "$group": {
                    "_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt"}},
                    "orders": {"$sum": 1},
                    "revenue": {"$sum": "$totalAmount"},
                }
            },
            {"$sort": {"_id": -1}},
            {"$limit": 7},
        ]))
        daily_trend = [
            {
                "date": row["_id"],
                "orders": int(row.get("orders", 0)),
                "revenue": row.get("revenue", 0),
            }
            for row in reversed(daily_rows)
        ]

        recent_docs = list(
            orders_col.find(
                {},
                {
                    "_id": 0,
                    "orderId": 1,
                    "customer.name": 1,
                    "items": 1,
                    "totalAmount": 1,
                    "paymentStatus": 1,
                    "orderStatus": 1,
                    "createdAt": 1,
                },
            )
            .sort([("createdAt", DESCENDING)])
            .limit(6)
        )
        recent_orders = []
        for doc in recent_docs:
            c_at = doc.get("createdAt")
            items = doc.get("items") or []
            recent_orders.append({
                "orderId": doc.get("orderId", ""),
                "customerName": (doc.get("customer") or {}).get("name", "Customer"),
                "itemCount": sum(int(i.get("qty", 1)) for i in items if isinstance(i, dict)),
                "totalAmount": doc.get("totalAmount", 0),
                "paymentStatus": doc.get("paymentStatus", "PENDING"),
                "orderStatus": doc.get("orderStatus", "CONFIRMED"),
                "createdAt": c_at.isoformat() if isinstance(c_at, datetime) else c_at,
            })

        pop_rows = list(orders_col.aggregate([
            {"$match": {"orderStatus": {"$ne": "CANCELLED"}}},
            {"$unwind": "$items"},
            {
                "$group": {
                    "_id": {"$ifNull": ["$items.productId", "$items.name"]},
                    "name": {"$first": "$items.name"},
                    "image": {"$first": "$items.image"},
                    "unitsSold": {"$sum": {"$ifNull": ["$items.qty", 1]}},
                    "revenue": {
                        "$sum": {
                            "$multiply": [
                                {"$ifNull": ["$items.price", 0]},
                                {"$ifNull": ["$items.qty", 1]},
                            ]
                        }
                    },
                }
            },
            {"$sort": {"unitsSold": DESCENDING, "revenue": DESCENDING}},
            {"$limit": 5},
        ]))
        pop_ids = [r["_id"] for r in pop_rows if isinstance(r.get("_id"), str)]
        prod_meta: dict[str, dict[str, Any]] = {}
        if pop_ids:
            for p_doc in products_col.find({"id": {"$in": pop_ids}}, {"_id": 0, "id": 1, "name": 1, "image": 1, "category": 1}):
                prod_meta[p_doc["id"]] = p_doc

        popular_products = []
        for r in pop_rows:
            pid = r.get("_id") or ""
            meta = prod_meta.get(pid, {})
            popular_products.append({
                "id": pid,
                "name": meta.get("name") or r.get("name") or pid,
                "category": meta.get("category", ""),
                "image": meta.get("image") or r.get("image") or "",
                "unitsSold": int(r.get("unitsSold", 0)),
                "revenue": r.get("revenue", 0),
            })

        return jsonify({
            "kpis": {
                "totalProducts": int(total_products),
                "totalOrders": int(total_orders),
                "totalCustomers": int(total_customers),
                "totalRevenue": rev_doc.get("totalRevenue", 0),
                "paidRevenue": rev_doc.get("paidRevenue", 0),
                "pendingRevenue": rev_doc.get("pendingRevenue", 0),
                "activeOrders": int(rev_doc.get("activeOrders", 0)),
                "cancelledOrders": int(rev_doc.get("cancelledOrders", 0)),
            },
            "recentOrders": recent_orders,
            "salesOverview": {
                "paidRevenue": rev_doc.get("paidRevenue", 0),
                "pendingRevenue": rev_doc.get("pendingRevenue", 0),
                "totalRevenue": rev_doc.get("totalRevenue", 0),
                "statusCounts": status_counts,
                "dailyTrend": daily_trend,
            },
            "popularProducts": popular_products,
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/products", methods=["GET"])
@admin_required
def list_products() -> tuple[Response, int]:
    """List admin-managed jewellery products with optional search, filter, and sort."""
    query: dict[str, Any] = {}

    category = _normalize_category_slug(request.args.get("category") or "")
    if category == "diamonds":
        query["high"] = True
    elif category and category != "all":
        query["category"] = category

    in_stock_param = (request.args.get("inStock") or "").strip().lower()
    if in_stock_param == "true":
        query["inStock"] = True
    elif in_stock_param == "false":
        query["inStock"] = False

    search = (request.args.get("search") or "").strip()
    if search:
        safe_pattern = re.escape(search)
        regex = {"$regex": safe_pattern, "$options": "i"}
        query["$or"] = [{"name": regex}, {"sku": regex}, {"material": regex}]

    sort_param = (request.args.get("sort") or "featured").strip().lower()
    sort_spec = [("createdAt", DESCENDING)]
    if sort_param == "price-low":
        sort_spec = [("price", ASCENDING)]
    elif sort_param == "price-high":
        sort_spec = [("price", DESCENDING)]
    elif sort_param == "name":
        sort_spec = [("name", ASCENDING)]

    try:
        col = get_products_collection()
        docs = list(col.find(query).sort(sort_spec))
        items = [_serialize_product(d) for d in docs]
        raw_db_cats = [
            _normalize_category_slug(c)
            for c in col.distinct("category")
            if isinstance(c, str) and c.strip()
        ]
        merged_cats = list(DEFAULT_CATEGORIES)
        for c in sorted(set(raw_db_cats)):
            if c and c not in merged_cats:
                merged_cats.append(c)
        return jsonify({"products": items, "total": len(items), "categories": merged_cats}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/products", methods=["POST"])
@admin_required
def create_product() -> tuple[Response, int]:
    """Create a new jewellery product in MongoDB."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    cleaned, err = _validate_product_fields(data, is_create=True)
    if err or cleaned is None:
        return jsonify({"error": err or "Invalid product data."}), 400

    dp = cleaned.get("discountPrice")
    if dp is not None and dp > cleaned["price"]:
        return jsonify({"error": "Discount price cannot exceed regular price."}), 400

    now = datetime.now(timezone.utc)
    try:
        col = get_products_collection()
        if "id" not in cleaned:
            cleaned["id"] = _generate_unique_id(col, cleaned["name"])
        if "sku" not in cleaned:
            cleaned["sku"] = _generate_unique_sku(col, cleaned["category"])
        if "discountPrice" not in cleaned:
            cleaned["discountPrice"] = None

        cleaned["createdAt"] = now
        cleaned["updatedAt"] = now
        col.insert_one(cleaned)
        return jsonify({
            "message": "Product created successfully.",
            "product": _serialize_product(cleaned),
        }), 201
    except DuplicateKeyError:
        return jsonify({"error": "A product with this id or SKU already exists."}), 409
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/products/<product_id>", methods=["PUT"])
@admin_required
def update_product(product_id: str) -> tuple[Response, int]:
    """Update an existing jewellery product by its immutable id."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400
    if not data:
        return jsonify({"error": "No update fields provided."}), 400

    cleaned, err = _validate_product_fields(data, is_create=False)
    if err or cleaned is None:
        return jsonify({"error": err or "Invalid product update data."}), 400

    try:
        col = get_products_collection()
        existing = col.find_one({"id": product_id})
        if not existing:
            return jsonify({"error": "Product not found."}), 404

        merged_price = cleaned.get("price", existing.get("price", 0))
        merged_dp = cleaned["discountPrice"] if "discountPrice" in cleaned else existing.get("discountPrice")
        if merged_dp is not None and merged_dp > merged_price:
            return jsonify({"error": "Discount price cannot exceed regular price."}), 400

        cleaned["updatedAt"] = datetime.now(timezone.utc)
        col.update_one({"id": product_id}, {"$set": cleaned})
        updated = col.find_one({"id": product_id})
        return jsonify({
            "message": "Product updated successfully.",
            "product": _serialize_product(updated or existing),
        }), 200
    except DuplicateKeyError:
        return jsonify({"error": "A product with this SKU already exists."}), 409
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/products/<product_id>", methods=["DELETE"])
@admin_required
def delete_product(product_id: str) -> tuple[Response, int]:
    """Delete an existing jewellery product by its id."""
    try:
        col = get_products_collection()
        res = col.delete_one({"id": product_id})
        if res.deleted_count == 0:
            return jsonify({"error": "Product not found."}), 404
        return jsonify({
            "ok": True,
            "message": "Product deleted successfully.",
            "id": product_id,
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/products/upload", methods=["POST"])
@admin_required
def upload_product_image() -> tuple[Response, int]:
    """Upload a validated product image and return its public /uploads/jewellery/ URL."""
    return _save_validated_image()


def _save_validated_image() -> tuple[Response, int]:
    """Validate and store an uploaded image under server/uploads/jewellery/."""
    file = request.files.get("image")
    if file is None or not file.filename:
        return jsonify({"error": "Image file is required under form field 'image'."}), 400

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"error": "Unsupported image format. Allowed: .webp, .png, .jpg, .jpeg."}), 400

    data = file.stream.read(MAX_IMAGE_BYTES + 1)
    if len(data) == 0:
        return jsonify({"error": "Uploaded image file is empty."}), 400
    if len(data) > MAX_IMAGE_BYTES:
        return jsonify({"error": "Image size exceeds the 5 MB limit."}), 413

    if not _has_valid_image_signature(ext, data):
        return jsonify({"error": "Invalid image file content."}), 400

    filename = f"{uuid.uuid4().hex}{ext}"
    try:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        target_path = UPLOAD_DIR / filename
        target_path.write_bytes(data)
    except OSError:
        return jsonify({"error": "Unable to store uploaded image."}), 500

    return jsonify({
        "ok": True,
        "url": f"/uploads/jewellery/{filename}",
        "filename": filename,
    }), 201


@admin_bp.route("/orders", methods=["GET"])
@admin_required
def list_orders() -> tuple[Response, int]:
    """List customer orders sorted newest first with optional status/search filters."""
    query: dict[str, Any] = {}

    status = (request.args.get("status") or "").strip().upper()
    if status in VALID_ORDER_STATUSES:
        query["orderStatus"] = status

    payment_status = (request.args.get("paymentStatus") or "").strip().upper()
    if payment_status in VALID_PAYMENT_STATUSES:
        query["paymentStatus"] = payment_status

    search = (request.args.get("search") or "").strip()
    if search:
        safe_pattern = re.escape(search)
        regex = {"$regex": safe_pattern, "$options": "i"}
        query["$or"] = [
            {"orderId": regex},
            {"customer.name": regex},
            {"customer.email": regex},
            {"customer.phone": regex},
        ]

    try:
        col = get_orders_collection()
        docs = list(col.find(query).sort([("createdAt", DESCENDING)]))
        items = [_serialize_order(d) for d in docs]
        return jsonify({"orders": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/orders/<order_id>", methods=["GET"])
@admin_required
def get_order_detail(order_id: str) -> tuple[Response, int]:
    """Fetch full details for a single order by orderId."""
    try:
        col = get_orders_collection()
        doc = col.find_one({"orderId": order_id})
        if not doc:
            return jsonify({"error": "Order not found."}), 404
        return jsonify({"order": _serialize_order(doc)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/orders/<order_id>/status", methods=["PUT"])
@admin_required
def update_order_status(order_id: str) -> tuple[Response, int]:
    """Update an order's fulfillment status."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    raw_status = data.get("orderStatus")
    if not isinstance(raw_status, str) or raw_status.strip().upper() not in VALID_ORDER_STATUSES:
        return jsonify({
            "error": f"orderStatus must be one of: {', '.join(VALID_ORDER_STATUSES)}."
        }), 400
    new_status = raw_status.strip().upper()

    try:
        col = get_orders_collection()
        existing = col.find_one({"orderId": order_id})
        if not existing:
            return jsonify({"error": "Order not found."}), 404

        col.update_one(
            {"orderId": order_id},
            {"$set": {"orderStatus": new_status, "updatedAt": datetime.now(timezone.utc)}},
        )
        updated = col.find_one({"orderId": order_id})
        return jsonify({
            "message": "Order status updated successfully.",
            "order": _serialize_order(updated or existing),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/orders/<order_id>", methods=["DELETE"])
@admin_required
def delete_order(order_id: str) -> tuple[Response, int]:
    """Delete an order only when its paymentStatus is PENDING (does not alter stock)."""
    try:
        col = get_orders_collection()
        existing = col.find_one({"orderId": order_id})
        if not existing:
            return jsonify({"error": "Order not found."}), 404
        if existing.get("paymentStatus") != "PENDING":
            return jsonify({"error": "Only orders with PENDING payment status can be deleted."}), 409

        col.delete_one({"orderId": order_id})
        return jsonify({
            "ok": True,
            "message": "Order deleted successfully.",
            "orderId": order_id,
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


def _serialize_customer_summary(doc: dict[str, Any], stats: dict[str, Any]) -> dict[str, Any]:
    created_at = doc.get("created_at") or doc.get("createdAt")
    return {
        "id": str(doc["_id"]),
        "name": doc.get("name", ""),
        "email": doc.get("email", ""),
        "phone": doc.get("phone", ""),
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "totalOrders": int(stats.get("totalOrders", 0)),
        "totalSpending": stats.get("totalSpending", 0),
    }


def _aggregate_customer_stats(emails: list[str]) -> dict[str, dict[str, Any]]:
    if not emails:
        return {}
    pipeline = [
        {"$match": {"customer.email": {"$in": emails}}},
        {
            "$group": {
                "_id": "$customer.email",
                "totalOrders": {"$sum": 1},
                "totalSpending": {
                    "$sum": {
                        "$cond": [{"$ne": ["$orderStatus", "CANCELLED"]}, "$totalAmount", 0]
                    }
                },
            }
        },
    ]
    rows = get_orders_collection().aggregate(pipeline)
    return {row["_id"]: row for row in rows if row.get("_id")}


@admin_bp.route("/customers", methods=["GET"])
@admin_required
def list_customers() -> tuple[Response, int]:
    """List registered non-admin customers with search, pagination, and order stats."""
    query: dict[str, Any] = {"role": {"$ne": "admin"}}

    search = (request.args.get("search") or "").strip()
    if search:
        safe_pattern = re.escape(search)
        regex = {"$regex": safe_pattern, "$options": "i"}
        query["$or"] = [{"name": regex}, {"email": regex}, {"phone": regex}]

    try:
        page = max(1, int(request.args.get("page", 1)))
    except ValueError:
        page = 1
    try:
        limit = max(1, min(50, int(request.args.get("limit", 15))))
    except ValueError:
        limit = 15

    try:
        users_col = get_users_collection()
        total = users_col.count_documents(query)
        total_pages = max(1, (total + limit - 1) // limit)
        skip = (page - 1) * limit

        docs = list(
            users_col.find(query, {"password_hash": 0})
            .sort([("created_at", DESCENDING)])
            .skip(skip)
            .limit(limit)
        )
        emails = [(d.get("email") or "").strip().lower() for d in docs if d.get("email")]
        stats_map = _aggregate_customer_stats(emails)

        customers = [
            _serialize_customer_summary(d, stats_map.get((d.get("email") or "").strip().lower(), {}))
            for d in docs
        ]
        return jsonify({
            "customers": customers,
            "total": total,
            "page": page,
            "limit": limit,
            "totalPages": total_pages,
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/customers/<customer_id>", methods=["GET"])
@admin_required
def get_customer_detail(customer_id: str) -> tuple[Response, int]:
    """Return read-only customer profile, saved addresses, stats, and order history."""
    try:
        object_id = ObjectId(customer_id)
    except (InvalidId, TypeError):
        return jsonify({"error": "Customer not found."}), 404

    try:
        doc = get_users_collection().find_one(
            {"_id": object_id, "role": {"$ne": "admin"}},
            {"password_hash": 0},
        )
        if not doc:
            return jsonify({"error": "Customer not found."}), 404

        email = (doc.get("email") or "").strip().lower()
        stats = _aggregate_customer_stats([email]).get(email, {}) if email else {}
        summary = _serialize_customer_summary(doc, stats)
        summary["savedAddress"] = doc.get("savedAddress") if isinstance(doc.get("savedAddress"), dict) else {}
        summary["savedAddresses"] = doc.get("savedAddresses") if isinstance(doc.get("savedAddresses"), list) else []

        order_docs = list(
            get_orders_collection()
            .find({"customer.email": email})
            .sort([("createdAt", DESCENDING)])
        ) if email else []

        orders = []
        for o in order_docs:
            c_at = o.get("createdAt")
            orders.append({
                "orderId": o.get("orderId", ""),
                "createdAt": c_at.isoformat() if isinstance(c_at, datetime) else c_at,
                "totalAmount": o.get("totalAmount", 0),
                "paymentMethod": o.get("paymentMethod", "COD"),
                "paymentStatus": o.get("paymentStatus", "PENDING"),
                "orderStatus": o.get("orderStatus", "CONFIRMED"),
            })

        return jsonify({"customer": summary, "orders": orders}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


COLLECTION_POST_ALLOWED_FIELDS = {
    "id",
    "name",
    "description",
    "bannerImage",
    "productIds",
    "active",
}
COLLECTION_PUT_ALLOWED_FIELDS = COLLECTION_POST_ALLOWED_FIELDS - {"id"}
SAFE_BANNER_IMAGE_RE = re.compile(
    r"^(/uploads/jewellery/[a-f0-9]{32}\.(webp|png|jpg|jpeg)|/?(assets|images)/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*)$"
)


def _serialize_collection(doc: dict[str, Any]) -> dict[str, Any]:
    created_at = doc.get("createdAt")
    updated_at = doc.get("updatedAt")
    product_ids = list(doc.get("productIds") or [])
    return {
        "id": doc.get("id", ""),
        "name": doc.get("name", ""),
        "description": doc.get("description", ""),
        "bannerImage": doc.get("bannerImage", ""),
        "productIds": product_ids,
        "productCount": len(product_ids),
        "active": bool(doc.get("active", True)),
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "updatedAt": updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at,
    }


def _validate_collection_fields(
    payload: dict[str, Any],
    *,
    is_create: bool,
    products_col: Any,
) -> tuple[dict[str, Any] | None, str | None]:
    allowed = COLLECTION_POST_ALLOWED_FIELDS if is_create else COLLECTION_PUT_ALLOWED_FIELDS
    disallowed = sorted(k for k in payload.keys() if k not in allowed)
    if disallowed:
        return None, f"Unsupported or immutable fields: {', '.join(disallowed)}."

    cleaned: dict[str, Any] = {}

    if is_create or "name" in payload:
        name = payload.get("name")
        if not isinstance(name, str) or len(name.strip()) < 2 or len(name.strip()) > 120:
            return None, "Collection name must be between 2 and 120 characters."
        cleaned["name"] = name.strip()

    if is_create or "description" in payload:
        desc = payload.get("description")
        if not isinstance(desc, str) or len(desc.strip()) < 2 or len(desc.strip()) > 1000:
            return None, "Collection description must be between 2 and 1000 characters."
        cleaned["description"] = desc.strip()

    if is_create or "bannerImage" in payload:
        banner = payload.get("bannerImage")
        if not isinstance(banner, str) or not banner.strip():
            return None, "Collection banner image is required."
        banner_clean = banner.strip()
        if ".." in banner_clean or not SAFE_BANNER_IMAGE_RE.fullmatch(banner_clean):
            return None, "Banner image must be a valid uploaded /uploads/jewellery/ or local asset path."
        cleaned["bannerImage"] = banner_clean

    if "active" in payload:
        active = payload.get("active")
        if not isinstance(active, bool):
            return None, "Field 'active' must be a boolean."
        cleaned["active"] = active
    elif is_create:
        cleaned["active"] = True

    if "productIds" in payload:
        raw_ids = payload.get("productIds")
        if not isinstance(raw_ids, list) or not all(isinstance(x, str) and x.strip() for x in raw_ids):
            return None, "productIds must be a list of non-empty product IDs."
        deduped: list[str] = []
        seen: set[str] = set()
        for raw in raw_ids:
            pid = raw.strip()
            if pid not in seen:
                seen.add(pid)
                deduped.append(pid)
        if deduped:
            found_docs = products_col.find({"id": {"$in": deduped}}, {"id": 1})
            existing_ids = {d["id"] for d in found_docs}
            missing = [pid for pid in deduped if pid not in existing_ids]
            if missing:
                return None, f"Unknown product id(s): {', '.join(missing)}."
        cleaned["productIds"] = deduped
    elif is_create:
        cleaned["productIds"] = []

    if is_create and "id" in payload:
        raw_id = payload.get("id")
        if not isinstance(raw_id, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", raw_id.strip()):
            return None, "Collection id must be lowercase alphanumeric with hyphens."
        cleaned["id"] = raw_id.strip()

    return cleaned, None


@admin_bp.route("/collections", methods=["GET"])
@admin_required
def list_collections() -> tuple[Response, int]:
    """List admin-managed collections with optional active filter, search, and sort."""
    query: dict[str, Any] = {}

    active_param = (request.args.get("active") or "").strip().lower()
    if active_param == "true":
        query["active"] = True
    elif active_param == "false":
        query["active"] = False

    search = (request.args.get("search") or "").strip()
    if search:
        safe_pattern = re.escape(search)
        regex = {"$regex": safe_pattern, "$options": "i"}
        query["$or"] = [{"name": regex}, {"description": regex}, {"id": regex}]

    sort_param = (request.args.get("sort") or "newest").strip().lower()
    sort_spec = [("createdAt", DESCENDING)]
    if sort_param == "name":
        sort_spec = [("name", ASCENDING)]

    try:
        col = get_collections_collection()
        docs = list(col.find(query).sort(sort_spec))
        items = [_serialize_collection(d) for d in docs]
        return jsonify({"collections": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/collections", methods=["POST"])
@admin_required
def create_collection() -> tuple[Response, int]:
    """Create a new jewellery collection in MongoDB."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    try:
        products_col = get_products_collection()
        cleaned, err = _validate_collection_fields(data, is_create=True, products_col=products_col)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid collection data."}), 400

        col = get_collections_collection()
        if "id" not in cleaned:
            cleaned["id"] = _generate_unique_id(col, cleaned["name"])

        now = datetime.now(timezone.utc)
        cleaned["createdAt"] = now
        cleaned["updatedAt"] = now
        col.insert_one(cleaned)
        return jsonify({
            "message": "Collection created successfully.",
            "collection": _serialize_collection(cleaned),
        }), 201
    except DuplicateKeyError:
        return jsonify({"error": "A collection with this id already exists."}), 409
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/collections/<collection_id>", methods=["PUT"])
@admin_required
def update_collection(collection_id: str) -> tuple[Response, int]:
    """Update an existing collection by id without removing existing media or products."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400
    if not data:
        return jsonify({"error": "No update fields provided."}), 400

    try:
        products_col = get_products_collection()
        cleaned, err = _validate_collection_fields(data, is_create=False, products_col=products_col)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid collection update data."}), 400

        col = get_collections_collection()
        existing = col.find_one({"id": collection_id})
        if not existing:
            return jsonify({"error": "Collection not found."}), 404

        cleaned["updatedAt"] = datetime.now(timezone.utc)
        col.update_one({"id": collection_id}, {"$set": cleaned})
        updated = col.find_one({"id": collection_id})
        return jsonify({
            "message": "Collection updated successfully.",
            "collection": _serialize_collection(updated or existing),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/collections/<collection_id>/status", methods=["PATCH"])
@admin_required
def update_collection_status(collection_id: str) -> tuple[Response, int]:
    """Activate or deactivate a collection cleanly."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("active"), bool):
        return jsonify({"error": "Boolean field 'active' is required."}), 400

    try:
        col = get_collections_collection()
        existing = col.find_one({"id": collection_id})
        if not existing:
            return jsonify({"error": "Collection not found."}), 404

        now = datetime.now(timezone.utc)
        col.update_one(
            {"id": collection_id},
            {"$set": {"active": data["active"], "updatedAt": now}},
        )
        updated = col.find_one({"id": collection_id})
        return jsonify({
            "message": "Collection status updated successfully.",
            "collection": _serialize_collection(updated or existing),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/collections/<collection_id>", methods=["DELETE"])
@admin_required
def delete_collection(collection_id: str) -> tuple[Response, int]:
    """Delete a collection record without deleting assigned products or uploaded files."""
    try:
        col = get_collections_collection()
        res = col.delete_one({"id": collection_id})
        if res.deleted_count == 0:
            return jsonify({"error": "Collection not found."}), 404
        return jsonify({
            "ok": True,
            "message": "Collection deleted successfully.",
            "id": collection_id,
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/collections/upload", methods=["POST"])
@admin_required
def upload_collection_banner() -> tuple[Response, int]:
    """Upload a validated collection banner image and return its public /uploads/jewellery/ URL."""
    return _save_validated_image()


@admin_bp.route("/homepage-content", methods=["GET"])
@admin_required
def list_homepage_content() -> tuple[Response, int]:
    """Return all three simplified homepage content sections merged with defaults."""
    try:
        col = get_homepage_content_collection()
        return jsonify({"sections": get_merged_homepage_content(col)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/homepage-content/<section_key>", methods=["PUT"])
@admin_required
def update_homepage_content(section_key: str) -> tuple[Response, int]:
    """Validate and upsert one homepage content section independently."""
    if section_key not in VALID_HOMEPAGE_SECTION_KEYS:
        return jsonify({"error": "Section not found."}), 404

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    try:
        col = get_homepage_content_collection()
        existing = col.find_one({"sectionKey": section_key})
        cleaned, err = validate_homepage_section_update(section_key, payload, existing_doc=existing)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid section data."}), 400

        now = datetime.now(timezone.utc)
        col.update_one(
            {"sectionKey": section_key},
            {
                "$set": {
                    "sectionKey": section_key,
                    **cleaned,
                    "updatedAt": now,
                }
            },
            upsert=True,
        )
        updated = col.find_one({"sectionKey": section_key})
        return jsonify({
            "message": "Section saved successfully.",
            "section": merge_homepage_section(section_key, updated),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/homepage-content/upload", methods=["POST"])
@admin_required
def upload_homepage_content_image() -> tuple[Response, int]:
    """Upload a validated homepage content image using shared image upload security."""
    return _save_validated_image()


def _has_valid_video_signature(ext: str, data: bytes) -> bool:
    if ext == ".mp4":
        return len(data) >= 12 and data[4:8] == b"ftyp"
    if ext == ".webm":
        return len(data) >= 4 and data[:4] == b"\x1a\x45\xdf\xa3"
    return False


@admin_bp.route("/homepage-content/upload-video", methods=["POST"])
@admin_required
def upload_homepage_content_video() -> tuple[Response, int]:
    """Validate and store an uploaded MP4/WebM hero background video."""
    file = request.files.get("video")
    if file is None or not file.filename:
        return jsonify({"error": "Video file is required under form field 'video'."}), 400

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        return jsonify({"error": "Unsupported video format. Allowed: .mp4, .webm."}), 400

    data = file.stream.read(MAX_VIDEO_BYTES + 1)
    if len(data) == 0:
        return jsonify({"error": "Uploaded video file is empty."}), 400
    if len(data) > MAX_VIDEO_BYTES:
        return jsonify({"error": "Video size exceeds the 30 MB limit."}), 413

    if not _has_valid_video_signature(ext, data):
        return jsonify({"error": "Invalid video file content."}), 400

    filename = f"{uuid.uuid4().hex}{ext}"
    try:
        VIDEO_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        target_path = VIDEO_UPLOAD_DIR / filename
        target_path.write_bytes(data)
    except OSError:
        return jsonify({"error": "Unable to store uploaded video."}), 500

    return jsonify({
        "ok": True,
        "url": f"/uploads/videos/{filename}",
        "filename": filename,
    }), 201


MEDIA_FILENAME_RE = re.compile(r"^[a-f0-9]{32}\.(webp|png|jpg|jpeg)$")


def _extract_upload_filename(raw_value: Any) -> str | None:
    if not isinstance(raw_value, str):
        return None
    val = raw_value.strip()
    for prefix in ("/uploads/jewellery/", "uploads/jewellery/"):
        if val.startswith(prefix):
            fname = val[len(prefix):]
            if MEDIA_FILENAME_RE.fullmatch(fname):
                return fname
    return None


def _walk_extract_filenames(obj: Any, found: set[str]) -> None:
    if isinstance(obj, str):
        fname = _extract_upload_filename(obj)
        if fname:
            found.add(fname)
    elif isinstance(obj, dict):
        for v in obj.values():
            _walk_extract_filenames(v, found)
    elif isinstance(obj, list):
        for item in obj:
            _walk_extract_filenames(item, found)


def _collect_media_references(target_filename: str | None = None) -> dict[str, list[dict[str, str]]]:
    """Scan products, collections, homepage_content, homepage_sections, and orders for upload usage."""
    refs: dict[str, list[dict[str, str]]] = {}

    def add_ref(fname: str | None, ref_type: str, ref_id: str, label: str) -> None:
        if not fname:
            return
        if target_filename is not None and fname != target_filename:
            return
        refs.setdefault(fname, []).append({
            "type": ref_type,
            "id": ref_id,
            "label": label,
        })

    if target_filename is not None:
        candidates = [f"/uploads/jewellery/{target_filename}", f"uploads/jewellery/{target_filename}"]
        prod_query: dict[str, Any] = {"image": {"$in": candidates}}
        coll_query: dict[str, Any] = {"bannerImage": {"$in": candidates}}
        hc_query: dict[str, Any] = {"$or": [{"image": {"$in": candidates}}, {"slides.image": {"$in": candidates}}]}
        ord_query: dict[str, Any] = {"items.image": {"$in": candidates}}
    else:
        prod_query = {"image": {"$regex": "uploads/jewellery/"}}
        coll_query = {"bannerImage": {"$regex": "uploads/jewellery/"}}
        hc_query = {}
        ord_query = {"items.image": {"$regex": "uploads/jewellery/"}}

    for p in get_products_collection().find(prod_query, {"_id": 0, "id": 1, "name": 1, "image": 1}):
        add_ref(_extract_upload_filename(p.get("image")), "product", p.get("id", ""), p.get("name") or p.get("id", "Product"))

    for c in get_collections_collection().find(coll_query, {"_id": 0, "id": 1, "name": 1, "bannerImage": 1}):
        add_ref(_extract_upload_filename(c.get("bannerImage")), "collection", c.get("id", ""), c.get("name") or c.get("id", "Collection"))

    for hc in get_homepage_content_collection().find(hc_query, {"_id": 0, "sectionKey": 1, "image": 1, "slides": 1}):
        skey = hc.get("sectionKey", "homepage_content")
        add_ref(_extract_upload_filename(hc.get("image")), "homepage_content", skey, f"Homepage: {skey}")
        for idx, slide in enumerate(hc.get("slides") or [], start=1):
            if isinstance(slide, dict):
                add_ref(_extract_upload_filename(slide.get("image")), "homepage_content", skey, f"Homepage: {skey} (Slide {idx})")

    db = get_db()
    if "homepage_sections" in db.list_collection_names():
        for hs in db["homepage_sections"].find({}, {"_id": 0}):
            skey = str(hs.get("sectionKey") or "homepage_sections")
            found: set[str] = set()
            _walk_extract_filenames(hs, found)
            for fname in sorted(found):
                add_ref(fname, "homepage_sections", skey, f"Legacy CMS: {skey}")

    for o in get_orders_collection().find(ord_query, {"_id": 0, "orderId": 1, "items.image": 1}):
        oid = o.get("orderId", "")
        seen_in_order: set[str] = set()
        for item in o.get("items") or []:
            if isinstance(item, dict):
                fname = _extract_upload_filename(item.get("image"))
                if fname and fname not in seen_in_order:
                    seen_in_order.add(fname)
                    add_ref(fname, "order", oid, f"Order {oid}")

    return refs


@admin_bp.route("/media", methods=["GET"])
@admin_required
def list_media_library() -> tuple[Response, int]:
    """List validated uploaded images with search, extension filter, and usage references."""
    search = (request.args.get("search") or "").strip().lower()
    ext_filter = (request.args.get("ext") or "").strip().lower()
    if ext_filter and not ext_filter.startswith("."):
        ext_filter = f".{ext_filter}"

    try:
        refs = _collect_media_references()
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503

    items: list[dict[str, Any]] = []
    if UPLOAD_DIR.is_dir():
        base_resolved = UPLOAD_DIR.resolve()
        for entry in UPLOAD_DIR.iterdir():
            fname = entry.name
            if not MEDIA_FILENAME_RE.fullmatch(fname):
                continue
            try:
                resolved = entry.resolve()
                if not str(resolved).startswith(str(base_resolved)) or not resolved.is_file():
                    continue
                stat = resolved.stat()
            except OSError:
                continue

            ext = resolved.suffix.lower()
            if ext_filter and ext != ext_filter:
                continue

            used_by = refs.get(fname, [])
            url = f"/uploads/jewellery/{fname}"
            if search:
                haystack = " ".join([fname, url, *(r.get("label", "") for r in used_by)]).lower()
                if search not in haystack:
                    continue

            items.append({
                "filename": fname,
                "url": url,
                "ext": ext.lstrip("."),
                "sizeBytes": stat.st_size,
                "modifiedAt": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
                "inUse": len(used_by) > 0,
                "usedBy": used_by,
            })

    items.sort(key=lambda x: x["modifiedAt"], reverse=True)
    return jsonify({"media": items, "total": len(items)}), 200


@admin_bp.route("/media/upload", methods=["POST"])
@admin_required
def upload_media_image() -> tuple[Response, int]:
    """Upload a validated image to the Media Library using shared upload security."""
    return _save_validated_image()


@admin_bp.route("/media/<filename>", methods=["DELETE"])
@admin_required
def delete_media_image(filename: str) -> tuple[Response, int]:
    """Delete an uploaded image only if it is valid, exists, and has zero database references."""
    if not MEDIA_FILENAME_RE.fullmatch(filename):
        return jsonify({"error": "Invalid media filename."}), 400

    base_resolved = UPLOAD_DIR.resolve()
    target = (UPLOAD_DIR / filename).resolve()
    if not str(target).startswith(str(base_resolved)):
        return jsonify({"error": "Invalid media path."}), 400
    if not target.is_file():
        return jsonify({"error": "Media file not found."}), 404

    try:
        refs = _collect_media_references(target_filename=filename)
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Unable to verify media references. Deletion aborted."}), 503

    used_by = refs.get(filename, [])
    if used_by:
        return jsonify({
            "error": "Image is currently referenced and cannot be deleted.",
            "filename": filename,
            "usedBy": used_by,
        }), 409

    try:
        target.unlink()
    except OSError:
        return jsonify({"error": "Unable to delete media file."}), 500

    return jsonify({
        "ok": True,
        "message": "Media file deleted successfully.",
        "filename": filename,
    }), 200


SETTINGS_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SETTINGS_PHONE_RE = re.compile(r"^[0-9+\-\s]{10,15}$")

DEFAULT_STORE_SETTINGS: dict[str, dict[str, Any]] = {
    "storeInfo": {
        "storeName": "Alankar Jewellery",
        "supportEmail": "",
        "supportPhone": "",
        "storeAddress": "Bettiah, Bihar",
    },
    "storefront": {
        "announcementEnabled": False,
        "announcementText": "",
        "announcementLinkLabel": "EXPLORE",
        "announcementLinkUrl": "/collections.html",
        "showLiveRates": True,
    },
    "orders": {
        "codEnabled": True,
        "maxQtyPerItem": 10,
        "defaultOrderStatus": "CONFIRMED",
    },
    "shipping": {
        "shippingCharge": 0,
        "freeShippingThreshold": 0,
    },
    "tax": {
        "gstEnabled": False,
        "gstPercent": 3,
    },
}


def _merge_settings_with_defaults(doc: dict[str, Any] | None) -> dict[str, Any]:
    merged = copy.deepcopy(DEFAULT_STORE_SETTINGS)
    if doc:
        for group, defaults in DEFAULT_STORE_SETTINGS.items():
            stored_group = doc.get(group)
            if isinstance(stored_group, dict):
                for key in defaults:
                    if key in stored_group and stored_group[key] is not None:
                        merged[group][key] = stored_group[key]
    updated_at = doc.get("updatedAt") if doc else None
    merged["updatedAt"] = updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at
    return merged


def _serialize_admin_account(user_doc: dict[str, Any]) -> dict[str, str]:
    return {
        "name": str(user_doc.get("name", "")),
        "email": str(user_doc.get("email", "")),
        "phone": str(user_doc.get("phone", "")),
        "role": str(user_doc.get("role", "admin")),
    }


def _validate_settings_payload(
    payload: dict[str, Any],
    existing_doc: dict[str, Any] | None,
) -> tuple[dict[str, Any] | None, str | None]:
    allowed_groups = set(DEFAULT_STORE_SETTINGS.keys())
    unknown_groups = sorted(k for k in payload if k not in allowed_groups)
    if unknown_groups:
        return None, f"Unsupported settings sections: {', '.join(unknown_groups)}."

    merged = _merge_settings_with_defaults(existing_doc)
    merged.pop("updatedAt", None)

    for group, section_val in payload.items():
        if not isinstance(section_val, dict):
            return None, f"Section '{group}' must be an object."
        allowed_keys = set(DEFAULT_STORE_SETTINGS[group].keys())
        unknown_keys = sorted(k for k in section_val if k not in allowed_keys)
        if unknown_keys:
            return None, f"Unsupported fields in '{group}': {', '.join(unknown_keys)}."

    if "storeInfo" in payload:
        si = payload["storeInfo"]
        if "storeName" in si:
            v = si["storeName"]
            if not isinstance(v, str) or len(v.strip()) < 2 or len(v.strip()) > 120:
                return None, "Store name must be between 2 and 120 characters."
            merged["storeInfo"]["storeName"] = v.strip()
        if "supportEmail" in si:
            v = si["supportEmail"]
            if not isinstance(v, str) or len(v.strip()) > 160:
                return None, "Support email must be a valid string."
            ev = v.strip().lower()
            if ev and not SETTINGS_EMAIL_RE.fullmatch(ev):
                return None, "Please enter a valid support email address."
            merged["storeInfo"]["supportEmail"] = ev
        if "supportPhone" in si:
            v = si["supportPhone"]
            if not isinstance(v, str):
                return None, "Support phone must be a string."
            pv = v.strip()
            if pv and not SETTINGS_PHONE_RE.fullmatch(pv):
                return None, "Support phone must be 10 to 15 digits."
            merged["storeInfo"]["supportPhone"] = pv
        if "storeAddress" in si:
            v = si["storeAddress"]
            if not isinstance(v, str) or len(v.strip()) > 300:
                return None, "Store address must be a string up to 300 characters."
            merged["storeInfo"]["storeAddress"] = v.strip()

    if "storefront" in payload:
        sf = payload["storefront"]
        for bool_k in ("announcementEnabled", "showLiveRates"):
            if bool_k in sf:
                if not isinstance(sf[bool_k], bool):
                    return None, f"Field 'storefront.{bool_k}' must be a boolean."
                merged["storefront"][bool_k] = sf[bool_k]
        if "announcementText" in sf:
            v = sf["announcementText"]
            if not isinstance(v, str) or len(v.strip()) > 240:
                return None, "Announcement text must be a string up to 240 characters."
            merged["storefront"]["announcementText"] = v.strip()
        if "announcementLinkLabel" in sf:
            v = sf["announcementLinkLabel"]
            if not isinstance(v, str) or len(v.strip()) > 40:
                return None, "Announcement link label must be a string up to 40 characters."
            merged["storefront"]["announcementLinkLabel"] = v.strip()
        if "announcementLinkUrl" in sf:
            v = sf["announcementLinkUrl"]
            if not isinstance(v, str) or len(v.strip()) > 300:
                return None, "Announcement link URL must be a string up to 300 characters."
            uv = v.strip()
            if uv and not (
                uv.startswith("/")
                or uv.startswith("#")
                or uv.startswith("https://")
                or uv.startswith("http://")
                or re.fullmatch(r"[A-Za-z0-9_.\-/]+(?:\?[A-Za-z0-9_=&\-]+)?(?:#[A-Za-z0-9_\-]+)?", uv)
            ):
                return None, "Announcement link URL must be a safe relative path (e.g. /collections.html) or http(s) URL."
            merged["storefront"]["announcementLinkUrl"] = uv

    if "orders" in payload:
        od = payload["orders"]
        if "codEnabled" in od:
            if not isinstance(od["codEnabled"], bool):
                return None, "Field 'orders.codEnabled' must be a boolean."
            merged["orders"]["codEnabled"] = od["codEnabled"]
        if "maxQtyPerItem" in od:
            v = od["maxQtyPerItem"]
            if not _is_int(v) or v < 1 or v > 20:
                return None, "Max quantity per item must be an integer between 1 and 20."
            merged["orders"]["maxQtyPerItem"] = v
        if "defaultOrderStatus" in od:
            v = od["defaultOrderStatus"]
            if not isinstance(v, str) or v.strip().upper() not in VALID_ORDER_STATUSES:
                return None, f"Default order status must be one of: {', '.join(VALID_ORDER_STATUSES)}."
            merged["orders"]["defaultOrderStatus"] = v.strip().upper()

    if "shipping" in payload:
        sh = payload["shipping"]
        for num_k in ("shippingCharge", "freeShippingThreshold"):
            if num_k in sh:
                v = sh[num_k]
                if not _is_number(v) or v < 0:
                    return None, f"Field 'shipping.{num_k}' must be a non-negative number."
                merged["shipping"][num_k] = v

    if "tax" in payload:
        tx = payload["tax"]
        if "gstEnabled" in tx:
            if not isinstance(tx["gstEnabled"], bool):
                return None, "Field 'tax.gstEnabled' must be a boolean."
            merged["tax"]["gstEnabled"] = tx["gstEnabled"]
        if "gstPercent" in tx:
            v = tx["gstPercent"]
            if not _is_number(v) or v < 0 or v > 28:
                return None, "GST percentage must be a number between 0 and 28."
            merged["tax"]["gstPercent"] = v

    return merged, None


@admin_bp.route("/settings", methods=["GET"])
@admin_required
def get_admin_settings() -> tuple[Response, int]:
    """Return merged store settings and safe current admin account details."""
    try:
        col = get_settings_collection()
        doc = col.find_one({"settingsKey": "main"})
        return jsonify({
            "settings": _merge_settings_with_defaults(doc),
            "account": _serialize_admin_account(g.current_user),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/settings", methods=["PUT"])
@admin_required
def update_admin_settings() -> tuple[Response, int]:
    """Validate and upsert store settings in MongoDB store_settings."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload:
        return jsonify({"error": "Invalid or empty JSON payload."}), 400

    try:
        col = get_settings_collection()
        existing = col.find_one({"settingsKey": "main"})
        cleaned, err = _validate_settings_payload(payload, existing)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid settings data."}), 400

        now = datetime.now(timezone.utc)
        col.update_one(
            {"settingsKey": "main"},
            {"$set": {"settingsKey": "main", **cleaned, "updatedAt": now}},
            upsert=True,
        )
        updated = col.find_one({"settingsKey": "main"})
        return jsonify({
            "message": "Settings saved successfully.",
            "settings": _merge_settings_with_defaults(updated),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/settings/account", methods=["PUT"])
@admin_required
def update_admin_account() -> tuple[Response, int]:
    """Update only safe profile fields (name, phone) for the logged-in admin."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload:
        return jsonify({"error": "Invalid or empty JSON payload."}), 400

    allowed = {"name", "phone"}
    disallowed = sorted(k for k in payload if k not in allowed)
    if disallowed:
        return jsonify({"error": f"Unsupported or protected fields: {', '.join(disallowed)}."}), 400

    updates: dict[str, Any] = {"updatedAt": datetime.now(timezone.utc)}
    if "name" in payload:
        raw_name = payload["name"]
        if not isinstance(raw_name, str) or len(raw_name.strip()) < 2 or len(raw_name.strip()) > 120:
            return jsonify({"error": "Name must be between 2 and 120 characters."}), 400
        updates["name"] = raw_name.strip()

    if "phone" in payload:
        raw_phone = payload["phone"]
        if not isinstance(raw_phone, str):
            return jsonify({"error": "Phone must be a string."}), 400
        phone = raw_phone.strip()
        if phone and not SETTINGS_PHONE_RE.fullmatch(phone):
            return jsonify({"error": "Phone must be 10 to 15 digits."}), 400
        updates["phone"] = phone

    try:
        users = get_users_collection()
        users.update_one({"_id": g.current_user["_id"]}, {"$set": updates})
        updated = users.find_one({"_id": g.current_user["_id"]}) or g.current_user
        return jsonify({
            "message": "Admin account updated successfully.",
            "account": _serialize_admin_account(updated),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


# ---------------------------------------------------------------------------
# Admin Customer Stories CRUD & Upload
# ---------------------------------------------------------------------------

STORY_ALLOWED_FIELDS = {
    "customerName",
    "verified",
    "quote",
    "image",
    "productId",
    "rating",
    "active",
    "order",
}


def _validate_story_payload(
    payload: Any,
    products_col: Any,
    *,
    is_create: bool,
) -> tuple[dict[str, Any] | None, str | None]:
    if not isinstance(payload, dict):
        return None, "Invalid or malformed JSON payload."

    unknown = sorted(k for k in payload.keys() if k not in STORY_ALLOWED_FIELDS)
    if unknown:
        return None, f"Unsupported fields: {', '.join(unknown)}."

    cleaned: dict[str, Any] = {}

    if is_create or "customerName" in payload:
        name = payload.get("customerName")
        if not isinstance(name, str) or len(name.strip()) < 2 or len(name.strip()) > 80:
            return None, "Customer name must be between 2 and 80 characters."
        cleaned["customerName"] = name.strip()

    if is_create or "quote" in payload:
        quote = payload.get("quote")
        if not isinstance(quote, str) or len(quote.strip()) < 5 or len(quote.strip()) > 400:
            return None, "Review quote must be between 5 and 400 characters."
        cleaned["quote"] = quote.strip()

    if is_create or "productId" in payload:
        pid = payload.get("productId")
        if not isinstance(pid, str) or not pid.strip():
            return None, "Please select a linked product."
        pid = pid.strip()
        if not products_col.find_one({"id": pid}, {"_id": 1}):
            return None, f"Linked product '{pid}' was not found."
        cleaned["productId"] = pid

    if is_create or "image" in payload:
        img = payload.get("image", "")
        if not isinstance(img, str):
            return None, "Customer photo path must be a string."
        img = img.strip()
        if img and not (
            img.startswith("/uploads/")
            or img.startswith("uploads/")
            or img.startswith("/assets/")
            or img.startswith("assets/")
            or img.startswith("https://")
            or img.startswith("http://")
        ):
            return None, "Customer photo must be an uploaded image path, assets path, or http(s) URL."
        cleaned["image"] = img

    if is_create or "rating" in payload:
        rating = payload.get("rating", 5)
        if not _is_number(rating) or float(rating) < 1 or float(rating) > 5:
            return None, "Rating must be a number between 1 and 5."
        cleaned["rating"] = round(float(rating), 1)

    for bool_k, default_v in (("verified", True), ("active", True)):
        if bool_k in payload:
            if not isinstance(payload[bool_k], bool):
                return None, f"Field '{bool_k}' must be a boolean."
            cleaned[bool_k] = payload[bool_k]
        elif is_create:
            cleaned[bool_k] = default_v

    if "order" in payload or is_create:
        order_val = payload.get("order", 0)
        if not _is_int(order_val) or order_val < 0 or order_val > 9999:
            return None, "Order must be an integer between 0 and 9999."
        cleaned["order"] = order_val

    return cleaned, None


@admin_bp.route("/customer-stories", methods=["GET"])
@admin_required
def admin_list_customer_stories() -> tuple[Response, int]:
    """List all customer stories (active and disabled) for admin management."""
    try:
        stories_col = get_customer_stories_collection()
        products_col = get_products_collection()
        ensure_default_customer_stories(stories_col)
        docs = list(stories_col.find({}).sort([("order", ASCENDING), ("createdAt", ASCENDING)]))
        pids = [d.get("productId") for d in docs if isinstance(d.get("productId"), str)]
        products_by_id: dict[str, dict[str, Any]] = {}
        if pids:
            for p in products_col.find({"id": {"$in": pids}}, {"_id": 0, "id": 1, "name": 1, "image": 1}):
                products_by_id[p["id"]] = p
        items = [serialize_customer_story(d, products_by_id) for d in docs]
        return jsonify({"stories": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/customer-stories", methods=["POST"])
@admin_required
def admin_create_customer_story() -> tuple[Response, int]:
    """Create a new customer story linked to an existing product."""
    payload = request.get_json(silent=True)
    try:
        stories_col = get_customer_stories_collection()
        products_col = get_products_collection()
        cleaned, err = _validate_story_payload(payload, products_col, is_create=True)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid customer story payload."}), 400

        base_slug = _slugify(cleaned["customerName"])
        story_id = f"story-{base_slug}-{secrets.token_hex(2)}"
        now = datetime.now(timezone.utc)
        doc = {
            "id": story_id,
            **cleaned,
            "createdAt": now,
            "updatedAt": now,
        }
        stories_col.insert_one(doc)
        prod = products_col.find_one({"id": cleaned["productId"]}, {"_id": 0, "id": 1, "name": 1, "image": 1})
        p_map = {prod["id"]: prod} if prod else {}
        return jsonify({"message": "Customer story created.", "story": serialize_customer_story(doc, p_map)}), 201
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/customer-stories/<story_id>", methods=["PUT"])
@admin_required
def admin_update_customer_story(story_id: str) -> tuple[Response, int]:
    """Update or enable/disable an existing customer story."""
    payload = request.get_json(silent=True)
    try:
        stories_col = get_customer_stories_collection()
        products_col = get_products_collection()
        existing = stories_col.find_one({"id": story_id})
        if not existing:
            return jsonify({"error": "Customer story not found."}), 404

        cleaned, err = _validate_story_payload(payload, products_col, is_create=False)
        if err or cleaned is None:
            return jsonify({"error": err or "Invalid customer story payload."}), 400
        if not cleaned:
            return jsonify({"error": "No valid fields provided to update."}), 400

        cleaned["updatedAt"] = datetime.now(timezone.utc)
        stories_col.update_one({"id": story_id}, {"$set": cleaned})
        updated = stories_col.find_one({"id": story_id}) or existing
        pid = updated.get("productId", "")
        prod = products_col.find_one({"id": pid}, {"_id": 0, "id": 1, "name": 1, "image": 1}) if pid else None
        p_map = {prod["id"]: prod} if prod else {}
        return jsonify({"message": "Customer story updated.", "story": serialize_customer_story(updated, p_map)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/customer-stories/<story_id>", methods=["DELETE"])
@admin_required
def admin_delete_customer_story(story_id: str) -> tuple[Response, int]:
    """Delete a customer story without modifying products or uploaded images."""
    try:
        stories_col = get_customer_stories_collection()
        res = stories_col.delete_one({"id": story_id})
        if res.deleted_count == 0:
            return jsonify({"error": "Customer story not found."}), 404
        return jsonify({"ok": True, "deletedId": story_id}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@admin_bp.route("/customer-stories/upload", methods=["POST"])
@admin_required
def admin_upload_customer_story_image() -> tuple[Response, int]:
    """Upload a customer story photo using the shared validated image uploader."""
    return _save_validated_image()
