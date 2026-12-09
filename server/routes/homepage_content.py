"""Simplified Homepage Content Manager defaults, validation, and public read-only API."""

from __future__ import annotations

import copy
import re
from datetime import datetime, timezone
from typing import Any

from flask import Blueprint, Response, jsonify
from pymongo.errors import PyMongoError

try:
    from db import get_homepage_content_collection
except ImportError:
    from server.db import get_homepage_content_collection

homepage_content_bp = Blueprint(
    "homepage_content",
    __name__,
    url_prefix="/api/homepage-content",
)

VALID_HOMEPAGE_SECTION_KEYS = (
    "hero_banner",
    "weave_of_the_month",
    "seasonal_highlight",
)

SAFE_IMAGE_RE = re.compile(
    r"^(/uploads/jewellery/[a-f0-9]{32}\.(webp|png|jpg|jpeg)|/?(assets|images)/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*)$"
)
SAFE_VIDEO_RE = re.compile(
    r"^(/uploads/videos/[a-f0-9]{32}\.(mp4|webm)|/?assets/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*\.(mp4|webm))$"
)
SAFE_HTML_LINK_RE = re.compile(r"^[A-Za-z0-9_-]+\.html(?:[?#].*)?$")

DEFAULT_HOMEPAGE_SECTIONS: dict[str, dict[str, Any]] = {
    "hero_banner": {
        "sectionKey": "hero_banner",
        "enabled": True,
        "backgroundVideoEnabled": True,
        "backgroundVideoUrl": "assets/alankar-showroom.mp4",
        "slides": [
            {
                "image": "assets/alankar-showroom.webp",
                "heading": "More Than Jewellery.",
                "subtitle": "A story in every jewel.",
                "buttonLabel": "Explore collections",
                "buttonUrl": "#signature",
                "enabled": True,
                "order": 1,
            }
        ],
    },
    "weave_of_the_month": {
        "sectionKey": "weave_of_the_month",
        "enabled": True,
        "image": "assets/hero.webp",
        "weaveName": "A different kind of precious",
        "heading": "Some things don't need an occasion.",
        "description": (
            "We imagine jewellery as part of your life, never apart from it. "
            "Pieces with presence, without pretence. To reach for today, and love just as much tomorrow."
        ),
        "buttonLabel": "Find a piece that's you",
        "buttonUrl": "#finder",
    },
    "seasonal_highlight": {
        "sectionKey": "seasonal_highlight",
        "enabled": True,
        "image": "assets/ring.webp",
        "title": "A new shape of forever.",
        "description": (
            "Fluid gold. A single point of light. "
            "The Solène ring says everything, without saying a word."
        ),
        "buttonLabel": "Meet Solène",
        "buttonUrl": "#signature",
    },
}


def _is_valid_image_path(raw: Any) -> bool:
    if not isinstance(raw, str):
        return False
    val = raw.strip()
    if not val or ".." in val or "\\" in val or len(val) > 300:
        return False
    return bool(SAFE_IMAGE_RE.fullmatch(val))


def _is_valid_video_path(raw: Any) -> bool:
    if not isinstance(raw, str):
        return False
    val = raw.strip()
    if not val or ".." in val or "\\" in val or len(val) > 300:
        return False
    return bool(SAFE_VIDEO_RE.fullmatch(val))


def _is_valid_destination_url(raw: Any) -> bool:
    if not isinstance(raw, str):
        return False
    val = raw.strip()
    if not val or ".." in val or "\\" in val or len(val) > 300:
        return False
    lower = val.lower()
    if lower.startswith(("javascript:", "data:", "vbscript:")):
        return False
    if val.startswith("#"):
        return len(val) > 1 and not any(ch.isspace() for ch in val)
    if val.startswith("/") and not val.startswith("//"):
        return not any(ch.isspace() for ch in val)
    if SAFE_HTML_LINK_RE.fullmatch(val):
        return True
    if lower.startswith(("http://", "https://")):
        return not any(ch.isspace() for ch in val)
    return False


def _clean_str(val: Any, field: str, *, min_len: int = 1, max_len: int = 400) -> tuple[str | None, str | None]:
    if not isinstance(val, str):
        return None, f"Field '{field}' must be a string."
    cleaned = val.strip()
    if len(cleaned) < min_len:
        return None, f"Field '{field}' cannot be empty."
    if len(cleaned) > max_len:
        return None, f"Field '{field}' exceeds maximum length of {max_len} characters."
    return cleaned, None


