"""Accounts, passwords, sessions, the login throttle and the command of `jevcity.api.access`.

Everything here uses temporary files. The real accounts file (`jevcity/audit/accounts.db`) is never
touched. The HTTP behaviour is in `test_access_api.py`.
"""
from __future__ import annotations

import hashlib
import io
import logging
import os
import sqlite3
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from jevcity.api import access
from jevcity.api.access import Access, main
from jevcity.schemas.access import Permission, Role

PASSWORD = "correct horse battery"
ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def fast_scrypt(monkeypatch):
    """The real cost is 2**15; tests that sign in many times use a cheap one."""
    monkeypatch.setattr(access, "_SCRYPT_N", 2**8)


def run(monkeypatch, path, *args, stdin: str | None = None) -> int:
    monkeypatch.setenv("JEVCITY_ACCOUNTS_PATH", str(path))
    if stdin is not None:
        monkeypatch.setattr(sys, "stdin", io.StringIO(stdin))
    return main(list(args))


def rows(path, sql: str, *args):
    con = sqlite3.connect(path)
    try:
        return con.execute(sql, args).fetchall()
    finally:
        con.close()


# --- JEVCITY_LOGIN ------------------------------------------------------------


@pytest.mark.parametrize("raw", [None, "", "  ", "0"])
def test_sign_in_is_off_unless_told(monkeypatch, tmp_path, raw):
    path = tmp_path / "accounts.db"
    monkeypatch.setenv("JEVCITY_ACCOUNTS_PATH", str(path))
    if raw is None:
        monkeypatch.delenv("JEVCITY_LOGIN", raising=False)
    else:
        monkeypatch.setenv("JEVCITY_LOGIN", raw)
    assert Access.from_env().required is False
    assert not path.exists()  # off means no file is opened or made


def test_sign_in_on_with_one(monkeypatch, tmp_path):
    monkeypatch.setenv("JEVCITY_LOGIN", "1")
    monkeypatch.setenv("JEVCITY_ACCOUNTS_PATH", str(tmp_path / "accounts.db"))
    acc = Access.from_env()
    try:
        assert acc.required is True
    finally:
        acc.close()


@pytest.mark.parametrize("raw", ["true", "yes", "on", "2", "-1", "01", "1 0"])
def test_invalid_login_value_stops_startup(monkeypatch, raw):
    monkeypatch.setenv("JEVCITY_LOGIN", raw)
    with pytest.raises(ValueError, match="JEVCITY_LOGIN"):
        Access.from_env()


def test_default_accounts_file_is_next_to_the_audit_file_and_ignored_by_git():
    assert access.default_accounts_path() == ROOT / "jevcity" / "audit" / "accounts.db"
    ignored = subprocess.run(
        ["git", "check-ignore", "-q", "jevcity/audit/accounts.db"], cwd=ROOT, check=False
    )
    assert ignored.returncode == 0


# --- the accounts file ---------------------------------------------------------


@pytest.mark.skipif(os.name == "nt", reason="Windows has no POSIX file modes")
def test_accounts_file_is_private_even_with_an_open_umask(tmp_path):
    path = tmp_path / "accounts.db"
    old = os.umask(0)
    try:
        acc = Access(required=True, path=path)
    finally:
        os.umask(old)
    acc.close()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


@pytest.mark.skipif(os.name == "nt", reason="Windows has no POSIX file modes")
def test_an_existing_open_file_is_made_private(tmp_path):
    path = tmp_path / "accounts.db"
    path.touch(mode=0o644)
    path.chmod(0o644)
    Access(required=True, path=path).close()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_no_default_account(tmp_path):
    path = tmp_path / "accounts.db"
    Access(required=True, path=path).close()
    assert rows(path, "select count(*) from accounts") == [(0,)]


def test_startup_says_how_to_make_the_first_account(tmp_path, caplog):
    with caplog.at_level(logging.WARNING):
        Access(required=True, path=tmp_path / "accounts.db").close()
    text = caplog.text
    assert "python -m jevcity.api.access add" in text
    assert "--role" in text


def test_startup_is_quiet_when_an_account_exists(tmp_path, caplog, fast_scrypt):
    path = tmp_path / "accounts.db"
    store = access._Store(path)
    access.create_account(store, "ann", role=Role.ADMIN, password=PASSWORD)
    store.close()
    with caplog.at_level(logging.WARNING):
        Access(required=True, path=path).close()
    assert "python -m jevcity.api.access" not in caplog.text


