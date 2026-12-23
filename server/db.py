"""Reusable PyMongo connection and collection helpers for Alankar Jewellery."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pymongo import MongoClient
from pymongo.collection import Collection
from pymongo.database import Database

SERVER_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = SERVER_DIR.parent

load_dotenv(SERVER_DIR / ".env")
load_dotenv(FRONTEND_DIR / ".env.local")

DEFAULT_MONGO_DB = "alankar_jewellery"

_mongo_client: MongoClient[dict[str, Any]] | None = None
_users_index_ready = False
_products_indexes_ready = False
_orders_indexes_ready = False
_collections_indexes_ready = False
_homepage_content_indexes_ready = False
_settings_indexes_ready = False
_customer_stories_indexes_ready = False


def get_mongo_db_name() -> str:
    """Return configured MongoDB database name, defaulting to alankar_jewellery."""
    return (os.environ.get("MONGO_DB") or DEFAULT_MONGO_DB).strip() or DEFAULT_MONGO_DB


def get_client() -> MongoClient[dict[str, Any]]:
    """Return a single reusable MongoClient instance configured from MONGO_URI."""
    global _mongo_client
    if _mongo_client is None:
        mongo_uri = (os.environ.get("MONGO_URI") or "").strip()
        if not mongo_uri:
            raise RuntimeError("MONGO_URI environment variable is not set.")
        _mongo_client = MongoClient(mongo_uri, serverSelectionTimeoutMS=5000)
    return _mongo_client


def get_db() -> Database[dict[str, Any]]:
    """Return the configured MongoDB database handle."""
    return get_client()[get_mongo_db_name()]


def ping_db() -> str:
    """Ping MongoDB to verify connectivity and return the active database name."""
    db = get_db()
    db.command("ping")
    return db.name


def get_users_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `users` collection and ensure unique email indexing."""
    global _users_index_ready
    users = get_db()["users"]
    if not _users_index_ready:
        users.create_index("email", unique=True)
        _users_index_ready = True
    return users


def get_products_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `products` collection and ensure product indexes."""
    global _products_indexes_ready
    products = get_db()["products"]
    if not _products_indexes_ready:
        products.create_index("id", unique=True)
        products.create_index("sku", unique=True)
        products.create_index("category")
        _products_indexes_ready = True
    return products


def get_orders_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `orders` collection and ensure order indexes."""
    global _orders_indexes_ready
    orders = get_db()["orders"]
    if not _orders_indexes_ready:
        orders.create_index("orderId", unique=True)
        orders.create_index("requestId", unique=True, sparse=True)
        orders.create_index("razorpayOrderId", unique=True, sparse=True)
        orders.create_index("orderStatus")
        orders.create_index("createdAt")
        _orders_indexes_ready = True
    return orders


def get_collections_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `collections` collection and ensure collection indexes."""
    global _collections_indexes_ready
    collections = get_db()["collections"]
    if not _collections_indexes_ready:
        collections.create_index("id", unique=True)
        collections.create_index("active")
        collections.create_index("createdAt")
        _collections_indexes_ready = True
    return collections


def get_homepage_content_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `homepage_content` collection and ensure unique sectionKey index."""
    global _homepage_content_indexes_ready
    content = get_db()["homepage_content"]
    if not _homepage_content_indexes_ready:
        content.create_index("sectionKey", unique=True)
        _homepage_content_indexes_ready = True
    return content


def get_settings_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `store_settings` collection and ensure unique settingsKey index."""
    global _settings_indexes_ready
    settings = get_db()["store_settings"]
    if not _settings_indexes_ready:
        settings.create_index("settingsKey", unique=True)
        _settings_indexes_ready = True
    return settings


def get_customer_stories_collection() -> Collection[dict[str, Any]]:
    """Return the MongoDB `customer_stories` collection and ensure indexes."""
    global _customer_stories_indexes_ready
    stories = get_db()["customer_stories"]
    if not _customer_stories_indexes_ready:
        stories.create_index("id", unique=True)
        stories.create_index("active")
        stories.create_index("order")
        _customer_stories_indexes_ready = True
    return stories
