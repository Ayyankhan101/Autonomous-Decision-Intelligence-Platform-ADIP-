"""Sign-in, roles and the permission of every route.

Off by default: the app is then an open demo, or protected by `ADIP_API_TOKEN` alone, as before.
`JEVCITY_LOGIN=1` turns sign-in on. Every `/api` request then needs a session cookie or the service
token, and every route needs a row in `ROUTES`: a route without a row is refused (deny by default).

Accounts are made on the command line, never over HTTP:

    python -m jevcity.api.access add <username> --role <role> [--name "Full Name"]
    python -m jevcity.api.access list | remove <username> | password <username>
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import hmac
import ipaddress
import logging
import math
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import unicodedata
from collections import OrderedDict, deque
from collections.abc import Sequence
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from adip.auth import bearer_ok, route_path
from jevcity.paths import AUDIT_DB
from jevcity.schemas.access import (
    AccessResponse,
    Account,
    LoginRequest,
    Permission,
    Role,
    RoleInfo,
)

log = logging.getLogger("jevcity.access")

COOKIE = "jevcity_session"
SESSION_SECONDS = 12 * 3600
MIN_PASSWORD = 10
MAX_PASSWORD = 256  # what the sign-in form accepts (`LoginRequest`)
MAX_LOGIN_BODY = 8192
_USERNAME = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")  # 64 at most, as `LoginRequest`
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# The only other pages that may call the API from a browser: the Vite dev server of `dashboard/`.
DEV_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")

# scrypt: 32 MiB per hash (128 * n * r). `maxmem` must be above that.
_SCRYPT_N, _SCRYPT_R, _SCRYPT_P = 2**15, 8, 1
_SCRYPT_MAXMEM = 2**26
_SCRYPT_PARALLEL = 2  # hashes at the same time: bounded memory and CPU
_SCRYPT_WAIT = 10.0  # seconds a sign-in waits for a free place, then "busy"
# Sign-ins that may be in the thread pool at once. The pool (40 threads) is shared with every other
# route, and a sign-in that waits for a hash place holds a thread: more are answered "busy" at once.
_LOGIN_ADMIT = 8
_SQLITE_TIMEOUT = 1.0  # seconds to wait for a file that another process has locked
# Names that the audit writes for other actors: the engine, and the open demo without sign-in.
_RESERVED_NAMES = frozenset({"system", "operator"})

ROLE_NAMES = {
    Role.ADMIN: "Administrator",
    Role.MANAGER: "Manager",
    Role.OPERATOR: "Operator",
    Role.REVIEWER: "Reviewer",
    Role.AUDITOR: "Auditor",
}
ROLE_PERMISSIONS: dict[Role, frozenset[Permission]] = {
    Role.ADMIN: frozenset(Permission),
    Role.MANAGER: frozenset(Permission),
    Role.OPERATOR: frozenset({Permission.REPORT, Permission.RESOLVE}),
    Role.REVIEWER: frozenset({Permission.DECIDE, Permission.VERIFY}),
    Role.AUDITOR: frozenset({Permission.VERIFY}),
}


class Level(Enum):
    PUBLIC = "public"
    """Reachable without a session: the three sign-in routes."""
    SIGNED_IN = "signed in"
    """Any signed-in person: reads, and previews that change nothing."""


# (method, route path as declared) -> what it takes. Every route under /api needs a row; a test walks
# the routes of the app and fails when one is missing.
ROUTES: dict[tuple[str, str], Level | Permission] = {
    ("GET", "/api/auth/me"): Level.PUBLIC,
    ("POST", "/api/auth/login"): Level.PUBLIC,
    ("POST", "/api/auth/logout"): Level.PUBLIC,
    # reads
    ("GET", "/api/state"): Level.SIGNED_IN,
    ("GET", "/api/dashboard"): Level.SIGNED_IN,
    ("GET", "/api/incidents"): Level.SIGNED_IN,
    ("GET", "/api/incidents/{incident_id}"): Level.SIGNED_IN,
    ("GET", "/api/incidents/{incident_id}/routes/{resource_id}"): Level.SIGNED_IN,
    ("GET", "/api/incidents/{incident_id}/checks"): Level.SIGNED_IN,
    ("GET", "/api/decisions"): Level.SIGNED_IN,
    ("GET", "/api/decisions/{decision_id}"): Level.SIGNED_IN,
    ("GET", "/api/resources"): Level.SIGNED_IN,
    ("GET", "/api/feeds"): Level.SIGNED_IN,
    ("GET", "/api/what-if/{sandbox_id}/result"): Level.SIGNED_IN,
    ("GET", "/api/images/{image_id}/facts"): Level.SIGNED_IN,
    ("GET", "/api/images/{image_id}/raw"): Level.SIGNED_IN,
    ("GET", "/api/history/decisions"): Level.SIGNED_IN,
    ("GET", "/api/history/decisions/{uid}"): Level.SIGNED_IN,
    ("GET", "/api/analytics"): Level.SIGNED_IN,
    ("GET", "/api/health"): Level.SIGNED_IN,
    # every role may read the audit; running the checks of the chain is a permission
    ("GET", "/api/audit"): Level.SIGNED_IN,
    ("GET", "/api/audit/chain"): Level.SIGNED_IN,
    ("GET", "/api/audit/verify"): Permission.VERIFY,
    ("POST", "/api/audit/verify-copy"): Permission.VERIFY,
    # a dry preview: nothing is stored, nothing changes
    ("POST", "/api/overrides/impact"): Level.SIGNED_IN,
    # reports, decisions, closing
    ("POST", "/api/simulation/incident"): Permission.REPORT,
    ("POST", "/api/images"): Permission.REPORT,
    ("POST", "/api/incidents/{incident_id}/images"): Permission.REPORT,
    ("POST", "/api/overrides"): Permission.DECIDE,
    ("POST", "/api/incidents/{incident_id}/resolve"): Permission.RESOLVE,
    ("POST", "/api/policy/position"): Permission.POLICY,
    # the simulation, the AI modes, the feeds. What-If runs the engine in a sandbox on the live state.
    ("POST", "/api/simulation/start"): Permission.SIMULATE,
    ("POST", "/api/simulation/pause"): Permission.SIMULATE,
    ("POST", "/api/simulation/resume"): Permission.SIMULATE,
    ("POST", "/api/simulation/reset"): Permission.SIMULATE,
    ("POST", "/api/simulation/execution"): Permission.SIMULATE,
    ("POST", "/api/simulation/bad-data"): Permission.SIMULATE,
    ("POST", "/api/simulation/sybil"): Permission.SIMULATE,
    ("POST", "/api/simulation/second-emergency"): Permission.SIMULATE,
    ("POST", "/api/simulation/laya-mode"): Permission.SIMULATE,
    ("POST", "/api/vision/mode"): Permission.SIMULATE,
    ("POST", "/api/what-if/run"): Permission.SIMULATE,
    ("POST", "/api/feeds/refresh"): Permission.SIMULATE,
}


def default_accounts_path() -> Path:
    return AUDIT_DB.with_name("accounts.db")  # `jevcity/audit/*.db*` is git-ignored


def accounts_path_from_env() -> Path:
    return Path(os.environ.get("JEVCITY_ACCOUNTS_PATH") or default_accounts_path())


def _login_from_env() -> bool:
    """JEVCITY_LOGIN: 1 turns sign-in on; unset, empty or 0 leaves it off. Any other value fails at
    startup, so a typo such as `true` cannot leave the app open."""
    raw = os.environ.get("JEVCITY_LOGIN")
    value = "" if raw is None else raw.strip()
    if value in ("", "0"):
        return False
    if value == "1":
        return True
    raise ValueError(
        f"invalid JEVCITY_LOGIN={raw!r}: use 1 to require sign-in, or 0, empty or unset for none"
    )


# --- passwords --------------------------------------------------------------


def _digest(password: str, salt: bytes) -> bytes:
    secret = unicodedata.normalize("NFKC", password).encode("utf-8", "surrogatepass")
    return hashlib.scrypt(
        secret, salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, maxmem=_SCRYPT_MAXMEM, dklen=32
    )


def hash_password(password: str) -> tuple[bytes, bytes]:
    salt = os.urandom(16)
    return salt, _digest(password, salt)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _normal_username(raw: str) -> str:
    return raw.strip().lower()


def _check_password(password: str) -> None:
    if not MIN_PASSWORD <= len(password) <= MAX_PASSWORD:
        raise ValueError(
            f"the password needs {MIN_PASSWORD} to {MAX_PASSWORD} characters, "
            f"not {len(password)}"
        )


# --- the accounts file ------------------------------------------------------


class _Store:
    """Accounts and sessions in one SQLite file, mode 0600. Nothing is cached in memory: the command
    line is another process, and a removed account or a changed password must end its sessions at
    once. A lock is never held while a password is hashed. Reads (every request, on the event loop)
    have their own connection and lock, so a write that waits for a locked file blocks no read."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        try:
            os.close(os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600))  # the umask cannot widen it
            os.chmod(self.path, 0o600)
            self._db = sqlite3.connect(self.path, timeout=_SQLITE_TIMEOUT, check_same_thread=False)
            self._db.execute("pragma foreign_keys = on")
            self._db.executescript(
                """
                create table if not exists accounts(
                    username text primary key, name text not null, role text not null,
                    salt blob not null, hash blob not null, created_at real not null);
                create table if not exists sessions(
                    token_hash text primary key,
                    username text not null references accounts(username) on delete cascade,
                    expires_at real not null);
                create index if not exists sessions_expiry on sessions(expires_at);
                """
            )
            self._rdb = sqlite3.connect(self.path, timeout=_SQLITE_TIMEOUT, check_same_thread=False)
            self._rdb.execute("pragma query_only = on")
        except (OSError, sqlite3.Error) as exc:
            raise RuntimeError(f"cannot open the accounts file {self.path}: {exc}") from exc
        self._lock = threading.Lock()  # writes
        self._rlock = threading.Lock()  # reads

    def _read(self, sql: str, *args) -> list:
        with self._rlock:
            return self._rdb.execute(sql, args).fetchall()

    def count(self) -> int:
        return self._read("select count(*) from accounts")[0][0]

    def listing(self) -> list[tuple[str, str, str]]:
        return self._read("select username, role, name from accounts order by username")

    def add(self, username: str, name: str, role: Role, salt: bytes, digest: bytes) -> bool:
        try:
            with self._lock, self._db:
                self._db.execute(
                    "insert into accounts(username, name, role, salt, hash, created_at) "
                    "values (?, ?, ?, ?, ?, ?)",
                    (username, name, role.value, salt, digest, time.time()),
                )
        except sqlite3.IntegrityError:
            return False
        return True

    def credentials(self, username: str) -> tuple[bytes, bytes] | None:
        rows = self._read("select salt, hash from accounts where username = ?", username)
        return (bytes(rows[0][0]), bytes(rows[0][1])) if rows else None

    def set_password(self, username: str, salt: bytes, digest: bytes) -> bool:
        with self._lock, self._db:
            changed = self._db.execute(
                "update accounts set salt = ?, hash = ? where username = ?",
                (salt, digest, username),
            ).rowcount
            if changed:
                self._db.execute("delete from sessions where username = ?", (username,))
        return bool(changed)

    def remove(self, username: str) -> bool:
        with self._lock, self._db:
            self._db.execute("delete from sessions where username = ?", (username,))
            return bool(self._db.execute(
                "delete from accounts where username = ?", (username,)
            ).rowcount)

    def new_session(self, username: str, digest: bytes) -> str | None:
        """A session for `username`, only while the account still has the hash that was checked: a
        password changed in the meantime must not leave a session behind."""
        token = secrets.token_urlsafe(32)
        now = time.time()
        with self._lock, self._db:
            self._db.execute("delete from sessions where expires_at <= ?", (now,))
            made = self._db.execute(
                "insert into sessions(token_hash, username, expires_at) "
                "select ?, username, ? from accounts where username = ? and hash = ?",
                (_hash_token(token), now + SESSION_SECONDS, username, digest),
            ).rowcount
        return token if made == 1 else None

    def account_for_session(self, token_hash: str) -> Account | None:
        rows = self._read(
            "select a.username, a.name, a.role, s.expires_at from sessions s "
            "join accounts a on a.username = s.username where s.token_hash = ?",
            token_hash,
        )
        if not rows:
            return None
        row = rows[0]
        if row[3] <= time.time():
            # Runs on the event loop: never wait for the write lock. If it is busy, the session is
            # refused all the same and the next sign-in cleans up.
            if self._lock.acquire(blocking=False):
                try:
                    with self._db:
                        self._db.execute("delete from sessions where token_hash = ?", (token_hash,))
                except sqlite3.OperationalError:
                    pass
                finally:
                    self._lock.release()
            return None
        try:
            return Account(username=row[0], name=row[1], role=Role(row[2]))
        except ValueError:
            return None  # a role that this version does not know has no access

    def end_session(self, token_hash: str) -> None:
        with self._lock, self._db:
            self._db.execute("delete from sessions where token_hash = ?", (token_hash,))

    def close(self) -> None:
        with self._lock, self._rlock:
            self._db.close()
            self._rdb.close()