def test_unusable_accounts_path_stops_startup_with_the_path(tmp_path):
    with pytest.raises(RuntimeError, match="accounts"):
        Access(required=True, path=tmp_path / "missing-dir" / "accounts.db")


# --- passwords -----------------------------------------------------------------


def test_passwords_use_scrypt_with_the_specified_cost():
    assert (access._SCRYPT_N, access._SCRYPT_R, access._SCRYPT_P) == (2**15, 8, 1)
    salt = bytes(range(16))
    expected = hashlib.scrypt(
        PASSWORD.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=2**27, dklen=32
    )
    assert access._digest(PASSWORD, salt) == expected


def test_salt_is_random_and_hash_is_not_the_password(tmp_path, fast_scrypt):
    path = tmp_path / "accounts.db"
    store = access._Store(path)
    access.create_account(store, "ann", role=Role.ADMIN, password=PASSWORD)
    access.create_account(store, "bob", role=Role.AUDITOR, password=PASSWORD)
    store.close()
    data = rows(path, "select username, salt, hash from accounts order by username")
    (_, salt_a, hash_a), (_, salt_b, hash_b) = data
    assert len(salt_a) == len(salt_b) == 16 and salt_a != salt_b
    assert hash_a != hash_b  # same password, different salt
    assert PASSWORD.encode() not in path.read_bytes()


def test_short_password_is_refused(tmp_path, fast_scrypt):
    store = access._Store(tmp_path / "accounts.db")
    with pytest.raises(ValueError, match="10"):
        access.create_account(store, "ann", role=Role.ADMIN, password="123456789")
    store.close()


# --- names the audit already uses -------------------------------------------------


@pytest.mark.parametrize("name", ["system", "operator", "System", "OPERATOR", " Operator "])
def test_names_that_the_audit_uses_for_other_actors_are_refused(tmp_path, fast_scrypt, name):
    store = access._Store(tmp_path / "accounts.db")
    with pytest.raises(ValueError, match="reserved"):
        access.create_account(store, name, role=Role.ADMIN, password=PASSWORD)
    assert store.count() == 0
    store.close()


def test_the_command_refuses_a_reserved_name(monkeypatch, tmp_path, fast_scrypt, capsys):
    path = tmp_path / "accounts.db"
    assert run(monkeypatch, path, "add", "System", "--role", "admin", "--password-stdin",
               stdin=PASSWORD + "\n") == 1
    assert "reserved" in capsys.readouterr().err
    assert rows(path, "select count(*) from accounts") == [(0,)]


# --- who the client is for the throttle -------------------------------------------


@pytest.mark.parametrize("host,key", [
    ("203.0.113.9", "203.0.113.9"),
    ("2001:db8:1:2::1", "2001:db8:1:2::/64"),
    ("2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"),
    ("2001:DB8:1:2::7", "2001:db8:1:2::/64"),
    ("fe80::1%en0", "fe80::/64"),
    ("::ffff:203.0.113.9", "203.0.113.9"),  # an IPv4 client on a dual-stack socket
    ("testclient", "testclient"),
    (None, "anonymous"),
    ("", "anonymous"),
])
def test_ipv6_clients_are_counted_by_their_64_bit_prefix(host, key):
    assert access._client_key(host) == key


def test_two_prefixes_are_two_clients():
    assert access._client_key("2001:db8:1:2::1") != access._client_key("2001:db8:1:3::1")


# --- a locked accounts file ----------------------------------------------------------


def test_the_command_says_so_when_the_file_is_locked(monkeypatch, tmp_path, capsys, fast_scrypt):
    path = tmp_path / "accounts.db"
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--password-stdin",
               stdin=PASSWORD + "\n") == 0
    monkeypatch.setattr(access, "_SQLITE_TIMEOUT", 0.2)
    holder = sqlite3.connect(path, isolation_level=None)
    holder.execute("begin immediate")  # another process is writing
    try:
        assert run(monkeypatch, path, "remove", "ann") == 1
        err = capsys.readouterr().err
        assert err.startswith("error:") and "locked" in err
        assert "Traceback" not in err
    finally:
        holder.execute("rollback")
        holder.close()
    assert rows(path, "select username from accounts") == [("ann",)]


