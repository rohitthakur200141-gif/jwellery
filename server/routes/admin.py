"""Admin API Blueprint for Alankar Jewellery."""

from __future__ import annotations

import re
import secrets
import string
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from flask import Blueprint, Response, jsonify, request
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError, PyMongoError

try:
    from auth_utils import admin_required
    from db import (
        get_collections_collection,
        get_orders_collection,
        get_products_collection,
        get_users_collection,
    )
except ImportError:
    from server.auth_utils import admin_required
    from server.db import (
        get_collections_collection,
        get_orders_collection,
        get_products_collection,
        get_users_collection,
    )

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")

VALID_CATEGORIES = ("rings", "necklaces", "earrings", "bracelets")
CATEGORY_SKU_PREFIX = {
    "rings": "RG",
    "necklaces": "NK",
    "earrings": "ER",
    "bracelets": "BR",
}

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
}
PUT_ALLOWED_FIELDS = POST_ALLOWED_FIELDS - {"id"}
STRING_FIELDS = ("image", "material", "tag", "gem", "finish", "detail", "description")

UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads" / "jewellery"
ALLOWED_IMAGE_EXTENSIONS = {".webp", ".png", ".jpg", ".jpeg"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB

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
    prefix = CATEGORY_SKU_PREFIX[category]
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


def _serialize_product(doc: dict[str, Any]) -> dict[str, Any]:
    created_at = doc.get("createdAt")
    updated_at = doc.get("updatedAt")
    return {
        "id": doc.get("id", ""),
        "name": doc.get("name", ""),
        "sku": doc.get("sku", ""),
        "category": doc.get("category", ""),
        "price": doc.get("price", 0),
        "discountPrice": doc.get("discountPrice"),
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
        category = payload.get("category")
        if not isinstance(category, str) or category not in VALID_CATEGORIES:
            return None, f"Category must be one of: {', '.join(VALID_CATEGORIES)}."
        cleaned["category"] = category

    if is_create or "price" in payload:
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


@admin_bp.route("/products", methods=["GET"])
@admin_required
def list_products() -> tuple[Response, int]:
    """List admin-managed jewellery products with optional search, filter, and sort."""
    query: dict[str, Any] = {}

    category = (request.args.get("category") or "").strip().lower()
    if category == "diamonds":
        query["high"] = True
    elif category in VALID_CATEGORIES:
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
        return jsonify({"products": items, "total": len(items)}), 200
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