def create_account(
    store: _Store, username: str, *, role: Role, password: str, name: str | None = None
) -> str:
    username = _normal_username(username)
    if not _USERNAME.fullmatch(username):
        raise ValueError(
            "the user name needs 1 to 64 characters: a-z, 0-9, dot, dash or underscore, "
            "and it starts with a letter or a digit"
        )
    if username in _RESERVED_NAMES:
        raise ValueError(
            f"the user name {username} is reserved: the audit uses it for other actors"
        )
    _check_password(password)
    shown = (name if name is not None else username).strip()
    if not 1 <= len(shown) <= 80 or not shown.isprintable():
        raise ValueError("the name needs 1 to 80 printable characters")
    if not store.add(username, shown, Role(role), *hash_password(password)):
        raise ValueError(f"the account {username} already exists")
    return username


def change_password(store: _Store, username: str, password: str) -> None:
    _check_password(password)
    if not store.set_password(_normal_username(username), *hash_password(password)):
        raise ValueError(f"no account {username}")


# --- login attempts ---------------------------------------------------------


class _LoginThrottle:
    """Failed sign-ins in a sliding window: `per_name` for one (client, name) and `per_client` for
    one client over all names. Never for a name alone: anyone could then lock a person out.

    An attempt is counted before the password is checked, so parallel guesses cannot run past the
    limit, and given back when the password is right. A refused attempt is not counted, so waiting
    shortens the wait. At most `max_keys` entries, the oldest used go first."""

    def __init__(
        self, *, per_name: int = 5, per_client: int = 20, window: float = 300.0,
        max_keys: int = 2048, clock=time.monotonic,
    ) -> None:
        self.per_name, self.per_client, self.window = per_name, per_client, window
        self.max_keys, self._clock = max_keys, clock
        self._hits: OrderedDict[tuple[str, str | None], deque[float]] = OrderedDict()
        self._lock = threading.Lock()

    def _recent(self, key: tuple[str, str | None], now: float) -> deque[float]:
        hits = self._hits.get(key)
        if hits is None:
            hits = self._hits[key] = deque()
        else:
            self._hits.move_to_end(key)
        while hits and hits[0] + self.window <= now:
            hits.popleft()
        return hits

    def reserve(self, client: str, username: str) -> tuple[int, float | None]:
        """(0, stamp) when the attempt may go on, else (seconds to wait, None)."""
        now = self._clock()
        with self._lock:
            by_name = self._recent((client, username), now)
            by_client = self._recent((client, None), now)
            wait = 0.0
            for hits, limit in ((by_name, self.per_name), (by_client, self.per_client)):
                if len(hits) >= limit:
                    wait = max(wait, hits[0] + self.window - now)
            if wait == 0:
                by_name.append(now)
                by_client.append(now)
            self._trim(now)  # also when refused: a locked client may still try new names
            return (0, now) if wait == 0 else (max(1, math.ceil(wait)), None)

    def forgive(self, client: str, username: str, stamp: float | None) -> None:
        with self._lock:
            for key in ((client, username), (client, None)):
                hits = self._hits.get(key)
                if hits is not None and stamp in hits:
                    hits.remove(stamp)

    def _trim(self, now: float) -> None:
        if len(self._hits) <= self.max_keys:
            return
        for key in [k for k, h in self._hits.items() if not h or h[-1] + self.window <= now]:
            del self._hits[key]
        while len(self._hits) > self.max_keys:
            self._hits.popitem(last=False)


