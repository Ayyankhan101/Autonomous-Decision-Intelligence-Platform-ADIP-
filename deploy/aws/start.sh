# Start command in the container. The server ends itself when the last visitor has left for a while
# (JEVCITY_IDLE_RESTART), and starts again here with a full Dashboard.
# Without a key the server would answer everybody, and would take all visitors for one.
[ -n "$JEVCITY_FORWARD_KEY" ] || { echo "the forward key is empty" >&2; exit 1; }
trap 'kill "$SERVER"; wait "$SERVER"; exit 0' TERM INT
while :; do
  rm -rf /tmp/jevcity-*  # the working copy of the run before
  uvicorn server:app --host 0.0.0.0 --port 8080 --no-access-log --timeout-graceful-shutdown 5 &
  SERVER=$!
  wait "$SERVER"
  echo "the server ended ($?), starting it again"
  sleep 1
done
