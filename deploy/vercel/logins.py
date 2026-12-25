"""Make new logins for the public demo. Used by `deploy.sh`.

Writes the passwords to the file given as the argument (readable by its owner only) and prints the
value of JEVCITY_DEMO_ACCESS, which holds salted hashes and a session key but no password.
With an earlier file of this kind as the second argument, the accounts in it keep their passwords.
"""
import json
import os
import secrets
import sys

from jevcity.api.access import Role, hash_password

ACCOUNTS = [
    ("admin", Role.ADMIN, "Demo admin"),
    ("professor", Role.MANAGER, "Professor"),
    ("zari", Role.MANAGER, "Zari"),
]
LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"  # without i, l, o, 0 and 1


def main(path: str, earlier: str | None = None) -> None:
    kept = {}
    if earlier:
        with open(earlier) as file:
            kept = dict(line.rstrip("\n").split("\t") for line in file if "\t" in line)
    accounts, lines = [], ["Logins of the public JevCity demo", ""]
    for username, role, name in ACCOUNTS:
        password = kept.get(username) or "-".join(
            "".join(secrets.choice(LETTERS) for _ in range(4)) for _ in range(4)
        )
        salt, digest = hash_password(password)
        accounts.append({
            "username": username, "name": name, "role": role.value,
            "salt": salt.hex(), "hash": digest.hex(),
        })
        lines.append(f"{username}\t{password}")
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        file.write("\n".join(lines) + "\n")
    print(json.dumps({"key": secrets.token_hex(32), "accounts": accounts}))


if __name__ == "__main__":
    main(*sys.argv[1:])