# --- who is asking ------------------------------------------------------------


def _client_key(host: str | None) -> str:
    """Who is asking, for the throttle and the request limit. An IPv6 client is its /64: one person
    owns billions of addresses in it, and every address would otherwise get its own count. A name
    that is not an address is cut short, so that it cannot fill the memory of the table."""
    if not host:
        return "anonymous"
    host = host.split("%", 1)[0]  # a zone: fe80::1%en0
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host[:64]
    if ip.version == 6:
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network(f"{ip}/64", strict=False))
    return str(ip)


def _can_sign_in(username: str) -> bool:
    return bool(_USERNAME.fullmatch(username)) and username not in _RESERVED_NAMES


def _busy(headers: dict | None = None) -> JSONResponse:
    return _reply(
        {"detail": "sign-in is busy, try again in a moment"}, 503, {"Retry-After": "2", **(headers or {})}
    )


@dataclass(frozen=True)
class _Identity:
    permissions: frozenset[Permission]
    account: Account | None  # None: the service token
    via: str  # "cookie" or "token"


@dataclass(frozen=True)
class _Outcome:
    kind: str  # "ok", "wrong", "throttled" or "busy"
    retry: int = 0
    token: str | None = None
    account: Account | None = None


def _same_origin(request: Request) -> bool:
    """Fetch metadata when the browser sends it, else the Origin against the Host. Neither: refuse."""
    site = request.headers.get("sec-fetch-site")
    if site is not None:
        return site.strip().lower() == "same-origin"
    origin, host = request.headers.get("origin"), request.headers.get("host")
    if not origin or not host:
        return False
    try:
        netloc = urlsplit(origin).netloc
    except ValueError:
        return False
    return bool(netloc) and netloc.lower() == host.strip().lower()


