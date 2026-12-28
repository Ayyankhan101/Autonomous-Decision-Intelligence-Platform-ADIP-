#!/usr/bin/env bash
# Put the Laya model on AWS Lambda, where the server of the public demo asks it for its answers.
#
#   deploy/aws/laya/deploy.sh <model folder>           convert the model, build the image, upload it, start it
#   deploy/aws/laya/deploy.sh <model folder> --build   only convert and build, to try it on this computer
#
# <model folder> is one that `evals/finetune_laya.py` made, or the original from the Hugging Face cache.
# Needs Docker, `aws login`, and in $PYTHON the packages that `convert.py` names.
#
# Cost: only the seconds in which the model works, about 0.00004 US dollars for each second, and about
# 0.10 a month for the stored image. Nothing while nobody visits the demo.
#
# The function has no public address. AWS runs it only for a signed request, and the key that signs may
# do nothing but run this one function. The key is made once. It stays in ~/.jevcity/laya-on-aws.env, and
# `deploy/aws/deploy.sh` gives it to the server. To take the access away: aws iam delete-access-key.
# The server asks the three questions of a case at once, each in its own copy. At most four copies run at the
# same time, so a mistake or a stolen key cannot become expensive (14 US dollars a day at most).
set -euo pipefail

SOURCE="${1:?which model folder?}"
HERE="$(cd "$(dirname "$0")" && pwd)"
PYTHON="${PYTHON:-python3}"
NAME="${LAYA_FUNCTION:-jevcity-laya}"
MEMORY="${LAYA_MEMORY:-3008}"  # MB, the most that a new AWS project may use. It comes with 1.7 processors
CALLER="$NAME-caller"
SETTINGS="$HOME/.jevcity/laya-on-aws.env"
BUILD="$HOME/.jevcity/laya-image/$(basename "$SOURCE")"
umask 077
export AWS_REGION="${JEVCITY_AWS_REGION:-ap-southeast-2}" AWS_PAGER=""

mkdir -p "$BUILD"
[ -f "$BUILD/model/source.json" ] || "$PYTHON" "$HERE/convert.py" "$SOURCE" "$BUILD/model"
cp "$HERE/app.py" "$HERE/requirements.txt" "$HERE/Dockerfile" "$BUILD/"
chmod -R a+rX "$BUILD"  # Lambda does not run as root
# Without the two notes about the build the image is a single plain one, which is what Lambda takes.
docker build --quiet --platform linux/arm64 --provenance=false --sbom=false --tag "$NAME" "$BUILD" > /dev/null
echo "image $NAME"
[ "${2:-}" != "--build" ] || exit 0

ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com"
if ! aws ecr describe-repositories --repository-names "$NAME" > /dev/null 2>&1; then
  aws ecr create-repository --repository-name "$NAME" --image-scanning-configuration scanOnPush=true > /dev/null
  aws ecr put-lifecycle-policy --repository-name "$NAME" --lifecycle-policy-text \
    '{"rules":[{"rulePriority":1,"description":"keep the last two images","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":2},"action":{"type":"expire"}}]}' > /dev/null
fi
# A sign-in for this upload only, not one that stays in the settings of Docker.
DOCKER_CONFIG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/laya-docker.XXXXXX")"
trap 'rm -rf "$DOCKER_CONFIG_DIR"' EXIT
HOST="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
TAG="$(date -u +%Y%m%d-%H%M%S)"
aws ecr get-login-password |
  DOCKER_HOST="$HOST" docker --config "$DOCKER_CONFIG_DIR" login --username AWS --password-stdin "$REGISTRY" > /dev/null 2>&1
docker tag "$NAME" "$REGISTRY/$NAME:$TAG"
echo "uploading"
DOCKER_HOST="$HOST" docker --config "$DOCKER_CONFIG_DIR" push --quiet "$REGISTRY/$NAME:$TAG" > /dev/null
docker rmi "$REGISTRY/$NAME:$TAG" > /dev/null

if ! aws iam get-role --role-name "$NAME" > /dev/null 2>&1; then
  aws iam create-role --role-name "$NAME" --description "The Laya function of JevCity: may write its log" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' > /dev/null
  aws iam attach-role-policy --role-name "$NAME" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
  aws logs create-log-group --log-group-name "/aws/lambda/$NAME"
  aws logs put-retention-policy --log-group-name "/aws/lambda/$NAME" --retention-in-days 14
  sleep 10  # a new role is not known everywhere at once
fi

if aws lambda get-function --function-name "$NAME" > /dev/null 2>&1; then
  aws lambda update-function-code --function-name "$NAME" --image-uri "$REGISTRY/$NAME:$TAG" > /dev/null
  aws lambda wait function-updated-v2 --function-name "$NAME"
  aws lambda update-function-configuration --function-name "$NAME" --memory-size "$MEMORY" > /dev/null
  aws lambda wait function-updated-v2 --function-name "$NAME"
else
  aws lambda create-function --function-name "$NAME" --package-type Image --code "ImageUri=$REGISTRY/$NAME:$TAG" \
    --role "arn:aws:iam::$ACCOUNT:role/$NAME" --architectures arm64 --memory-size "$MEMORY" --timeout 60 > /dev/null
  aws lambda wait function-active-v2 --function-name "$NAME"
fi
aws lambda put-function-concurrency --function-name "$NAME" --reserved-concurrent-executions 4 > /dev/null

if ! aws iam get-user --user-name "$CALLER" > /dev/null 2>&1; then
  aws iam create-user --user-name "$CALLER" > /dev/null
fi
aws iam put-user-policy --user-name "$CALLER" --policy-name run-laya --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"lambda:InvokeFunction\",\"Resource\":\"arn:aws:lambda:$AWS_REGION:$ACCOUNT:function:$NAME\"}]}"
if [ ! -s "$SETTINGS" ]; then
  aws iam create-access-key --user-name "$CALLER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text |
    { read -r id secret
      printf 'JEVCITY_LAYA_FUNCTION=%s\nJEVCITY_LAYA_REGION=%s\nJEVCITY_LAYA_KEY_ID=%s\nJEVCITY_LAYA_SECRET=%s\n' \
        "$NAME" "$AWS_REGION" "$id" "$secret" > "$SETTINGS"; }
fi

aws lambda invoke --function-name "$NAME" --cli-binary-format raw-in-base64-out --cli-read-timeout 70 \
  --payload '{"warm": 0}' /dev/stdout --query FunctionError --output text
echo
echo "ready. To give it to the server: deploy/aws/deploy.sh"
