#!/bin/sh
# Build the progress report. Output: progress.pdf (needs XeLaTeX)
set -e
cd "$(dirname "$0")"
xelatex -interaction=nonstopmode progress.tex >/dev/null || true
xelatex -interaction=nonstopmode progress.tex >/dev/null || true
grep -E "^!|Overfull|Missing character" progress.log | head || true
echo "built progress.pdf"
