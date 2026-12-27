# Start command on Render, run as `sh /etc/secrets/start.sh` in the folder of the repository.
# The files in /etc/secrets are made by `deploy.sh` in this folder.
set -e
cp /etc/secrets/server.py server.py
mkdir -p demo
base64 -d /etc/secrets/demo.b64 | tar -xzf - -C demo
JEVCITY_DEMO_ACCESS="$(cat /etc/secrets/access.json)"
JEVCITY_FORWARD_KEY="$(cat /etc/secrets/forward-key)"
# Without a key the server would answer everybody, and would take all visitors for one.
[ -n "$JEVCITY_FORWARD_KEY" ] || { echo "the forward key is empty" >&2; exit 1; }
export JEVCITY_DEMO_ACCESS JEVCITY_FORWARD_KEY
# The free size has a tenth of a processor. More math threads than one only wait for each other.
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
exec uvicorn server:app --host 0.0.0.0 --port "$PORT" --no-access-log
