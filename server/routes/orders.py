"""Customer Order Placement Blueprint for Alankar Jewellery."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from flask import Blueprint, Response, jsonify, request, session
from pymongo import DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

try:
    from db import get_orders_collection, get_products_collection, get_settings_collection, get_users_collection
    from rates_service import get_live_metal_rates, resolve_effective_price
except ImportError:
    from server.db import get_orders_collection, get_products_collection, get_settings_collection, get_users_collection
    from server.rates_service import get_live_metal_rates, resolve_effective_price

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
    expires_at = doc.get("expiresAt")
    out: dict[str, Any] = {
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
    if doc.get("razorpayOrderId"):
        out["razorpayOrderId"] = doc["razorpayOrderId"]
    if doc.get("razorpayPaymentId"):
        out["razorpayPaymentId"] = doc["razorpayPaymentId"]
    if doc.get("requiresRefund"):
        out["requiresRefund"] = True
    if doc.get("failureReason"):
        out["failureReason"] = doc["failureReason"]
    if expires_at is not None:
        out["expiresAt"] = expires_at.isoformat() if isinstance(expires_at, datetime) else expires_at
    return out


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


def _is_cod_enabled() -> bool:
    try:
        doc = get_settings_collection().find_one(
            {"settingsKey": "main"},
            {"_id": 0, "orders.codEnabled": 1},
        )
        if isinstance(doc, dict) and isinstance(doc.get("orders"), dict):
            val = doc["orders"].get("codEnabled")
            if isinstance(val, bool):
                return val
    except (PyMongoError, RuntimeError):
        pass
    return True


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
    if not _is_cod_enabled():
        return jsonify({"error": "Cash on Delivery (COD) is currently unavailable."}), 400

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
        _maybe_release_expired_pending_orders(orders_col, products_col)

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

            eff_price, eff_dp = resolve_effective_price(prod)
            unit_price = eff_dp if eff_dp is not None else eff_price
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


RAZORPAY_PENDING_TTL_MINUTES = 15
RAZORPAY_INITIATING_STALE_SECONDS = 120
EXPIRY_CLEANUP_INTERVAL_SECONDS = 30.0
_cleanup_lock = threading.Lock()
_last_expiry_cleanup_at: float = 0.0


def _get_razorpay_keys() -> tuple[str, str]:
    key_id = (os.environ.get("RAZORPAY_KEY_ID") or "").strip()
    key_secret = (os.environ.get("RAZORPAY_KEY_SECRET") or "").strip()
    return key_id, key_secret


def _razorpay_api_request(
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
    *,
    key_id: str,
    key_secret: str,
) -> dict[str, Any]:
    url = f"https://api.razorpay.com/v1{path}"
    token = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
    headers = {
        "Authorization": f"Basic {token}",
        "Content-Type": "application/json",
    }
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _release_reserved_stock_for_order(
    orders_col: Any,
    products_col: Any,
    order_doc: dict[str, Any],
    *,
    new_order_status: str,
    new_payment_status: str,
    failure_reason: str = "",
) -> dict[str, Any] | None:
    """Atomically transition a PENDING order to released and restore reserved stock once."""
    now = datetime.now(timezone.utc)
    update_fields: dict[str, Any] = {
        "orderStatus": new_order_status,
        "paymentStatus": new_payment_status,
        "stockReleased": True,
        "updatedAt": now,
    }
    if failure_reason:
        update_fields["failureReason"] = failure_reason

    updated = orders_col.find_one_and_update(
        {
            "_id": order_doc["_id"],
            "paymentStatus": "PENDING",
            "stockReleased": {"$ne": True},
        },
        {"$set": update_fields},
        return_document=ReturnDocument.AFTER,
    )
    if updated is None:
        return None

    qty_by_product: dict[str, int] = {}
    for item in updated.get("items") or []:
        if isinstance(item, dict) and isinstance(item.get("productId"), str):
            pid = item["productId"]
            qty = int(item.get("qty", 0))
            if qty > 0:
                qty_by_product[pid] = qty_by_product.get(pid, 0) + qty

    if qty_by_product:
        _rollback_reserved_stock(products_col, list(qty_by_product.items()))
    return updated


def _release_expired_pending_orders(orders_col: Any, products_col: Any) -> int:
    """Release stock for expired Razorpay PENDING_PAYMENT orders only after verifying unpaid status with Razorpay."""
    now = datetime.now(timezone.utc)

    # Clean up stale INITIATING placeholders left behind by crashed workers (no stock reserved).
    stale_cutoff = now - timedelta(seconds=RAZORPAY_INITIATING_STALE_SECONDS)
    orders_col.delete_many({
        "paymentMethod": "RAZORPAY",
        "orderStatus": "INITIATING",
        "stockReserved": False,
        "createdAt": {"$lte": stale_cutoff},
    })

    expired = list(orders_col.find({
        "paymentMethod": "RAZORPAY",
        "orderStatus": "PENDING_PAYMENT",
        "paymentStatus": "PENDING",
        "stockReleased": {"$ne": True},
        "expiresAt": {"$lte": now},
    }))
    if not expired:
        return 0

    key_id, key_secret = _get_razorpay_keys()
    released_count = 0

    for doc in expired:
        rz_order_id = doc.get("razorpayOrderId")
        if not isinstance(rz_order_id, str) or not rz_order_id.strip():
            # No Razorpay order was ever linked; safe to release if stock was reserved.
            if _release_reserved_stock_for_order(
                orders_col,
                products_col,
                doc,
                new_order_status="CANCELLED",
                new_payment_status="FAILED",
                failure_reason="Payment window expired before checkout initialization completed.",
            ) is not None:
                released_count += 1
            continue

        # Fail closed if Razorpay credentials are missing: never release stock without verifying.
        if not key_id or not key_secret:
            logger.warning("Skipping expiry stock release for %s: Razorpay keys unavailable.", rz_order_id)
            continue

        try:
            payments_resp = _razorpay_api_request(
                "GET",
                f"/orders/{rz_order_id}/payments",
                key_id=key_id,
                key_secret=key_secret,
            )
        except (urllib.error.URLError, ValueError, KeyError, RuntimeError):
            logger.warning("Skipping expiry stock release for %s: Razorpay status check failed.", rz_order_id)
            continue

        payment_items = payments_resp.get("items") if isinstance(payments_resp, dict) else None
        if not isinstance(payment_items, list):
            logger.warning("Skipping expiry stock release for %s: unexpected Razorpay payments payload.", rz_order_id)
            continue

        expected_paise = int(round(doc.get("totalAmount", 0) * 100))
        captured_payment = None
        has_inflight_payment = False

        for p in payment_items:
            if not isinstance(p, dict):
                continue
            p_status = str(p.get("status") or "").lower()
            if p_status == "captured":
                if p.get("amount") == expected_paise and str(p.get("currency") or "").upper() == "INR":
                    captured_payment = p
                    break
                has_inflight_payment = True
            elif p_status in ("authorized", "created"):
                has_inflight_payment = True

        if captured_payment is not None:
            cap_pid = str(captured_payment.get("id") or "")
            orders_col.find_one_and_update(
                {"_id": doc["_id"], "paymentStatus": "PENDING", "stockReleased": {"$ne": True}},
                {
                    "$set": {
                        "paymentStatus": "PAID",
                        "orderStatus": "CONFIRMED",
                        **({"razorpayPaymentId": cap_pid} if cap_pid else {}),
                        "paidAt": now,
                        "updatedAt": now,
                    }
                },
            )
            continue

        if has_inflight_payment:
            # Fail closed: authorized or in-flight payments could still be captured.
            continue

        if _release_reserved_stock_for_order(
            orders_col,
            products_col,
            doc,
            new_order_status="CANCELLED",
            new_payment_status="FAILED",
            failure_reason="Payment window expired.",
        ) is not None:
            released_count += 1

    return released_count


def _maybe_release_expired_pending_orders(
    orders_col: Any | None = None,
    products_col: Any | None = None,
    *,
    force: bool = False,
) -> int:
    """Throttled trigger for expired Razorpay reservation cleanup."""
    global _last_expiry_cleanup_at
    now_mono = time.monotonic()
    with _cleanup_lock:
        if not force and (now_mono - _last_expiry_cleanup_at) < EXPIRY_CLEANUP_INTERVAL_SECONDS:
            return 0
        _last_expiry_cleanup_at = now_mono

    try:
        o_col = orders_col if orders_col is not None else get_orders_collection()
        p_col = products_col if products_col is not None else get_products_collection()
        return _release_expired_pending_orders(o_col, p_col)
    except (PyMongoError, RuntimeError):
        return 0


def _validate_checkout_payload(
    data: Any,
    products_col: Any,
) -> tuple[dict[str, Any] | None, tuple[Response, int] | None]:
    if not isinstance(data, dict):
        return None, (jsonify({"error": "Invalid or malformed JSON payload."}), 400)

    request_id = data.get("requestId")
    if not isinstance(request_id, str) or len(request_id.strip()) < 8:
        return None, (jsonify({"error": "A valid checkout requestId is required."}), 400)
    request_id = request_id.strip()

    customer = data.get("customer")
    if not isinstance(customer, dict):
        return None, (jsonify({"error": "Customer details are required."}), 400)

    c_name = customer.get("name")
    c_email = customer.get("email")
    c_phone = customer.get("phone")
    if not isinstance(c_name, str) or len(c_name.strip()) < 2:
        return None, (jsonify({"error": "Customer full name must be at least 2 characters."}), 400)
    if not isinstance(c_email, str) or not EMAIL_RE.match(c_email.strip().lower()):
        return None, (jsonify({"error": "Please enter a valid customer email address."}), 400)
    if not isinstance(c_phone, str) or not PHONE_RE.match(c_phone.strip()):
        return None, (jsonify({"error": "Please enter a valid 10 to 15 digit phone number."}), 400)

    address = data.get("address")
    if not isinstance(address, dict):
        return None, (jsonify({"error": "Shipping address is required."}), 400)

    street = address.get("street")
    city = address.get("city")
    state = address.get("state")
    pincode = address.get("pincode")
    if not isinstance(street, str) or len(street.strip()) < 4:
        return None, (jsonify({"error": "Street address must be at least 4 characters."}), 400)
    if not isinstance(city, str) or len(city.strip()) < 2:
        return None, (jsonify({"error": "City is required."}), 400)
    if not isinstance(state, str) or len(state.strip()) < 2:
        return None, (jsonify({"error": "State is required."}), 400)
    if not isinstance(pincode, str) or not PINCODE_RE.match(pincode.strip()):
        return None, (jsonify({"error": "Please enter a valid PIN code."}), 400)

    raw_items = data.get("items")
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        return None, (jsonify({"error": "Your shopping bag is empty."}), 400)

    max_qty = _get_max_qty_per_item()
    resolved_items: list[dict[str, Any]] = []
    qty_by_product: dict[str, int] = {}
    total_amount = 0

    for entry in raw_items:
        if not isinstance(entry, dict):
            return None, (jsonify({"error": "Invalid cart item format."}), 400)
        raw_pid = entry.get("productId") or entry.get("id")
        qty = entry.get("qty")
        size = entry.get("size", "One size")
        if not isinstance(raw_pid, str) or not raw_pid.strip():
            return None, (jsonify({"error": "Each cart item must include a product id."}), 400)
        if not isinstance(qty, int) or isinstance(qty, bool) or qty < 1 or qty > max_qty:
            return None, (jsonify({"error": f"Item quantity must be an integer between 1 and {max_qty}."}), 400)
        if not isinstance(size, str) or not size.strip():
            size = "One size"

        prod = _resolve_product(products_col, raw_pid.strip())
        if not prod:
            return None, (jsonify({"error": f"Product '{raw_pid}' is not available in the store catalog."}), 404)

        pid = prod["id"]
        qty_by_product[pid] = qty_by_product.get(pid, 0) + qty
        if qty_by_product[pid] > max_qty:
            return None, (jsonify({"error": f"Maximum {max_qty} units per product allowed per order."}), 400)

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

    if total_amount <= 0:
        return None, (jsonify({"error": "Order total must be greater than zero for online payment."}), 400)

    return {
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
        "qtyByProduct": qty_by_product,
        "totalAmount": total_amount,
    }, None


@orders_bp.route("/api/orders/razorpay/create", methods=["POST"])
def create_razorpay_order() -> tuple[Response, int]:
    """Reserve stock atomically, create a Razorpay order, and persist a PENDING_PAYMENT record."""
    key_id, key_secret = _get_razorpay_keys()
    if not key_id or not key_secret:
        return jsonify({"error": "Online payment is currently unavailable."}), 503

    data = request.get_json(silent=True)
    try:
        orders_col = get_orders_collection()
        products_col = get_products_collection()
        _release_expired_pending_orders(orders_col, products_col)

        cleaned, err_resp = _validate_checkout_payload(data, products_col)
        if err_resp or cleaned is None:
            return err_resp  # type: ignore[return-value]

        def _existing_response(doc: dict[str, Any]) -> tuple[Response, int]:
            if doc.get("paymentStatus") == "PAID":
                return jsonify({
                    "message": "Order already paid.",
                    "duplicate": True,
                    "order": _serialize_order(doc),
                }), 200
            if (
                doc.get("paymentMethod") == "RAZORPAY"
                and doc.get("orderStatus") == "PENDING_PAYMENT"
                and not doc.get("stockReleased")
                and doc.get("razorpayOrderId")
            ):
                return jsonify({
                    "duplicate": True,
                    "razorpayOrderId": doc["razorpayOrderId"],
                    "amount": int(round(doc.get("totalAmount", 0) * 100)),
                    "currency": "INR",
                    "keyId": key_id,
                    "order": _serialize_order(doc),
                }), 200
            return jsonify({"error": "This checkout session is no longer active. Please refresh and try again."}), 409

        # Atomically claim requestId before reserving stock or calling Razorpay.
        now = datetime.now(timezone.utc)
        placeholder_id = None
        for _attempt in range(2):
            placeholder_doc = {
                "orderId": _generate_order_id(),
                "requestId": cleaned["requestId"],
                "customer": cleaned["customer"],
                "address": cleaned["address"],
                "items": cleaned["items"],
                "totalAmount": cleaned["totalAmount"],
                "paymentMethod": "RAZORPAY",
                "paymentStatus": "INITIATING",
                "orderStatus": "INITIATING",
                "stockReserved": False,
                "stockReleased": False,
                "createdAt": now,
                "updatedAt": now,
            }
            try:
                res = orders_col.insert_one(placeholder_doc)
                placeholder_id = res.inserted_id
                break
            except DuplicateKeyError:
                existing = orders_col.find_one({"requestId": cleaned["requestId"]})
                if existing is None:
                    # Rare orderId collision: retry with a new orderId.
                    continue
                if existing.get("orderStatus") == "INITIATING":
                    for _ in range(15):
                        time.sleep(0.1)
                        existing = orders_col.find_one({"requestId": cleaned["requestId"]})
                        if existing is None or existing.get("orderStatus") != "INITIATING":
                            break
                    if existing is None:
                        continue
                    if existing.get("orderStatus") == "INITIATING":
                        return jsonify({"error": "Checkout initiation is already in progress. Please wait and retry."}), 409
                return _existing_response(existing)

        if placeholder_id is None:
            return jsonify({"error": "Unable to claim checkout request. Please retry."}), 409

        reserved: list[tuple[str, int]] = []
        for pid, total_qty in cleaned["qtyByProduct"].items():
            updated_prod = products_col.find_one_and_update(
                {"id": pid, "stockQuantity": {"$gte": total_qty}},
                {"$inc": {"stockQuantity": -total_qty}},
                return_document=ReturnDocument.AFTER,
            )
            if updated_prod is None:
                _rollback_reserved_stock(products_col, reserved)
                orders_col.delete_one({"_id": placeholder_id, "orderStatus": "INITIATING"})
                return jsonify({"error": f"Insufficient stock for product '{pid}'."}), 400
            new_qty = max(0, int(updated_prod.get("stockQuantity", 0)))
            products_col.update_one({"id": pid}, {"$set": {"inStock": new_qty > 0}})
            reserved.append((pid, total_qty))

        amount_paise = int(round(cleaned["totalAmount"] * 100))
        try:
            rz_order = _razorpay_api_request(
                "POST",
                "/orders",
                {
                    "amount": amount_paise,
                    "currency": "INR",
                    "receipt": cleaned["requestId"][:40],
                },
                key_id=key_id,
                key_secret=key_secret,
            )
            rz_order_id = rz_order.get("id")
            if not isinstance(rz_order_id, str) or not rz_order_id:
                raise ValueError("Missing Razorpay order id")
        except (urllib.error.URLError, ValueError, KeyError, RuntimeError):
            _rollback_reserved_stock(products_col, reserved)
            orders_col.delete_one({"_id": placeholder_id, "orderStatus": "INITIATING"})
            return jsonify({"error": "Unable to initiate online payment. Please try again."}), 502

        done_at = datetime.now(timezone.utc)
        expires_at = done_at + timedelta(minutes=RAZORPAY_PENDING_TTL_MINUTES)
        try:
            final_doc = orders_col.find_one_and_update(
                {"_id": placeholder_id, "orderStatus": "INITIATING"},
                {
                    "$set": {
                        "razorpayOrderId": rz_order_id,
                        "paymentStatus": "PENDING",
                        "orderStatus": "PENDING_PAYMENT",
                        "stockReserved": True,
                        "stockReleased": False,
                        "expiresAt": expires_at,
                        "updatedAt": done_at,
                    }
                },
                return_document=ReturnDocument.AFTER,
            )
            if final_doc is None:
                raise PyMongoError("Placeholder disappeared during finalization")
        except PyMongoError:
            _rollback_reserved_stock(products_col, reserved)
            orders_col.delete_one({"_id": placeholder_id, "orderStatus": "INITIATING"})
            return jsonify({"error": "Unable to create pending payment record."}), 503

        return jsonify({
            "razorpayOrderId": rz_order_id,
            "amount": amount_paise,
            "currency": "INR",
            "keyId": key_id,
            "order": _serialize_order(final_doc),
        }), 201
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@orders_bp.route("/api/orders/razorpay/verify", methods=["POST"])
def verify_razorpay_payment() -> tuple[Response, int]:
    """Verify Razorpay HMAC signature and payment details server-side, then confirm order."""
    key_id, key_secret = _get_razorpay_keys()
    if not key_id or not key_secret:
        return jsonify({"error": "Online payment is currently unavailable."}), 503

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    rz_order_id = (data.get("razorpay_order_id") or "").strip() if isinstance(data.get("razorpay_order_id"), str) else ""
    rz_payment_id = (data.get("razorpay_payment_id") or "").strip() if isinstance(data.get("razorpay_payment_id"), str) else ""
    rz_signature = (data.get("razorpay_signature") or "").strip() if isinstance(data.get("razorpay_signature"), str) else ""
    if not rz_order_id or not rz_payment_id or not rz_signature:
        return jsonify({"error": "Missing Razorpay payment verification parameters."}), 400

    expected_sig = hmac.new(
        key_secret.encode("utf-8"),
        f"{rz_order_id}|{rz_payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected_sig, rz_signature):
        return jsonify({"error": "Invalid payment signature."}), 400

    try:
        orders_col = get_orders_collection()
        order = orders_col.find_one({"razorpayOrderId": rz_order_id})
        if not order:
            return jsonify({"error": "Pending order not found."}), 404

        if order.get("paymentStatus") == "PAID":
            return jsonify({
                "message": "Payment already verified.",
                "duplicate": True,
                "order": _serialize_order(order),
            }), 200

        try:
            payment = _razorpay_api_request(
                "GET",
                f"/payments/{rz_payment_id}",
                key_id=key_id,
                key_secret=key_secret,
            )
        except (urllib.error.URLError, ValueError, RuntimeError):
            return jsonify({"error": "Unable to verify payment with Razorpay."}), 502

        expected_paise = int(round(order.get("totalAmount", 0) * 100))
        if (
            payment.get("order_id") != rz_order_id
            or payment.get("amount") != expected_paise
            or str(payment.get("currency") or "").upper() != "INR"
            or payment.get("status") != "captured"
        ):
            return jsonify({"error": "Payment amount, currency, or capture status mismatch."}), 400

        now = datetime.now(timezone.utc)
        updated = orders_col.find_one_and_update(
            {"_id": order["_id"], "paymentStatus": "PENDING", "stockReleased": {"$ne": True}},
            {
                "$set": {
                    "paymentStatus": "PAID",
                    "orderStatus": "CONFIRMED",
                    "razorpayPaymentId": rz_payment_id,
                    "paidAt": now,
                    "updatedAt": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is not None:
            return jsonify({
                "message": "Payment verified and order confirmed.",
                "order": _serialize_order(updated),
            }), 200

        current = orders_col.find_one({"_id": order["_id"]}) or order
        if current.get("paymentStatus") == "PAID":
            return jsonify({
                "message": "Payment already verified.",
                "duplicate": True,
                "order": _serialize_order(current),
            }), 200

        conflict_doc = orders_col.find_one_and_update(
            {"_id": order["_id"], "orderStatus": {"$ne": "CONFIRMED"}},
            {
                "$set": {
                    "paymentStatus": "PAID_STOCK_CONFLICT",
                    "orderStatus": "MANUAL_REVIEW",
                    "requiresRefund": True,
                    "razorpayPaymentId": rz_payment_id,
                    "paidAt": now,
                    "updatedAt": now,
                    "failureReason": "Payment captured after reserved stock was released; manual review or refund required.",
                }
            },
            return_document=ReturnDocument.AFTER,
        ) or current
        return jsonify({
            "error": "Payment was captured after your reservation expired or was cancelled. Our team will review or refund this payment.",
            "stockConflict": True,
            "order": _serialize_order(conflict_doc),
        }), 409
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@orders_bp.route("/api/orders/razorpay/cancel", methods=["POST"])
def cancel_razorpay_order() -> tuple[Response, int]:
    """Cancel an unpaid pending Razorpay order and release its reserved stock."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid or malformed JSON payload."}), 400

    rz_order_id = (data.get("razorpayOrderId") or "").strip() if isinstance(data.get("razorpayOrderId"), str) else ""
    request_id = (data.get("requestId") or "").strip() if isinstance(data.get("requestId"), str) else ""
    if not rz_order_id and not request_id:
        return jsonify({"error": "razorpayOrderId or requestId is required."}), 400

    try:
        orders_col = get_orders_collection()
        products_col = get_products_collection()
        query = {"razorpayOrderId": rz_order_id} if rz_order_id else {"requestId": request_id}
        order = orders_col.find_one(query)
        if not order:
            return jsonify({"error": "Order not found."}), 404
        if order.get("paymentStatus") in ("PAID", "PAID_STOCK_CONFLICT"):
            return jsonify({"error": "Paid orders cannot be cancelled."}), 409

        released = _release_reserved_stock_for_order(
            orders_col,
            products_col,
            order,
            new_order_status="CANCELLED",
            new_payment_status="FAILED",
            failure_reason="Cancelled by customer.",
        )
        final_doc = released or orders_col.find_one({"_id": order["_id"]}) or order
        return jsonify({
            "ok": True,
            "message": "Pending payment cancelled.",
            "order": _serialize_order(final_doc),
        }), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503


