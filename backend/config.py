"""Runtime configuration, read from environment variables (and backend/.env if present)."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

load_dotenv(BACKEND_DIR / ".env")


def _bool(name: str, default: str = "0") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}


def _path(name: str, default: Path) -> Path:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    p = Path(raw)
    return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


class Settings:
    def __init__(self) -> None:
        self.database_url: str = os.getenv("DATABASE_URL", "").strip()
        self.sqlite_path: Path = _path("SQLITE_PATH", BACKEND_DIR / "data" / "coastal.db")
        self.uploads_dir: Path = _path("UPLOADS_DIR", BACKEND_DIR / "uploads")
        self.gis_data_dir: Path = _path("GIS_DATA_DIR", REPO_ROOT / "frontend" / "public" / "data")
        self.cache_ttl_seconds: int = int(os.getenv("CACHE_TTL_SECONDS", "900"))
        self.offline_mode: bool = _bool("OFFLINE_MODE")
        self.max_upload_mb: int = int(os.getenv("MAX_UPLOAD_MB", "10"))
        self.http_timeout: float = float(os.getenv("HTTP_TIMEOUT_SECONDS", "12"))
        self.cors_origins: list[str] = [
            o.strip()
            for o in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
            if o.strip()
        ]


settings = Settings()