def merge_homepage_section(section_key: str, doc: dict[str, Any] | None) -> dict[str, Any]:
    """Merge a stored MongoDB homepage_content document with safe defaults."""
    base = copy.deepcopy(DEFAULT_HOMEPAGE_SECTIONS[section_key])
    if not doc:
        base["updatedAt"] = None
        return base

    if isinstance(doc.get("enabled"), bool):
        base["enabled"] = doc["enabled"]

    if section_key == "hero_banner":
        if isinstance(doc.get("backgroundVideoEnabled"), bool):
            base["backgroundVideoEnabled"] = doc["backgroundVideoEnabled"]
        if isinstance(doc.get("backgroundVideoUrl"), str) and doc["backgroundVideoUrl"].strip():
            base["backgroundVideoUrl"] = doc["backgroundVideoUrl"].strip()
        if isinstance(doc.get("slides"), list):
            slides = []
            for idx, item in enumerate(doc["slides"][:3], start=1):
                if not isinstance(item, dict):
                    continue
                slides.append({
                    "image": item.get("image") or base["slides"][0]["image"],
                    "heading": item.get("heading") or base["slides"][0]["heading"],
                    "subtitle": item.get("subtitle") if isinstance(item.get("subtitle"), str) else "",
                    "buttonLabel": item.get("buttonLabel") or base["slides"][0]["buttonLabel"],
                    "buttonUrl": item.get("buttonUrl") or base["slides"][0]["buttonUrl"],
                    "enabled": bool(item.get("enabled", True)),
                    "order": int(item.get("order")) if isinstance(item.get("order"), int) and not isinstance(item.get("order"), bool) else idx,
                })
            slides.sort(key=lambda s: s["order"])
            base["slides"] = slides
    else:
        for key in base:
            if key in ("sectionKey", "enabled"):
                continue
            if key in doc and isinstance(doc[key], str) and doc[key].strip():
                base[key] = doc[key].strip()

    updated_at = doc.get("updatedAt")
    base["updatedAt"] = updated_at.isoformat() if isinstance(updated_at, datetime) else updated_at
    return base


def get_merged_homepage_content(col: Any) -> dict[str, dict[str, Any]]:
    """Return all three simplified homepage content sections merged with defaults."""
    docs_by_key = {
        doc.get("sectionKey"): doc
        for doc in col.find({"sectionKey": {"$in": list(VALID_HOMEPAGE_SECTION_KEYS)}})
        if doc.get("sectionKey") in VALID_HOMEPAGE_SECTION_KEYS
    }
    return {
        key: merge_homepage_section(key, docs_by_key.get(key))
        for key in VALID_HOMEPAGE_SECTION_KEYS
    }