def _cross_site_write(request: Request) -> bool:
    """True for a write that a browser sends for a page of another site: the browser says
    `Sec-Fetch-Site: cross-site`, or sends an `Origin` that is neither the app's own host nor the
    dev server. A page cannot change either header. A request without both (curl, a script) is not
    refused."""
    if request.method.upper() in _SAFE_METHODS:
        return False
    if request.headers.get("sec-fetch-site", "").strip().lower() == "cross-site":
        return True
    origin = request.headers.get("origin")
    if origin is None:
        return False
    origin = origin.strip().lower()
    host = (request.headers.get("host") or "").strip().lower()
    try:
        netloc = urlsplit(origin).netloc
    except ValueError:
        return True
    return origin not in DEV_ORIGINS and not (netloc and netloc == host)


def _roles() -> list[RoleInfo]:
    return [
        RoleInfo(
            role=role, name=ROLE_NAMES[role],
            permissions=[p for p in Permission if p in ROLE_PERMISSIONS[role]],
        )
        for role in Role
    ]


def _reply(body: AccessResponse | dict, status: int = 200, headers: dict | None = None):
    content = body.model_dump(mode="json") if isinstance(body, AccessResponse) else body
    return JSONResponse(
        content, status_code=status, headers={"Cache-Control": "no-store", **(headers or {})}
    )


