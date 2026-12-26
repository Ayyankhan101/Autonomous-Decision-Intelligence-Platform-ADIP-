#!/usr/bin/env bash
# Put the JevCity demo on Vercel with the login of the Vercel CLI.
#
#   deploy/vercel/deploy.sh --build   only make the folder and print its path
#   deploy/vercel/deploy.sh           make the folder and deploy it to production (public)
#   deploy/vercel/deploy.sh --new-logins   the same, with new passwords; everyone is signed out
#   deploy/vercel/deploy.sh --add-logins   the same, with the accounts that are new in logins.py;
#                                          the other passwords stay, but everyone is signed out
#
# The site asks for a sign-in. The passwords are in ~/.jevcity/vercel-logins.txt on this computer.
# Vercel only gets their hashes, in the encrypted setting JEVCITY_DEMO_ACCESS.
#
# The upload is a new temporary folder with the committed code, the built pages and a copy of the
# demo databases. Nothing else of this checkout is sent, so uncommitted files stay here.
set -euo pipefail

case "${1:-}" in
  "" | --build | --new-logins | --add-logins) ;;
  *) echo "unknown option: $1" >&2; exit 2 ;;
esac

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$REPO/deploy/vercel"
PROJECT="${VERCEL_PROJECT:-jevcity}"
AUDIT="${DEMO_AUDIT:-$HOME/.jevcity/demo-audit.db}"
HISTORY="${AUDIT%.db}-history.db"
LOGINS="$HOME/.jevcity/vercel-logins.txt"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/jevcity-vercel.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT  # it holds a copy of the demo databases, and later a short-lived token

git -C "$REPO" archive HEAD jevcity adip vision datasets/jevcity dashboard/src/data | tar -xf - -C "$OUT"
[ -z "$(git -C "$REPO" status --porcelain -- dashboard ':!dashboard/e2e')" ] ||
  { echo "dashboard/ has uncommitted changes: commit them first" >&2; exit 1; }
(cd "$REPO/dashboard" && node_modules/.bin/vite build --outDir "$OUT/dashboard/dist" --logLevel warn)

# A consistent copy, also while a local server writes to the databases.
mkdir "$OUT/demo"
for file in "$AUDIT" "$HISTORY"; do
  [ -f "$file" ] || { echo "no demo database: $file" >&2; exit 1; }
done
sqlite3 "$AUDIT" ".backup '$OUT/demo/audit.db'"
sqlite3 "$HISTORY" ".backup '$OUT/demo/audit-history.db'"

cp "$HERE/server.py" "$HERE/vercel.json" "$HERE/requirements.txt" "$OUT/"
echo "3.13" > "$OUT/.python-version"
echo "folder: $OUT ($(du -sh "$OUT" | cut -f1))"
[ "${1:-}" != "--build" ] || { trap - EXIT; exit 0; }

cd "$OUT"
vercel link --yes --project "$PROJECT"
SETTINGS="$(vercel env ls production 2>&1)" || { printf '%s\n' "$SETTINGS" >&2; exit 1; }
KEEP=""
[ "${1:-}" != "--add-logins" ] || KEEP="$LOGINS"
if [ "${1:-}" = "--new-logins" ] || [ -n "$KEEP" ] || [[ "$SETTINGS" != *JEVCITY_DEMO_ACCESS* ]]; then
  rm -f "$LOGINS.new"
  ACCESS="$(cd "$REPO" && PYTHONPATH="$REPO" .venv/bin/python deploy/vercel/logins.py "$LOGINS.new" ${KEEP:+"$KEEP"})"
  printf '%s' "$ACCESS" | vercel env add JEVCITY_DEMO_ACCESS production --sensitive --force
  # The live site keeps the old passwords until the deployment below is ready. An .old file that is
  # still here belongs to a deployment that failed, so it holds the live passwords: keep it.
  [ ! -f "$LOGINS" ] || [ -f "$LOGINS.old" ] || mv "$LOGINS" "$LOGINS.old"
  mv "$LOGINS.new" "$LOGINS"
  echo "passwords: $LOGINS"
fi
vercel deploy --prod --yes
rm -f "$LOGINS.old"