def validate_homepage_section_update(
    section_key: str,
    payload: dict[str, Any],
    *,
    existing_doc: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Validate an incoming PUT payload for one of the three homepage sections."""
    current = merge_homepage_section(section_key, existing_doc)
    current.pop("updatedAt", None)

    enabled = current["enabled"]
    if "enabled" in payload:
        if not isinstance(payload["enabled"], bool):
            return None, "Field 'enabled' must be a boolean."
        enabled = payload["enabled"]

    if section_key == "hero_banner":
        allowed = {"enabled", "backgroundVideoEnabled", "backgroundVideoUrl", "slides"}
        disallowed = sorted(k for k in payload if k not in allowed)
        if disallowed:
            return None, f"Unsupported fields for hero_banner: {', '.join(disallowed)}."

        bg_video_enabled = current["backgroundVideoEnabled"]
        if "backgroundVideoEnabled" in payload:
            if not isinstance(payload["backgroundVideoEnabled"], bool):
                return None, "Field 'backgroundVideoEnabled' must be a boolean."
            bg_video_enabled = payload["backgroundVideoEnabled"]

        bg_video_url = current["backgroundVideoUrl"]
        if "backgroundVideoUrl" in payload:
            if not _is_valid_video_path(payload["backgroundVideoUrl"]):
                return None, "Invalid background video path. Allowed: assets/*.mp4|webm or /uploads/videos/*.mp4|webm."
            bg_video_url = payload["backgroundVideoUrl"].strip()

        raw_slides = payload.get("slides", current["slides"])
        if not isinstance(raw_slides, list):
            return None, "Field 'slides' must be an array."
        if len(raw_slides) > 3:
            return None, "Hero Banner supports a maximum of 3 slides."

        cleaned_slides: list[dict[str, Any]] = []
        for idx, slide in enumerate(raw_slides, start=1):
            if not isinstance(slide, dict):
                return None, f"Slide {idx} must be an object."
            img = slide.get("image")
            if not _is_valid_image_path(img):
                return None, f"Slide {idx} has an invalid image path."
            heading, err = _clean_str(slide.get("heading"), f"slides[{idx}].heading", min_len=1, max_len=160)
            if err or heading is None:
                return None, err
            subtitle, err = _clean_str(slide.get("subtitle", ""), f"slides[{idx}].subtitle", min_len=0, max_len=240)
            if err or subtitle is None:
                return None, err
            btn_label, err = _clean_str(slide.get("buttonLabel"), f"slides[{idx}].buttonLabel", min_len=1, max_len=60)
            if err or btn_label is None:
                return None, err
            btn_url = slide.get("buttonUrl")
            if not _is_valid_destination_url(btn_url):
                return None, f"Slide {idx} has an invalid destination URL."
            slide_enabled = slide.get("enabled", True)
            if not isinstance(slide_enabled, bool):
                return None, f"Slide {idx} 'enabled' must be a boolean."
            order = slide.get("order", idx)
            if isinstance(order, bool) or not isinstance(order, int) or order < 1 or order > 10:
                return None, f"Slide {idx} 'order' must be an integer between 1 and 10."

            cleaned_slides.append({
                "image": img.strip(),
                "heading": heading,
                "subtitle": subtitle,
                "buttonLabel": btn_label,
                "buttonUrl": btn_url.strip(),
                "enabled": slide_enabled,
                "order": order,
            })

        cleaned_slides.sort(key=lambda s: s["order"])
        return {
            "enabled": enabled,
            "backgroundVideoEnabled": bg_video_enabled,
            "backgroundVideoUrl": bg_video_url,
            "slides": cleaned_slides,
        }, None

    if section_key == "weave_of_the_month":
        allowed = {"enabled", "image", "weaveName", "heading", "description", "buttonLabel", "buttonUrl"}
        disallowed = sorted(k for k in payload if k not in allowed)
        if disallowed:
            return None, f"Unsupported fields for weave_of_the_month: {', '.join(disallowed)}."

        merged = {k: payload.get(k, current[k]) for k in allowed if k != "enabled"}
        if not _is_valid_image_path(merged["image"]):
            return None, "Invalid image path for weave_of_the_month."
        weave_name, err = _clean_str(merged["weaveName"], "weaveName", min_len=1, max_len=100)
        if err or weave_name is None:
            return None, err
        heading, err = _clean_str(merged["heading"], "heading", min_len=1, max_len=160)
        if err or heading is None:
            return None, err
        desc, err = _clean_str(merged["description"], "description", min_len=1, max_len=500)
        if err or desc is None:
            return None, err
        btn_label, err = _clean_str(merged["buttonLabel"], "buttonLabel", min_len=1, max_len=60)
        if err or btn_label is None:
            return None, err
        if not _is_valid_destination_url(merged["buttonUrl"]):
            return None, "Invalid destination URL for weave_of_the_month."

        return {
            "enabled": enabled,
            "image": merged["image"].strip(),
            "weaveName": weave_name,
            "heading": heading,
            "description": desc,
            "buttonLabel": btn_label,
            "buttonUrl": merged["buttonUrl"].strip(),
        }, None

    if section_key == "seasonal_highlight":
        allowed = {"enabled", "image", "title", "description", "buttonLabel", "buttonUrl"}
        disallowed = sorted(k for k in payload if k not in allowed)
        if disallowed:
            return None, f"Unsupported fields for seasonal_highlight: {', '.join(disallowed)}."

        merged = {k: payload.get(k, current[k]) for k in allowed if k != "enabled"}
        if not _is_valid_image_path(merged["image"]):
            return None, "Invalid image path for seasonal_highlight."
        title, err = _clean_str(merged["title"], "title", min_len=1, max_len=160)
        if err or title is None:
            return None, err
        desc, err = _clean_str(merged["description"], "description", min_len=1, max_len=500)
        if err or desc is None:
            return None, err
        btn_label, err = _clean_str(merged["buttonLabel"], "buttonLabel", min_len=1, max_len=60)
        if err or btn_label is None:
            return None, err
        if not _is_valid_destination_url(merged["buttonUrl"]):
            return None, "Invalid destination URL for seasonal_highlight."

        return {
            "enabled": enabled,
            "image": merged["image"].strip(),
            "title": title,
            "description": desc,
            "buttonLabel": btn_label,
            "buttonUrl": merged["buttonUrl"].strip(),
        }, None

    return None, "Invalid section key."


@homepage_content_bp.route("", methods=["GET"])
def get_public_homepage_content() -> tuple[Response, int]:
    """Return all three simplified homepage content sections merged with defaults."""
    try:
        col = get_homepage_content_collection()
        return jsonify({"sections": get_merged_homepage_content(col)}), 200
    except (PyMongoError, RuntimeError):
        return jsonify({"error": "Database connection unavailable."}), 503
