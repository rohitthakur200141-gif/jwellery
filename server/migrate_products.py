"""Idempotent migration script to seed the 6 legacy storefront products into MongoDB.

Usage:
    python server/migrate_products.py --initial-stock 10 [--dry-run]
"""

from __future__ import annotations

import argparse
import secrets
import string
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from db import get_products_collection
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from db import get_products_collection

CATEGORY_SKU_PREFIX = {
    "rings": "RG",
    "necklaces": "NK",
    "earrings": "ER",
    "bracelets": "BR",
}

LEGACY_STOREFRONT_PRODUCTS: list[dict[str, Any]] = [
    {
        "id": "solene",
        "name": "Solène",
        "category": "rings",
        "price": 48500,
        "image": "assets/ring.webp",
        "material": "Sculptural gold · Pear-cut diamond",
        "tag": "The signature",
        "gem": "diamond",
        "description": (
            "A fluid silhouette in warm yellow gold, meeting a single pear-shaped "
            "point of light. Bold enough to stand alone. Effortless enough for every day."
        ),
        "finish": "Yellow gold",
        "detail": "Sculptural diamond ring",
        "sizes": ["10", "12", "14", "16", "18"],
        "high": False,
    },
    {
        "id": "verdant",
        "name": "Verdant",
        "category": "necklaces",
        "price": 62500,
        "image": "assets/necklace.webp",
        "material": "Emerald pendant · Diamond halo",
        "tag": "A touch of colour",
        "gem": "emerald",
        "description": (
            "A deep green centre, framed by a delicate constellation of light. "
            "The Verdant pendant brings a little colour to the pieces you never want to take off."
        ),
        "finish": "Yellow gold",
        "detail": "Emerald halo pendant",
        "sizes": ["One size"],
        "high": False,
    },
    {
        "id": "lumiere",
        "name": "Lumière",
        "category": "earrings",
        "price": 38900,
        "image": "assets/earrings.webp",
        "material": "Sculptural drops · Gold & diamond",
        "tag": "After hours, and always",
        "gem": "diamond",
        "description": (
            "Soft curves, warm gold and a shimmer that moves with you. "
            "Sculptural drops that make the simplest moments feel a little more dressed up."
        ),
        "finish": "Yellow gold",
        "detail": "Diamond drop earrings",
        "sizes": ["One size"],
        "high": False,
    },
    {
        "id": "ÉÉternelle",
        "name": "ÉÉternelle",
        "category": "rings",
        "price": 285000,
        "image": "assets/diamond-campaign.webp",
        "material": "Platinum · Emerald-cut diamond",
        "tag": "High jewellery",
        "gem": "diamond",
        "high": True,
        "description": (
            "Architectural lines. a mesmerising hall of light. An emerald-cut diamond "
            "takes centre stage in a sculptural platinum setting, designed to hold a moment forever."
        ),
        "finish": "Platinum",
        "detail": "Emerald-cut diamond solitaire",
        "sizes": ["10", "12", "14", "16", "18"],
    },
    {
        "id": "celeste",
        "name": "Céleste",
        "category": "necklaces",
        "price": 425000,
        "image": "assets/diamond-necklace.webp",
        "material": "Platinum · Diamond rivière",
        "tag": "The diamond salon",
        "gem": "diamond",
        "high": True,
        "description": (
            "A luminous procession of pear and marquise silhouettes, following the neckline "
            "like a constellation. An expressive diamond rivière imagined for your most extraordinary evenings."
        ),
        "finish": "Platinum",
        "detail": "Diamond rivière necklace",
        "sizes": ["One size"],
    },
    {
        "id": "infinite",
        "name": "Infinite",
        "category": "bracelets",
        "price": 185000,
        "image": "assets/diamond-bracelet.webp",
        "material": "Platinum · Diamond tennis bracelet",
        "tag": "Endless light",
        "gem": "diamond",
        "high": True,
        "description": (
            "A continuous ribbon of light, brought together in a delicate platinum setting. "
            "Beautiful on its own. Unforgettable alongside the pieces that tell your story."
        ),
        "finish": "Platinum",
        "detail": "Diamond tennis bracelet",
        "sizes": ["One size"],
    },
]


def _generate_unique_sku(col: Any, category: str) -> str:
    prefix = CATEGORY_SKU_PREFIX.get(category, "JW")
    alphabet = string.ascii_uppercase + string.digits
    for _ in range(20):
        suffix = "".join(secrets.choice(alphabet) for _ in range(4))
        candidate = f"{prefix}-{suffix}"
        if not col.find_one({"sku": candidate}, {"_id": 1}):
            return candidate
    return f"{prefix}-{secrets.token_hex(3).upper()}"


def migrate_legacy_products(
    col: Any,
    *,
    initial_stock: int,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Insert missing legacy products without overwriting any existing MongoDB records."""
    if isinstance(initial_stock, bool) or not isinstance(initial_stock, int) or initial_stock < 0:
        raise ValueError("initial_stock must be a non-negative integer.")

    inserted: list[str] = []
    skipped: list[str] = []
    now = datetime.now(timezone.utc)

    for item in LEGACY_STOREFRONT_PRODUCTS:
        pid = item["id"]
        if col.find_one({"id": pid}, {"_id": 1}):
            skipped.append(pid)
            continue

        doc = {
            "id": pid,
            "name": item["name"],
            "sku": _generate_unique_sku(col, item["category"]),
            "category": item["category"],
            "price": item["price"],
            "discountPrice": None,
            "image": item["image"],
            "material": item["material"],
            "tag": item["tag"],
            "gem": item["gem"],
            "finish": item["finish"],
            "detail": item["detail"],
            "sizes": list(item["sizes"]),
            "high": bool(item.get("high", False)),
            "description": item["description"],
            "stockQuantity": initial_stock,
            "inStock": initial_stock > 0,
            "featured": True,
            "createdAt": now,
            "updatedAt": now,
        }
        if not dry_run:
            col.insert_one(doc)
        inserted.append(pid)

    return {
        "dryRun": dry_run,
        "initialStock": initial_stock,
        "inserted": inserted,
        "skipped": skipped,
        "insertedCount": len(inserted),
        "skippedCount": len(skipped),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate legacy storefront products into MongoDB.")
    parser.add_argument(
        "--initial-stock",
        type=int,
        required=True,
        help="Explicit initial stockQuantity for newly migrated products (non-negative integer).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview which products would be inserted or skipped without writing to MongoDB.",
    )
    args = parser.parse_args()

    col = get_products_collection()
    result = migrate_legacy_products(col, initial_stock=args.initial_stock, dry_run=args.dry_run)
    print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
