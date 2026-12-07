"""Observation storage: SQLite by default, PostGIS when DATABASE_URL points at Postgres.

The SQLite fallback needs no setup at all. To use PostGIS:

    pip install -r requirements-postgis.txt
    export DATABASE_URL=postgresql://user:pass@localhost:5432/coastal

If the PostGIS connection fails at startup the app logs a warning and falls back to SQLite.
"""
from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Protocol
from uuid import uuid4

from config import settings
from models import IssueType, ObservationRecord

log = logging.getLogger(__name__)


def _seed_records() -> list[ObservationRecord]:
    """Example reports so the Community Erosion Reports layer is populated on first boot."""
    now = datetime.now(timezone.utc)
    rows = [
        (41.15180, -71.55980, IssueType.staircase_trail_damage,
         "Example report: bottom flight of the Mohegan Bluffs staircase undercut after a NE swell; last 6 steps hang over the cobble beach.", 3),
        (41.15090, -71.56270, IssueType.bluff_slump,
         "Example report: fresh slump of clay and till west of the stairs, ~30 ft wide, debris fan reaching the waterline.", 9),
        (41.18854, -71.56678, IssueType.dune_overwash,
         "Example report: overwash fan across the Scotch Beach dune gap; sand on the shoulder of Corn Neck Rd.", 15),
        (41.18523, -71.56804, IssueType.road_flooding,
         "Example report: standing water across both lanes of Corn Neck Rd at high tide, about 4 in deep.", 15),
    ]
    return [
        ObservationRecord(
            id=f"seed-{i + 1}",
            lat=lat,
            lon=lon,
            issue_type=issue,
            notes=notes,
            reporter="Starter dataset",
            created_at=now - timedelta(days=days),
            is_seed=True,
        )
        for i, (lat, lon, issue, notes, days) in enumerate(rows)
    ]


class ObservationStore(Protocol):
    backend: str

    def init(self) -> None: ...
    def list(self) -> list[ObservationRecord]: ...
    def get(self, obs_id: str) -> ObservationRecord | None: ...
    def create(self, rec: ObservationRecord) -> ObservationRecord: ...
    def delete(self, obs_id: str) -> bool: ...


class SQLiteStore:
    backend = "sqlite"

    def __init__(self, path: Path) -> None:
        self.path = path

    def _conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        return conn

    def init(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._conn() as conn:
            conn.execute(
                """CREATE TABLE IF NOT EXISTS observations (
                    id TEXT PRIMARY KEY,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    issue_type TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    photo_file TEXT,
                    reporter TEXT,
                    created_at TEXT NOT NULL,
                    is_seed INTEGER NOT NULL DEFAULT 0
                )"""
            )
            (count,) = conn.execute("SELECT COUNT(*) FROM observations").fetchone()
            if count == 0:
                for rec in _seed_records():
                    self._insert(conn, rec)

    @staticmethod
    def _insert(conn: sqlite3.Connection, rec: ObservationRecord) -> None:
        conn.execute(
            "INSERT INTO observations (id, lat, lon, issue_type, notes, photo_file, reporter, created_at, is_seed)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (rec.id, rec.lat, rec.lon, rec.issue_type.value, rec.notes, rec.photo_file, rec.reporter,
             rec.created_at.isoformat(), int(rec.is_seed)),
        )

    @staticmethod
    def _row(row: sqlite3.Row) -> ObservationRecord:
        return ObservationRecord(
            id=row["id"], lat=row["lat"], lon=row["lon"], issue_type=IssueType(row["issue_type"]),
            notes=row["notes"], photo_file=row["photo_file"], reporter=row["reporter"],
            created_at=datetime.fromisoformat(row["created_at"]), is_seed=bool(row["is_seed"]),
        )

    def list(self) -> list[ObservationRecord]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM observations ORDER BY created_at DESC").fetchall()
        return [self._row(r) for r in rows]

    def get(self, obs_id: str) -> ObservationRecord | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM observations WHERE id = ?", (obs_id,)).fetchone()
        return self._row(row) if row else None

    def create(self, rec: ObservationRecord) -> ObservationRecord:
        with self._conn() as conn:
            self._insert(conn, rec)
        return rec

    def delete(self, obs_id: str) -> bool:
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM observations WHERE id = ?", (obs_id,))
        return cur.rowcount > 0


