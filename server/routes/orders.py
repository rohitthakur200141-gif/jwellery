"""Customer Order Placement Blueprint for Alankar Jewellery."""

from __future__ import annotations

import logging
import re
import secrets
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from flask import Blueprint, Response, jsonify, request, session
from pymongo import DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

try:
    from db import get_orders_collection, get_products_collection, get_settings_collection, get_users_collection
except ImportError:
    from server.db import get_orders_collection, get_products_collection, get_settings_collection, get_users_collection

logger = logging.getLogger(__name__)
orders_bp = Blueprint("orders", __name__)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_RE = re.compile(r"^[0-9+\-\s]{10,15}$")
PINCODE_RE = re.compile(r"^[0-9]{4,10}$")

PRODUCT_ID_ALIASES: dict[str, tuple[str, ...]] = {
    "ÉÉternelle": ("eternelle", "ternelle"),
}


def _generate_order_id() -> str:
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    return f"ORD-{date_part}-{secrets.token_hex(3).upper()}"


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
        "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
        "updatedAt": updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at,
    }


def _resolve_product(products_col: Any, raw_id: str) -> dict[str, Any] | None:
    doc = products_col.find_one({"id": raw_id})
    if doc:
        return doc
    for alias in PRODUCT_ID_ALIASES.get(raw_id, ()):
        doc = products_col.find_one({"id": alias})
        if doc:
            return doc
    return None


def _rollback_reserved_stock(products_col: Any, reserved: list[tuple[str, int]]) -> None:
    for pid, qty in reversed(reserved):
        try:
            restored = products_col.find_one_and_update(
                {"id": pid},
                {"$inc": {"stockQuantity": qty}},
                return_document=ReturnDocument.AFTER,
            )
            if restored is not None:
                new_qty = max(0, int(restored.get("stockQuantity", 0)))
                products_col.update_one({"id": pid}, {"$set": {"inStock": new_qty > 0}})
            else:
                logger.error("Stock rollback failed: product %s not found while restoring qty=%s", pid, qty)
        except PyMongoError:
            logger.exception("Stock rollback failed for product %s (qty=%s) - manual reconciliation required", pid, qty)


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