class Access:
    def __init__(self, *, required: bool = False, path: str | Path | None = None) -> None:
        self.required = required
        self._throttle = _LoginThrottle()
        self._scrypt_slots = threading.BoundedSemaphore(_SCRYPT_PARALLEL)
        self._admission = threading.BoundedSemaphore(_LOGIN_ADMIT)
        # An unknown name is checked against this, so it costs the same and answers the same.
        self._decoy = (os.urandom(16), os.urandom(32))
        self._store: _Store | None = None
        if required:
            file = Path(path) if path is not None else accounts_path_from_env()
            self._store = _Store(file)
            if self._store.count() == 0:
                env = "" if file == default_accounts_path() else f"JEVCITY_ACCOUNTS_PATH={file} "
                log.warning(
                    "Sign-in is on, but %s has no account, so nobody can sign in. Make one with: "
                    "%spython -m jevcity.api.access add <username> --role admin",
                    file, env,
                )

    @classmethod
    def from_env(cls) -> Access:
        return cls(required=_login_from_env())

    # --- the middleware step and the route check --------------------------------

    def refuse(self, request: Request) -> JSONResponse | None:
        """Middleware step for every `/api` request: who is this? Returns the refusal, or None.

        The route is not known yet at this point, so the role is checked in `authorize`."""
        if not self.required:
            # Open mode (no sign-in, no token): the browser of the user must not be a way in for
            # other web pages. With a token, the token decides and a page does not have it.
            if not os.environ.get("ADIP_API_TOKEN") and _cross_site_write(request):
                return JSONResponse({"detail": "cross-site request refused"}, status_code=403)
            if bearer_ok(request.headers.get("authorization", "")):
                return None
            return JSONResponse(
                {"detail": "missing or invalid bearer token"},
                status_code=401,
                headers={"WWW-Authenticate": "Bearer"},
            )
        try:
            identity = self._identify(request)
        except sqlite3.OperationalError:  # the accounts file is locked by another process
            return _busy()
        request.state.identity = identity
        method = request.method.upper()
        public = ROUTES.get((method, route_path(request.scope))) is Level.PUBLIC
        uses_cookie = identity is not None and identity.via == "cookie"
        if method not in _SAFE_METHODS and (public or uses_cookie) and not _same_origin(request):
            return JSONResponse({"detail": "cross-site request refused"}, status_code=403)
        if identity is None and not public:
            return JSONResponse({"detail": "sign in required"}, status_code=401)
        return None

    def _identify(self, request: Request) -> _Identity | None:
        # `bearer_ok("")` is True when ADIP_API_TOKEN is unset: here an unset token must mean no token.
        if os.environ.get("ADIP_API_TOKEN") and bearer_ok(request.headers.get("authorization", "")):
            return _Identity(frozenset(Permission), None, "token")
        raw = request.cookies.get(COOKIE)
        if raw and len(raw) <= 200:
            account = self._store.account_for_session(_hash_token(raw))
            if account is not None:
                return _Identity(ROLE_PERMISSIONS[account.role], account, "cookie")
        return None

    def authorize(self, request: Request) -> None:
        """Dependency of every route: may this role use it? Raises 403 when it may not."""
        if not self.required:
            return
        path = getattr(request.scope.get("route"), "path", None)
        if not isinstance(path, str):
            raise HTTPException(403, "this route has no permission rule")
        if not path.startswith("/api"):
            return  # the page that shows the sign-in form
        need = ROUTES.get((request.method.upper(), path))
        if need is None:
            raise HTTPException(403, "this route has no permission rule")
        if need is Level.PUBLIC:
            return
        identity = getattr(request.state, "identity", None)
        if identity is None:
            raise HTTPException(401, "sign in required")
        if isinstance(need, Permission) and need not in identity.permissions:
            raise HTTPException(403, f"your role does not have the '{need.value}' permission")

    def allows(self, request: Request, permission: Permission) -> bool:
        """May the caller of this request use `permission`? Everyone may with sign-in off."""
        if not self.required:
            return True
        identity = getattr(request.state, "identity", None)
        return identity is not None and permission in identity.permissions

    def signer(self, request: Request, given: str) -> str:
        """The name to write under a decision: the signed-in person, else the given name."""
        identity = getattr(request.state, "identity", None) if self.required else None
        if identity is not None and identity.account is not None:
            return identity.account.username
        return given

    # --- routes ------------------------------------------------------------------

    def router(self) -> APIRouter:
        router = APIRouter(prefix="/api/auth")
        router.add_api_route("/me", self._me, methods=["GET"], response_model=AccessResponse)
        router.add_api_route(
            "/login", self._login, methods=["POST"], response_model=AccessResponse
        )
        router.add_api_route(
            "/logout", self._logout, methods=["POST"], response_model=AccessResponse
        )
        return router

    def _view(self, identity: _Identity | None) -> AccessResponse:
        if not self.required:
            return AccessResponse(login_required=False, permissions=list(Permission), roles=_roles())
        if identity is None:
            return AccessResponse(login_required=True)
        return AccessResponse(
            login_required=True,
            user=identity.account,
            permissions=[p for p in Permission if p in identity.permissions],
            roles=_roles(),
        )

    def _me(self, request: Request):
        return _reply(self._view(getattr(request.state, "identity", None)))

    async def _login(self, request: Request):
        if not self.required:
            raise HTTPException(404, "sign-in is not turned on")
        # The body is read here and not declared as a parameter: the 422 of the app echoes the
        # rejected input, and that would send a password back. Capped, because no-one is signed in.
        size, chunks = 0, []
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_LOGIN_BODY:
                return _reply({"detail": "request body too large"}, 413)
            chunks.append(chunk)
        try:
            given = LoginRequest.model_validate_json(b"".join(chunks))
        except ValidationError:
            return _reply({"detail": "enter a user name and a password"}, 422)
        # Not blocking: a sign-in that cannot be admitted at once is answered "busy" at once.
        if not self._admission.acquire(blocking=False):
            return _busy()
        try:
            outcome = await run_in_threadpool(
                self._sign_in, _client_key(request.client.host if request.client else None),
                _normal_username(given.username), given.password.get_secret_value(),
                request.cookies.get(COOKIE),
            )
        finally:
            self._admission.release()
        if outcome.kind == "throttled":
            return _reply(
                {"detail": "too many sign-in attempts, try again later"}, 429,
                {"Retry-After": str(outcome.retry)},
            )
        if outcome.kind == "busy":
            return _busy()
        if outcome.kind != "ok":
            return _reply({"detail": "wrong user name or password"}, 401)
        account = outcome.account
        reply = _reply(self._view(_Identity(ROLE_PERMISSIONS[account.role], account, "cookie")))
        reply.set_cookie(
            COOKIE, outcome.token, max_age=SESSION_SECONDS, path="/", httponly=True,
            samesite="strict", secure=request.url.scheme == "https",
        )
        return reply

    def _sign_in(self, client: str, username: str, password: str, previous: str | None) -> _Outcome:
        wait, stamp = self._throttle.reserve(client, username)
        if wait:
            return _Outcome("throttled", retry=wait)
        if not self._scrypt_slots.acquire(timeout=_SCRYPT_WAIT):
            self._throttle.forgive(client, username, stamp)
            return _Outcome("busy")
        try:
            known = self._store.credentials(username) if _can_sign_in(username) else None
            salt, expected = known or self._decoy
            matches = hmac.compare_digest(_digest(password, salt), expected)
        except sqlite3.OperationalError:  # the accounts file is locked by another process
            self._throttle.forgive(client, username, stamp)
            return _Outcome("busy")
        finally:
            self._scrypt_slots.release()
        try:
            token = self._store.new_session(username, expected) if matches and known else None
            account = None
            if token is not None:
                account = self._store.account_for_session(_hash_token(token))
        except sqlite3.OperationalError:
            self._throttle.forgive(client, username, stamp)
            return _Outcome("busy")
        if account is None:
            return _Outcome("wrong")  # the attempt stays counted
        self._throttle.forgive(client, username, stamp)
        if previous:
            self._store.end_session(_hash_token(previous))
        return _Outcome("ok", token=token, account=account)

    def _logout(self, request: Request):
        if not self.required:
            raise HTTPException(404, "sign-in is not turned on")
        raw = request.cookies.get(COOKIE)
        if raw:
            try:
                self._store.end_session(_hash_token(raw))
            except sqlite3.OperationalError:
                return _busy()  # the session is still alive: do not say that it is gone
        reply = _reply(AccessResponse(login_required=True))
        reply.delete_cookie(
            COOKIE, path="/", httponly=True, samesite="strict", secure=request.url.scheme == "https"
        )
        return reply

    def close(self) -> None:
        """Close the accounts file."""
        if self._store is not None:
            self._store.close()


