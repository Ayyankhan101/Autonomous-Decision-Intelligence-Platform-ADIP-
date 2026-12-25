#!/bin/sh
# Build the title page (XeLaTeX) and the IEEE-format paper (pdflatex, bibtex). Output: main.pdf
set -e
cd "$(dirname "$0")"
xelatex -interaction=nonstopmode cover.tex >/dev/null
pdflatex -interaction=nonstopmode main.tex >/dev/null
bibtex main >/dev/null
pdflatex -interaction=nonstopmode main.tex >/dev/null
pdflatex -interaction=nonstopmode main.tex >/dev/null
grep -E "Warning.*(undefined|multiply)|Overfull|Error" main.log | head -20 || true
echo "built main.pdf"