@orders_bp.route("/api/orders", methods=["POST"])
def place_order() -> tuple[Response, int]:
    """Validate cart & customer details, reserve stock, and create a COD order."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    request_id = data.get("requestId")
    if not isinstance(request_id, str) or len(request_id.strip()) < 8:
        return jsonify({"error": "A valid checkout requestId is required."}), 400
    request_id = request_id.strip()

    payment_method = data.get("paymentMethod", "COD")
    if payment_method != "COD":
        return jsonify({"error": "Only Cash on Delivery (COD) is currently supported."}), 400

    customer = data.get("customer")
    if not isinstance(customer, dict):
        return jsonify({"error": "Customer details are required."}), 400

    c_name = customer.get("name")
    c_email = customer.get("email")
    c_phone = customer.get("phone")
    if not isinstance(c_name, str) or len(c_name.strip()) < 2:
        return jsonify({"error": "Customer full name must be at least 2 characters."}), 400
    if not isinstance(c_email, str) or not EMAIL_RE.match(c_email.strip().lower()):
        return jsonify({"error": "Please enter a valid customer email address."}), 400
    if not isinstance(c_phone, str) or not PHONE_RE.match(c_phone.strip()):
        return jsonify({"error": "Please enter a valid 10 to 15 digit phone number."}), 400

    address = data.get("address")
    if not isinstance(address, dict):
        return jsonify({"error": "Shipping address is required."}), 400

    street = address.get("street")
    city = address.get("city")
    state = address.get("state")
    pincode = address.get("pincode")
    if not isinstance(street, str) or len(street.strip()) < 4:
        return jsonify({"error": "Street address must be at least 4 characters."}), 400
    if not isinstance(city, str) or len(city.strip()) < 2:
        return jsonify({"error": "City is required."}), 400
    if not isinstance(state, str) or len(state.strip()) < 2:
        return jsonify({"error": "State is required."}), 400
    if not isinstance(pincode, str) or not PINCODE_RE.match(pincode.strip()):
        return jsonify({"error": "Please enter a valid PIN code."}), 400

    raw_items = data.get("items")
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        return jsonify({"error": "Your shopping bag is empty."}), 400

    try:
        orders_col = get_orders_collection()
        products_col = get_products_collection()

        existing = orders_col.find_one({"requestId": request_id})
        if existing:
            return jsonify({
                "message": "Order already placed.",
                "duplicate": True,
                "order": _serialize_order(existing),
            }), 200

        resolved_items: list[dict[str, Any]] = []
        qty_by_product: dict[str, int] = {}
        total_amount = 0
        max_qty = _get_max_qty_per_item()

        for entry in raw_items:
            if not isinstance(entry, dict):
                return jsonify({"error": "Invalid cart item format."}), 400
            raw_pid = entry.get("productId") or entry.get("id")
            qty = entry.get("qty")
            size = entry.get("size", "One size")
            if not isinstance(raw_pid, str) or not raw_pid.strip():
                return jsonify({"error": "Each cart item must include a product id."}), 400
            if not isinstance(qty, int) or isinstance(qty, bool) or qty < 1 or qty > max_qty:
                return jsonify({"error": f"Item quantity must be an integer between 1 and {max_qty}."}), 400
            if not isinstance(size, str) or not size.strip():
                size = "One size"

            prod = _resolve_product(products_col, raw_pid.strip())
            if not prod:
                return jsonify({"error": f"Product '{raw_pid}' is not available in the store catalog."}), 404

            pid = prod["id"]
            qty_by_product[pid] = qty_by_product.get(pid, 0) + qty
            if qty_by_product[pid] > max_qty:
                return jsonify({"error": f"Maximum {max_qty} units per product allowed per order."}), 400

            dp = prod.get("discountPrice")
            unit_price = dp if dp is not None else prod.get("price", 0)
            total_amount += unit_price * qty

            resolved_items.append({
                "productId": pid,
                "name": prod.get("name", ""),
                "sku": prod.get("sku", ""),
                "price": unit_price,
                "qty": qty,
                "size": size.strip(),
                "finish": prod.get("finish", "Yellow gold"),
                "image": prod.get("image", ""),
            })

        reserved: list[tuple[str, int]] = []
        for pid, total_qty in qty_by_product.items():
            updated_prod = products_col.find_one_and_update(
                {"id": pid, "stockQuantity": {"$gte": total_qty}},
                {"$inc": {"stockQuantity": -total_qty}},
                return_document=ReturnDocument.AFTER,
            )
            if updated_prod is None:
                _rollback_reserved_stock(products_col, reserved)
                concurrent = orders_col.find_one({"requestId": request_id})
                if concurrent:
                    return jsonify({
                        "message": "Order already placed.",
                        "duplicate": True,
                        "order": _serialize_order(concurrent),
                    }), 200
                return jsonify({"error": f"Insufficient stock for product '{pid}'."}), 400

            new_qty = max(0, int(updated_prod.get("stockQuantity", 0)))
            products_col.update_one({"id": pid}, {"$set": {"inStock": new_qty > 0}})
            reserved.append((pid, total_qty))

        now = datetime.now(timezone.utc)
        order_doc = {
            "orderId": _generate_order_id(),
            "requestId": request_id,
            "customer": {
                "name": c_name.strip(),
                "email": c_email.strip().lower(),
                "phone": c_phone.strip(),
            },
            "address": {
                "street": street.strip(),
                "city": city.strip(),
                "state": state.strip(),
                "pincode": pincode.strip(),
            },
            "items": resolved_items,
            "totalAmount": total_amount,
            "paymentMethod": "COD",
            "paymentStatus": "PENDING",
            "orderStatus": "CONFIRMED",
            "createdAt": now,
            "updatedAt": now,
        }

        try:
            orders_col.insert_one(order_doc)
        except DuplicateKeyError:
            _rollback_reserved_stock(products_col, reserved)
            concurrent = orders_col.find_one({"requestId": request_id})
            if concurrent:
                return jsonify({
                    "message": "Order already placed.",
                    "duplicate": True,
                    "order": _serialize_order(concurrent),
                }), 200
            return jsonify({"error": "Duplicate order conflict. Please try again."}), 409
        except PyMongoError:
            _rollback_reserved_stock(products_col, reserved)
            return jsonify({"error": "Unable to save order. Please try again."}), 503

        return jsonify({
            "message": "Order placed successfully.",
            "order": _serialize_order(order_doc),
        }), 201
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


def _get_authenticated_user() -> tuple[dict[str, Any] | None, tuple[Response, int] | None]:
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


@orders_bp.route("/api/orders/my", methods=["GET"])
def list_my_orders() -> tuple[Response, int]:
    """Return orders belonging strictly to the currently logged-in customer."""
    user_doc, err_resp = _get_authenticated_user()
    if err_resp or user_doc is None:
        return err_resp  # type: ignore[return-value]

    user_email = (user_doc.get("email") or "").strip().lower()
    try:
        docs = list(
            get_orders_collection()
            .find({"customer.email": user_email})
            .sort([("createdAt", DESCENDING)])
        )
        items = [_serialize_order(d) for d in docs]
        return jsonify({"orders": items, "total": len(items)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@orders_bp.route("/api/orders/my/<order_id>", methods=["GET"])
def get_my_order_detail(order_id: str) -> tuple[Response, int]:
    """Return a single order only if it belongs to the currently logged-in customer."""
    user_doc, err_resp = _get_authenticated_user()
    if err_resp or user_doc is None:
        return err_resp  # type: ignore[return-value]

    user_email = (user_doc.get("email") or "").strip().lower()
    try:
        doc = get_orders_collection().find_one({"orderId": order_id, "customer.email": user_email})
        if not doc:
            return jsonify({"error": "Order not found."}), 404
        return jsonify({"order": _serialize_order(doc)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503