# --- login throttle -------------------------------------------------------------


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_throttle_blocks_the_sixth_failure_for_a_pair_but_not_other_people():
    clock = Clock()
    t = access._LoginThrottle(clock=clock)
    for _ in range(5):
        assert t.reserve("1.1.1.1", "ann")[0] == 0
    blocked, stamp = t.reserve("1.1.1.1", "ann")
    assert 1 <= blocked <= 300 and stamp is None
    assert t.reserve("1.1.1.1", "bob")[0] == 0  # same client, other name
    assert t.reserve("2.2.2.2", "ann")[0] == 0  # same name, other client


def test_throttle_window_slides():
    clock = Clock()
    t = access._LoginThrottle(clock=clock)
    for _ in range(5):
        t.reserve("c", "ann")
    assert t.reserve("c", "ann")[0] > 0
    clock.now += 301
    assert t.reserve("c", "ann")[0] == 0


def test_blocked_attempts_do_not_extend_the_block():
    clock = Clock()
    t = access._LoginThrottle(clock=clock)
    for _ in range(5):
        t.reserve("c", "ann")
    first = t.reserve("c", "ann")[0]
    clock.now += 100
    for _ in range(50):
        t.reserve("c", "ann")
    second = t.reserve("c", "ann")[0]
    assert second < first


def test_throttle_limits_a_client_across_names():
    t = access._LoginThrottle(clock=Clock())
    for i in range(20):
        assert t.reserve("c", f"user{i // 5}")[0] == 0
    assert t.reserve("c", "user99")[0] > 0
    assert t.reserve("other", "user99")[0] == 0


def test_a_success_gives_its_attempt_back():
    t = access._LoginThrottle(clock=Clock())
    for _ in range(50):
        retry, stamp = t.reserve("c", "ann")
        assert retry == 0
        t.forgive("c", "ann", stamp)


def test_throttle_memory_is_bounded():
    t = access._LoginThrottle(clock=Clock(), max_keys=100)
    for i in range(5000):
        t.reserve(f"client-{i}", f"user-{i}")
    assert len(t._hits) <= 100


def test_throttle_memory_is_bounded_while_one_client_is_locked_too():
    t = access._LoginThrottle(clock=Clock(), max_keys=100)
    for i in range(20):
        assert t.reserve("busy", f"user{i // 5}")[0] == 0
    for i in range(5000):  # refused attempts, each with a new name
        assert t.reserve("busy", f"guess-{i}")[0] > 0
    assert len(t._hits) <= 100


# --- the command ----------------------------------------------------------------


def test_add_list_remove(monkeypatch, tmp_path, capsys, fast_scrypt):
    path = tmp_path / "accounts.db"
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--name", "Ann Lee",
               "--password-stdin", stdin=PASSWORD + "\n") == 0
    assert run(monkeypatch, path, "add", "bob", "--role", "auditor", "--password-stdin",
               stdin=PASSWORD + "\n") == 0
    capsys.readouterr()
    assert run(monkeypatch, path, "list") == 0
    out = capsys.readouterr().out
    assert "ann" in out and "admin" in out and "Ann Lee" in out and "bob" in out
    assert PASSWORD not in out
    assert "scrypt" not in out.lower() and "hash" not in out.lower()
    assert run(monkeypatch, path, "remove", "bob") == 0
    assert rows(path, "select username from accounts") == [("ann",)]


def test_the_password_is_never_an_argument(monkeypatch, tmp_path, fast_scrypt):
    with pytest.raises(SystemExit) as stop:
        run(monkeypatch, tmp_path / "accounts.db", "add", "ann", "--role", "admin",
            "--password", PASSWORD)
    assert stop.value.code == 2
    assert not (tmp_path / "accounts.db").exists()


def test_the_prompt_asks_twice(monkeypatch, tmp_path, capsys, fast_scrypt):
    path = tmp_path / "accounts.db"
    answers = iter([PASSWORD, PASSWORD + "x"])
    monkeypatch.setattr(access.getpass, "getpass", lambda *_a, **_k: next(answers))
    assert run(monkeypatch, path, "add", "ann", "--role", "admin") != 0
    assert "do not match" in capsys.readouterr().err
    assert rows(path, "select count(*) from accounts") == [(0,)]
    answers = iter([PASSWORD, PASSWORD])
    monkeypatch.setattr(access.getpass, "getpass", lambda *_a, **_k: next(answers))
    assert run(monkeypatch, path, "add", "ann", "--role", "admin") == 0
    assert rows(path, "select count(*) from accounts") == [(1,)]


