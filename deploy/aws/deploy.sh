#!/usr/bin/env bash
# Run the server of the public demo as one always-on container on AWS (Lightsail container service).
# Vercel sends the pages and forwards /api to it (`vercel.json` in the root of the repository).
#
#   deploy/aws/deploy.sh            build the image, upload it and start it. The first time this also
#                                   makes the service, which costs $7 a month until it is deleted
#   deploy/aws/deploy.sh --build    only build the image, to try it on this computer
#   deploy/aws/deploy.sh --restart  start the same version again, for a Dashboard with all its open cases
#
# Needs Docker, `aws login` and lightsailctl (`brew install aws/tap/lightsailctl`).
# To end the cost: aws lightsail delete-container-service --service-name jevcity
#
# Exactly one container (scale 1): the simulation is in the memory of the process, so two would show two
# different cities. During an update AWS starts the new one before it stops the old one.
# The image goes to the private image store of the service. It holds the committed code and the demo
# databases. The salted password hashes and the key that Vercel adds to every request are settings of the
# deployment: who can open this AWS project can read them. The passwords stay in
# ~/.jevcity/vercel-logins.txt. When `laya/deploy.sh` has put the Laya model on AWS, the server also gets
# the key that may run it, from ~/.jevcity/laya-on-aws.env. A new version has a new session key, so
# everybody has to sign in again.
set -euo pipefail

case "${1:-}" in
  "" | --build | --restart) ;;
  *) echo "unknown option: $1" >&2; exit 2 ;;
esac

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PYTHON="${PYTHON:-$REPO/.venv/bin/python}"
AUDIT="${DEMO_AUDIT:-$HOME/.jevcity/demo-audit.db}"
LOGINS="$HOME/.jevcity/vercel-logins.txt"
KEY="$HOME/.jevcity/forward-key"
LAYA="$HOME/.jevcity/laya-on-aws.env"
NAME="${LIGHTSAIL_SERVICE:-jevcity}"
umask 077
export AWS_REGION="${JEVCITY_AWS_REGION:-ap-southeast-2}" AWS_PAGER=""

WORK="$(mktemp -d "${TMPDIR:-/tmp}/jevcity-aws.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT  # it holds a copy of the demo databases, the hashes and the key

service() {  # one field of the service. The whole answer would print the settings too
  aws lightsail get-container-services --service-name "$NAME" --query "containerServices[0].$1" --output text
}

wait_for() {  # the states that are right, separated by |
  local state=""
  for _ in $(seq 1 90); do
    state="$(service state)"
    [[ "|$1|" != *"|$state|"* ]] || return 0
    sleep 10
  done
  echo "the service is still $state" >&2
  return 1
}

start() {  # $WORK/deployment.json
  local before after url status
  before="$(service 'currentDeployment.version')"
  aws lightsail create-container-service-deployment --cli-input-json "file://$WORK/deployment.json" > /dev/null
  echo "starting (a few minutes)"
  sleep 10
  wait_for "RUNNING|READY"
  after="$(service 'currentDeployment.version')"
  [ "$after" != "$before" ] ||
    { echo "the new version did not start. Log: aws lightsail get-container-log --service-name $NAME --container-name app" >&2; exit 1; }
  url="$(service url)"
  status="$(printf 'X-JevCity-Key: %s\n' "$(cat "$KEY")" |
    curl -s -o /dev/null -m 60 -w '%{http_code}' -H @- "${url}api/auth/me")" || status=000
  [ "$status" = 200 ] || { echo "$url does not answer with the key of this computer ($status)" >&2; exit 1; }
  url="${url#https://}"
  echo "version $after is ready. The site uses it when vercel.json names ${url%/}"
}

if [ "${1:-}" = "--restart" ]; then
  aws lightsail get-container-services --service-name "$NAME" --output json \
    --query 'containerServices[0].{serviceName: containerServiceName, containers: currentDeployment.containers, publicEndpoint: currentDeployment.publicEndpoint}' \
    > "$WORK/deployment.json"
  start
  exit 0
fi

for file in "$AUDIT" "${AUDIT%.db}-history.db" "$LOGINS"; do  # sqlite3 would make an empty database
  [ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }
done
UVICORN="$(grep -A1 '^name = "uvicorn"' "$REPO/uv.lock" | sed -n 's/version = "\(.*\)"/\1/p')" || true
[ -n "$UVICORN" ] || { echo "no version of uvicorn in uv.lock" >&2; exit 1; }

IMAGE="$WORK/image"
mkdir -p "$IMAGE/demo"
git -C "$REPO" archive HEAD jevcity adip vision datasets/jevcity dashboard/src/data | tar -xf - -C "$IMAGE"
sqlite3 "$AUDIT" ".backup '$IMAGE/demo/audit.db'"  # a consistent copy, also while a local server writes
sqlite3 "${AUDIT%.db}-history.db" ".backup '$IMAGE/demo/audit-history.db'"
cp "$REPO/deploy/vercel/server.py" "$REPO/deploy/aws/start.sh" "$REPO/deploy/aws/Dockerfile" "$IMAGE/"
{ cat "$REPO/deploy/vercel/requirements.txt"; echo "uvicorn==$UVICORN"; } > "$IMAGE/requirements.txt"
chmod -R a+rX "$IMAGE"  # the container does not run as root
# Lightsail runs Intel images. Without the two notes about the build the image is a single plain one.
docker build --quiet --platform linux/amd64 --provenance=false --sbom=false --tag "$NAME:demo" "$IMAGE" > /dev/null
echo "image $NAME:demo"
[ "${1:-}" != "--build" ] || exit 0

(cd "$REPO" && PYTHONPATH="$REPO" "$PYTHON" deploy/vercel/logins.py "$WORK/logins.txt" "$LOGINS") > "$WORK/access.json"
[ -z "$(comm -13 <(sort "$LOGINS") <(sort "$WORK/logins.txt"))" ] ||
  { echo "an account of logins.py is not in $LOGINS: add a line with its name, a tab and a password" >&2; exit 1; }
[ -s "$KEY" ] || openssl rand -hex 32 > "$KEY"

FOUND="$(aws lightsail get-container-services --query "containerServices[?containerServiceName=='$NAME'].state" --output text)"
if [ -z "$FOUND" ]; then
  echo "making the service $NAME in $AWS_REGION (7 US dollars a month)"
  aws lightsail create-container-service --service-name "$NAME" --power nano --scale 1 > /dev/null
fi
wait_for "RUNNING|READY"

(
  # lightsailctl does not know the sign-in of `aws login`. Give it the same short-lived one, here only.
  SIGNIN="$(aws configure export-credentials --format env)"
  eval "$SIGNIN"
  aws lightsail push-container-image --service-name "$NAME" --label app --image "$NAME:demo"
)
PUSHED="$(aws lightsail get-container-images --service-name "$NAME" --query 'sort_by(containerImages, &createdAt)[-1].image' --output text)"
"$PYTHON" - "$NAME" "$PUSHED" "$WORK/access.json" "$KEY" "$LAYA" > "$WORK/deployment.json" <<'PY'
import json
import os
import sys

name, image, access, key, laya = sys.argv[1:]
model = dict(line.split("=", 1) for line in open(laya).read().split()) if os.path.exists(laya) else {}
print(json.dumps({
    "serviceName": name,
    "containers": {"app": {
        "image": image,
        "ports": {"8080": "HTTP"},
        "environment": {
            "JEVCITY_DEMO_ACCESS": open(access).read().strip(),
            "JEVCITY_FORWARD_KEY": open(key).read().strip(),
            "JEVCITY_IDLE_RESTART": os.environ.get("JEVCITY_IDLE_RESTART", "3600"),  # seconds
            **model,
        },
    }},
    # The check of AWS has no key, so the server answers it with 404. A restart after the last visitor
    # takes less than the ten checks after which AWS would call the container broken.
    "publicEndpoint": {"containerName": "app", "containerPort": 8080, "healthCheck": {
        "path": "/api/auth/me", "successCodes": "404",
        "intervalSeconds": 10, "timeoutSeconds": 5, "healthyThreshold": 2, "unhealthyThreshold": 10,
    }},
}))
PY
start
