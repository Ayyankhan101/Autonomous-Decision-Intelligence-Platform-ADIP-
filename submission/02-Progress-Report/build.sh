#!/bin/sh
# Build the progress report. Output: progress.pdf (needs XeLaTeX)
set -e
cd "$(dirname "$0")"
xelatex -interaction=nonstopmode progress.tex >/dev/null
xelatex -interaction=nonstopmode progress.tex >/dev/null
grep -E "^!|Overfull|Missing character" progress.log | head || true
echo "built progress.pdf"