def test_the_command_refuses_bad_input(monkeypatch, tmp_path, capsys, fast_scrypt):
    path = tmp_path / "accounts.db"
    ok = PASSWORD + "\n"
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--password-stdin",
               stdin="short\n") != 0
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--password-stdin",
               stdin="x" * 257 + "\n") != 0  # the sign-in form accepts at most 256
    assert run(monkeypatch, path, "add", "Bad Name!", "--role", "admin", "--password-stdin",
               stdin=ok) != 0
    assert run(monkeypatch, path, "add", "x" * 65, "--role", "admin", "--password-stdin",
               stdin=ok) != 0
    with pytest.raises(SystemExit):
        run(monkeypatch, path, "add", "ann", "--role", "root", "--password-stdin", stdin=ok)
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--password-stdin",
               stdin="") != 0  # nothing on stdin
    assert rows(path, "select count(*) from accounts") == [(0,)]
    assert run(monkeypatch, path, "add", "ann", "--role", "admin", "--password-stdin",
               stdin=ok) == 0
    assert run(monkeypatch, path, "add", "ann", "--role", "auditor", "--password-stdin",
               stdin=ok) != 0  # already there
    assert run(monkeypatch, path, "remove", "nobody") != 0
    assert run(monkeypatch, path, "password", "nobody", "--password-stdin", stdin=ok) != 0
    assert PASSWORD not in capsys.readouterr().err


def test_usernames_are_lower_case(monkeypatch, tmp_path, fast_scrypt):
    path = tmp_path / "accounts.db"
    assert run(monkeypatch, path, "add", " Ann ", "--role", "admin", "--password-stdin",
               stdin=PASSWORD + "\n") == 0
    assert rows(path, "select username from accounts") == [("ann",)]


def test_changing_a_password_or_removing_an_account_ends_its_sessions(
    monkeypatch, tmp_path, fast_scrypt
):
    path = tmp_path / "accounts.db"
    for name in ("ann", "bob"):
        assert run(monkeypatch, path, "add", name, "--role", "admin", "--password-stdin",
                   stdin=PASSWORD + "\n") == 0
    store = access._Store(path)
    keep = store.new_session("bob", store.credentials("bob")[1])
    gone_by_password = store.new_session("ann", store.credentials("ann")[1])
    assert keep and gone_by_password
    store.close()
    assert run(monkeypatch, path, "password", "ann", "--password-stdin",
               stdin="another long password\n") == 0
    store = access._Store(path)
    assert store.account_for_session(access._hash_token(gone_by_password)) is None
    assert store.account_for_session(access._hash_token(keep)) is not None
    store.close()
    assert run(monkeypatch, path, "remove", "bob") == 0
    store = access._Store(path)
    assert store.account_for_session(access._hash_token(keep)) is None
    assert rows(path, "select count(*) from sessions") == [(0,)]
    store.close()


def test_module_runs_as_a_command_without_the_app(tmp_path):
    env = {**os.environ, "JEVCITY_ACCOUNTS_PATH": str(tmp_path / "accounts.db")}
    done = subprocess.run(
        [sys.executable, "-m", "jevcity.api.access", "list"],
        cwd=ROOT, env=env, capture_output=True, text=True, timeout=120, check=False,
    )
    assert done.returncode == 0, done.stderr
    probe = subprocess.run(
        [sys.executable, "-c",
         "import sys, jevcity.api.access; print('jevcity.api.app' in sys.modules)"],
        cwd=ROOT, env=env, capture_output=True, text=True, timeout=120, check=False,
    )
    assert probe.stdout.strip() == "False", probe.stderr
    if os.name != "nt":  # Windows has no POSIX file modes
        assert stat.S_IMODE((tmp_path / "accounts.db").stat().st_mode) == 0o600


# --- roles ----------------------------------------------------------------------


def test_role_permissions_are_the_specified_ones():
    every = set(Permission)
    assert access.ROLE_PERMISSIONS[Role.ADMIN] == every
    assert access.ROLE_PERMISSIONS[Role.MANAGER] == every
    assert access.ROLE_PERMISSIONS[Role.OPERATOR] == {Permission.REPORT, Permission.RESOLVE}
    assert access.ROLE_PERMISSIONS[Role.REVIEWER] == {Permission.DECIDE, Permission.VERIFY}
    assert access.ROLE_PERMISSIONS[Role.AUDITOR] == {Permission.VERIFY}
    assert set(access.ROLE_PERMISSIONS) == set(Role)