class PostGISStore:
    backend = "postgis"

    def __init__(self, url: str) -> None:
        import psycopg  # imported lazily: only needed when DATABASE_URL is set

        self._psycopg = psycopg
        self.url = url

    def _conn(self):
        return self._psycopg.connect(self.url, autocommit=True)

    def init(self) -> None:
        with self._conn() as conn:
            conn.execute("CREATE EXTENSION IF NOT EXISTS postgis")
            conn.execute(
                """CREATE TABLE IF NOT EXISTS observations (
                    id TEXT PRIMARY KEY,
                    geom geometry(Point, 4326) NOT NULL,
                    issue_type TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    photo_file TEXT,
                    reporter TEXT,
                    created_at TIMESTAMPTZ NOT NULL,
                    is_seed BOOLEAN NOT NULL DEFAULT FALSE
                )"""
            )
            conn.execute("CREATE INDEX IF NOT EXISTS observations_geom_idx ON observations USING GIST (geom)")
            (count,) = conn.execute("SELECT COUNT(*) FROM observations").fetchone()
            if count == 0:
                for rec in _seed_records():
                    self._insert(conn, rec)

    @staticmethod
    def _insert(conn, rec: ObservationRecord) -> None:
        conn.execute(
            "INSERT INTO observations (id, geom, issue_type, notes, photo_file, reporter, created_at, is_seed)"
            " VALUES (%s, ST_SetSRID(ST_MakePoint(%s, %s), 4326), %s, %s, %s, %s, %s, %s)",
            (rec.id, rec.lon, rec.lat, rec.issue_type.value, rec.notes, rec.photo_file, rec.reporter,
             rec.created_at, rec.is_seed),
        )

    _SELECT = ("SELECT id, ST_Y(geom) AS lat, ST_X(geom) AS lon, issue_type, notes, photo_file, reporter,"
               " created_at, is_seed FROM observations")

    @staticmethod
    def _row(row) -> ObservationRecord:
        return ObservationRecord(
            id=row[0], lat=row[1], lon=row[2], issue_type=IssueType(row[3]), notes=row[4],
            photo_file=row[5], reporter=row[6], created_at=row[7], is_seed=row[8],
        )

    def list(self) -> list[ObservationRecord]:
        with self._conn() as conn:
            rows = conn.execute(self._SELECT + " ORDER BY created_at DESC").fetchall()
        return [self._row(r) for r in rows]

    def get(self, obs_id: str) -> ObservationRecord | None:
        with self._conn() as conn:
            row = conn.execute(self._SELECT + " WHERE id = %s", (obs_id,)).fetchone()
        return self._row(row) if row else None

    def create(self, rec: ObservationRecord) -> ObservationRecord:
        with self._conn() as conn:
            self._insert(conn, rec)
        return rec

    def delete(self, obs_id: str) -> bool:
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM observations WHERE id = %s", (obs_id,))
        return cur.rowcount > 0


def build_store() -> ObservationStore:
    url = settings.database_url
    if url.startswith(("postgres://", "postgresql://")):
        try:
            store = PostGISStore(url)
            store.init()
            log.info("Observation storage: PostGIS")
            return store
        except Exception as exc:
            log.warning("PostGIS unavailable (%s); falling back to SQLite at %s", exc, settings.sqlite_path)
    store = SQLiteStore(settings.sqlite_path)
    store.init()
    log.info("Observation storage: SQLite (%s)", settings.sqlite_path)
    return store


def new_id() -> str:
    return uuid4().hex[:12]