@orders_bp.route("/api/orders/razorpay/webhook", methods=["POST"])
def razorpay_webhook() -> tuple[Response, int]:
    """Handle Razorpay payment.captured, order.paid, and payment.failed webhooks idempotently."""
    webhook_secret = (os.environ.get("RAZORPAY_WEBHOOK_SECRET") or "").strip()
    if not webhook_secret:
        return jsonify({"error": "Webhook secret not configured."}), 503

    raw_body = request.get_data()
    sig = (request.headers.get("X-Razorpay-Signature") or "").strip()
    expected = hmac.new(
        webhook_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    if not sig or not hmac.compare_digest(expected, sig):
        return jsonify({"error": "Invalid webhook signature."}), 400

    try:
        event_data = json.loads(raw_body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return jsonify({"error": "Malformed webhook JSON."}), 400

    event = event_data.get("event")
    payload = event_data.get("payload") or {}
    payment_entity = ((payload.get("payment") or {}).get("entity") or {}) if isinstance(payload, dict) else {}
    order_entity = ((payload.get("order") or {}).get("entity") or {}) if isinstance(payload, dict) else {}
    rz_order_id = payment_entity.get("order_id") or order_entity.get("id") or ""
    rz_payment_id = payment_entity.get("id") or ""

    if not isinstance(rz_order_id, str) or not rz_order_id:
        return jsonify({"ok": True, "ignored": True}), 200

    try:
        orders_col = get_orders_collection()
        products_col = get_products_collection()
        order = orders_col.find_one({"razorpayOrderId": rz_order_id})
        if not order:
            return jsonify({"ok": True, "ignored": True}), 200

        if event in ("payment.captured", "order.paid"):
            if order.get("paymentStatus") == "PAID":
                return jsonify({"ok": True, "duplicate": True}), 200
            expected_paise = int(round(order.get("totalAmount", 0) * 100))
            amt = payment_entity.get("amount") or order_entity.get("amount_paid")
            curr = payment_entity.get("currency") or order_entity.get("currency") or "INR"
            if amt is not None and (amt != expected_paise or str(curr).upper() != "INR"):
                return jsonify({"error": "Webhook amount or currency mismatch."}), 400

            now = datetime.now(timezone.utc)
            updated = orders_col.find_one_and_update(
                {"_id": order["_id"], "paymentStatus": "PENDING", "stockReleased": {"$ne": True}},
                {
                    "$set": {
                        "paymentStatus": "PAID",
                        "orderStatus": "CONFIRMED",
                        **({"razorpayPaymentId": rz_payment_id} if rz_payment_id else {}),
                        "paidAt": now,
                        "updatedAt": now,
                    }
                },
                return_document=ReturnDocument.AFTER,
            )
            if updated is not None:
                return jsonify({"ok": True, "processed": event}), 200

            current = orders_col.find_one({"_id": order["_id"]}) or order
            if current.get("paymentStatus") == "PAID":
                return jsonify({"ok": True, "duplicate": True}), 200

            orders_col.find_one_and_update(
                {"_id": order["_id"], "orderStatus": {"$ne": "CONFIRMED"}},
                {
                    "$set": {
                        "paymentStatus": "PAID_STOCK_CONFLICT",
                        "orderStatus": "MANUAL_REVIEW",
                        "requiresRefund": True,
                        **({"razorpayPaymentId": rz_payment_id} if rz_payment_id else {}),
                        "paidAt": now,
                        "updatedAt": now,
                        "failureReason": "Payment captured after reserved stock was released; manual review or refund required.",
                    }
                },
            )
            return jsonify({"ok": True, "stockConflict": True, "processed": event}), 200

        if event == "payment.failed":
            # Never release stock or revert if the order is already PAID or in stock conflict
            if order.get("paymentStatus") in ("PAID", "PAID_STOCK_CONFLICT"):
                return jsonify({"ok": True, "ignored": "already_paid"}), 200
            _release_reserved_stock_for_order(
                orders_col,
                products_col,
                order,
                new_order_status="CANCELLED",
                new_payment_status="FAILED",
                failure_reason=str(payment_entity.get("error_description") or "Payment failed."),
            )
            return jsonify({"ok": True, "processed": "payment.failed"}), 200

        return jsonify({"ok": True, "ignored": event}), 200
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