# --- the command ----------------------------------------------------------------


def _read_password(from_stdin: bool) -> str:
    if from_stdin:
        line = sys.stdin.readline()
        if not line:
            raise ValueError("no password on standard input")
        return line.rstrip("\r\n")
    first = getpass.getpass("Password: ")
    if getpass.getpass("Password again: ") != first:
        raise ValueError("the two passwords do not match")
    return first


def _cmd_add(store: _Store, args: argparse.Namespace) -> None:
    password = _read_password(args.password_stdin)
    username = create_account(
        store, args.username, role=Role(args.role), password=password, name=args.name
    )
    print(f"added {username} ({args.role})")


def _cmd_list(store: _Store, _args: argparse.Namespace) -> None:
    accounts = store.listing()
    if not accounts:
        print("no accounts")
    for username, role, name in accounts:
        print(f"{username}\t{role}\t{name}")


def _cmd_remove(store: _Store, args: argparse.Namespace) -> None:
    if not store.remove(_normal_username(args.username)):
        raise ValueError(f"no account {args.username}")
    print(f"removed {_normal_username(args.username)} and ended its sessions")


def _cmd_password(store: _Store, args: argparse.Namespace) -> None:
    change_password(store, args.username, _read_password(args.password_stdin))
    print(f"changed the password of {_normal_username(args.username)} and ended its sessions")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m jevcity.api.access", allow_abbrev=False,
        description="Accounts for JEVCITY_LOGIN=1. The file is JEVCITY_ACCOUNTS_PATH, "
        "default jevcity/audit/accounts.db.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("add", allow_abbrev=False, help="make an account")
    add.add_argument("username")
    add.add_argument("--role", required=True, choices=[r.value for r in Role])
    add.add_argument("--name", help="full name, shown in the app (default: the user name)")
    commands.add_parser("list", allow_abbrev=False, help="list the accounts")
    remove = commands.add_parser("remove", allow_abbrev=False, help="remove an account")
    remove.add_argument("username")
    password = commands.add_parser("password", allow_abbrev=False, help="change a password")
    password.add_argument("username")
    for sub in (add, password):
        sub.add_argument(
            "--password-stdin", action="store_true",
            help="read the password from one line of standard input, not from a prompt",
        )
    return parser


_COMMANDS = {"add": _cmd_add, "list": _cmd_list, "remove": _cmd_remove, "password": _cmd_password}


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        store = _Store(accounts_path_from_env())
        try:
            _COMMANDS[args.command](store, args)
        finally:
            store.close()
    except (ValueError, RuntimeError, sqlite3.Error) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
