#!/usr/bin/env bash
# Run the server of the public demo as one process on Render, on the free plan. Vercel sends the
# pages and forwards /api to it (`deploy/vercel/deploy.sh --forward`).
#
#   deploy/render/deploy.sh --files DIR   only make the secret files in DIR
#   deploy/render/deploy.sh               make them and create the service (needs `render login`)
#   deploy/render/deploy.sh --replace ID  the same, after deleting the service with this id: the CLI
#                                         cannot change the secret files of a service. The site has no
#                                         server for about 3 minutes
#
# Every new service has a new session key, so everybody has to sign in again.
#
# Why not on Vercel: Vercel runs several copies of a function at once, and each has its own simulation.
# Render builds the public main branch of the repository. What is not in the repository goes there as
# secret files, 1 MB together at most: the demo databases, the salted password hashes and the key that
# Vercel adds to every request. The passwords stay the ones in ~/.jevcity/vercel-logins.txt.
# The free plan sleeps after 15 minutes without a request. The next start fills the demo again.
set -euo pipefail

case "${1:-}" in
  "") ;;
  --files | --replace) [ -n "${2:-}" ] || { echo "$1 needs a value" >&2; exit 2; } ;;
  *) echo "unknown option: $1" >&2; exit 2 ;;
esac

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PYTHON="${PYTHON:-$REPO/.venv/bin/python}"
AUDIT="${DEMO_AUDIT:-$HOME/.jevcity/demo-audit.db}"
LOGINS="$HOME/.jevcity/vercel-logins.txt"
KEY="$HOME/.jevcity/forward-key"
SERVER="${JEVCITY_SERVER:-jevcity.onrender.com}"  # where Vercel forwards /api to
umask 077

# Everything that can be wrong is checked before the old service is deleted.
for file in "$AUDIT" "${AUDIT%.db}-history.db" "$LOGINS"; do  # sqlite3 would make an empty database
  [ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }
done
UVICORN="$(grep -A1 '^name = "uvicorn"' "$REPO/uv.lock" | sed -n 's/version = "\(.*\)"/\1/p')" || true
[ -n "$UVICORN" ] || { echo "no version of uvicorn in uv.lock" >&2; exit 1; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/jevcity-render.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/secrets"
[ "${1:-}" != "--files" ] || OUT="$2"
mkdir -p "$OUT" "$WORK/demo"

sqlite3 "$AUDIT" ".backup '$WORK/demo/audit.db'"
sqlite3 "${AUDIT%.db}-history.db" ".backup '$WORK/demo/audit-history.db'"
COPYFILE_DISABLE=1 tar --no-xattrs -cf - -C "$WORK/demo" audit.db audit-history.db | gzip -9 | base64 > "$OUT/demo.b64"
(cd "$REPO" && PYTHONPATH="$REPO" "$PYTHON" deploy/vercel/logins.py "$WORK/logins.txt" "$LOGINS") > "$OUT/access.json"
[ -z "$(comm -13 <(sort "$LOGINS") <(sort "$WORK/logins.txt"))" ] ||
  { echo "an account of logins.py is not in $LOGINS: add a line with its name, a tab and a password" >&2; exit 1; }
[ -s "$KEY" ] || openssl rand -hex 32 > "$KEY"
cp "$KEY" "$OUT/forward-key"
cp "$REPO/deploy/vercel/server.py" "$REPO/deploy/render/start.sh" "$OUT/"
[ "$(cat "$OUT"/* | wc -c)" -lt 1000000 ] || { echo "the secret files are larger than 1 MB" >&2; exit 1; }
[ "${1:-}" != "--files" ] || exit 0
[ "${1:-}" != "--replace" ] || render services delete "$2" --confirm --output json > /dev/null

FILES=()
for file in "$OUT"/*; do FILES+=(--secret-file "$(basename "$file"):$file"); done
render services create --confirm --output json \
  --name "${RENDER_SERVICE:-jevcity}" --type web_service --plan free --region singapore \
  --repo "$(git -C "$REPO" remote get-url origin | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')" \
  --branch main --auto-deploy=false --runtime python --env-var PYTHON_VERSION=3.13.5 \
  --build-command "pip install -r deploy/vercel/requirements.txt uvicorn==$UVICORN && python -m compileall -q jevcity adip vision" \
  --start-command "sh /etc/secrets/start.sh" "${FILES[@]}" > "$WORK/made.json" ||
  { cat "$WORK/made.json"; echo "no new service, so the site may have no server now: run this again without an option" >&2; exit 1; }
read -r ID URL < <("$PYTHON" -c 'import json, sys
made = json.load(open(sys.argv[1]))
print(made["id"], made["serviceDetails"]["url"])' "$WORK/made.json")
echo "service $ID at $URL"
[ "$URL" = "https://$SERVER" ] ||
  { echo "Vercel forwards to $SERVER. Now run: JEVCITY_SERVER=${URL#https://} deploy/vercel/deploy.sh --forward" >&2; exit 1; }

echo "waiting for the first start (about 3 minutes)"
for _ in $(seq 1 60); do
  STATUS="$(printf 'X-JevCity-Key: %s\n' "$(cat "$KEY")" |
    curl -s -o /dev/null -m 20 -w '%{http_code}' -H @- "$URL/api/auth/me")" || STATUS=000
  [ "$STATUS" != 200 ] || { echo "ready"; exit 0; }
  sleep 10
done
echo "no answer yet ($STATUS): look at the logs of $ID" >&2
exit 1
