#!/bin/sh
# Build the one-page proposal. Output: proposal.pdf (needs XeLaTeX)
set -e
cd "$(dirname "$0")"
xelatex -interaction=nonstopmode proposal.tex >/dev/null
xelatex -interaction=nonstopmode proposal.tex >/dev/null
grep -E "^!|Overfull|Missing character" proposal.log | head || true
echo "built proposal.pdf"
