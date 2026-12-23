"""Shared live gold/silver rate caching and dynamic product price resolution."""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any

from pymongo.errors import PyMongoError

try:
    from db import get_db
except ImportError:
    from server.db import get_db

TROY_OUNCE_GRAMS = 31.1034768
RATE_CACHE_TTL_SECONDS = 600.0  # 10 minutes
VALID_PRICING_MODES = ("fixed", "live_metal")
VALID_METAL_TYPES = ("gold24", "gold22", "gold18", "gold9", "silver")

_rates_lock = threading.Lock()
_cached_rates_payload: dict[str, Any] | None = None
_cached_rates_monotonic: float = 0.0


def _fetch_goldapi_metal(symbol: str, api_key: str) -> dict[str, Any]:
    req = urllib.request.Request(
        f"https://www.goldapi.io/api/{symbol}/INR",
        headers={"x-access-token": api_key, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _compute_rates_from_goldapi(api_key: str) -> dict[str, Any]:
    xau = _fetch_goldapi_metal("XAU", api_key)
    xag = _fetch_goldapi_metal("XAG", api_key)
    gold24 = round(xau.get("price_gram_24k") or (xau["price"] / TROY_OUNCE_GRAMS))
    gold22 = round(xau.get("price_gram_22k") or (gold24 * 0.916))
    gold18 = round(xau.get("price_gram_18k") or (gold24 * 0.75))
    gold9 = round(gold24 * 0.375)
    silver = round(xag.get("price_gram_24k") or (xag["price"] / TROY_OUNCE_GRAMS))
    return {
        "source": "goldapi.io",
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "rates": {
            "gold24": gold24,
            "gold22": gold22,
            "gold18": gold18,
            "gold9": gold9,
            "silver": silver,
        },
    }


def _read_db_cached_rates() -> dict[str, Any] | None:
    try:
        doc = get_db()["metal_rates_cache"].find_one({"cacheKey": "main"}, {"_id": 0})
        if isinstance(doc, dict) and isinstance(doc.get("rates"), dict):
            return {
                "source": str(doc.get("source") or "cache"),
                "updatedAt": str(doc.get("updatedAt") or ""),
                "rates": dict(doc["rates"]),
            }
    except (PyMongoError, RuntimeError):
        pass
    return None


def _write_db_cached_rates(payload: dict[str, Any]) -> None:
    try:
        get_db()["metal_rates_cache"].update_one(
            {"cacheKey": "main"},
            {
                "$set": {
                    "cacheKey": "main",
                    "source": payload.get("source", "goldapi.io"),
                    "updatedAt": payload.get("updatedAt", ""),
                    "rates": payload.get("rates", {}),
                    "cachedAt": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )
    except (PyMongoError, RuntimeError):
        pass


def get_live_metal_rates(*, force_refresh: bool = False) -> dict[str, Any] | None:
    """Return cached or freshly fetched live INR bullion rates per gram, or None if unavailable."""
    global _cached_rates_payload, _cached_rates_monotonic

    now_mono = time.monotonic()
    with _rates_lock:
        if (
            not force_refresh
            and _cached_rates_payload is not None
            and (now_mono - _cached_rates_monotonic) < RATE_CACHE_TTL_SECONDS
        ):
            return _cached_rates_payload

    api_key = (os.environ.get("GOLDAPI_KEY") or "").strip()
    if api_key:
        try:
            fresh = _compute_rates_from_goldapi(api_key)
            with _rates_lock:
                _cached_rates_payload = fresh
                _cached_rates_monotonic = time.monotonic()
            _write_db_cached_rates(fresh)
            return fresh
        except (urllib.error.URLError, KeyError, ValueError, TypeError):
            pass

    with _rates_lock:
        if _cached_rates_payload is not None:
            return _cached_rates_payload

    db_cached = _read_db_cached_rates()
    if db_cached is not None:
        with _rates_lock:
            _cached_rates_payload = db_cached
            _cached_rates_monotonic = time.monotonic()
        return db_cached

    return None


def resolve_effective_price(
    product_doc: dict[str, Any],
    rates_map: dict[str, Any] | None = None,
) -> tuple[int | float, int | float | None]:
    """Return (price, discountPrice) using live metal rates for live_metal products."""
    mode = product_doc.get("pricingMode", "fixed")
    if mode == "live_metal":
        metal_type = product_doc.get("metalType", "")
        weight = product_doc.get("weightGrams", 0)
        making = product_doc.get("makingCharge", 0) or 0
        stone = product_doc.get("stoneCharge", 0) or 0
        if (
            metal_type in VALID_METAL_TYPES
            and isinstance(weight, (int, float))
            and not isinstance(weight, bool)
            and weight > 0
        ):
            if rates_map is None:
                payload = get_live_metal_rates()
                rates_map = payload.get("rates") if isinstance(payload, dict) else None
            rate_val = rates_map.get(metal_type) if isinstance(rates_map, dict) else None
            if isinstance(rate_val, (int, float)) and not isinstance(rate_val, bool) and rate_val > 0:
                live_price = int(round((float(weight) * float(rate_val)) + float(making) + float(stone)))
                return max(0, live_price), None
        return int(round(float(product_doc.get("price") or 0))), None

    return product_doc.get("price", 0), product_doc.get("discountPrice")
