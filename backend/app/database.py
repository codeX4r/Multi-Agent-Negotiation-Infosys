"""MongoDB database connection and session management."""

import logging
import certifi
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from app.core.config import settings

logger = logging.getLogger(__name__)

_client: AsyncIOMotorClient | None = None
_db: AsyncIOMotorDatabase | None = None


async def connect_to_mongo() -> AsyncIOMotorDatabase | None:
    """Create MongoDB connection without blocking app startup if MongoDB is unavailable."""
    global _client, _db
    if _client is None:
        try:
            if "mongodb+srv" in settings.MONGODB_URI:
                _client = AsyncIOMotorClient(
                    settings.MONGODB_URI,
                    tlsCAFile=certifi.where(),
                    serverSelectionTimeoutMS=2500,
                )
            else:
                _client = AsyncIOMotorClient(
                    settings.MONGODB_URI,
                    serverSelectionTimeoutMS=2000,
                )
            _db = _client[settings.MONGODB_DB_NAME]
            # Verify connectivity & create indexes
            await _db.negotiation_sessions.create_index("created_at")
            await _db.negotiation_sessions.create_index("scenario")
            await _db.negotiation_sessions.create_index("outcome")
        except Exception as exc:
            logger.warning(f"MongoDB unavailable at startup ({exc}); continuing without session persistence.")
            if _client is not None:
                _client.close()
            _client = None
            _db = None
    return _db


async def close_mongo_connection():
    """Close MongoDB connection."""
    global _client, _db
    if _client:
        _client.close()
        _client = None
        _db = None


def get_database() -> AsyncIOMotorDatabase:
    """Get database instance."""
    if _db is None:
        raise RuntimeError("Database not initialized. Call connect_to_mongo() first.")
    return _db