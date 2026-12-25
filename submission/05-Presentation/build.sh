#!/bin/sh
# Build the slides and the printable script. Output: slides.pdf, speaker-script.pdf (needs pandoc)
set -e
cd "$(dirname "$0")"
xelatex -interaction=nonstopmode slides.tex >/dev/null
xelatex -interaction=nonstopmode slides.tex >/dev/null
grep -E "^!|Overfull" slides.log | head || true
echo "built slides.pdf"
# The first line (the title) is dropped: script.tex sets its own title block.
tail -n +2 speaker-script.md | pandoc -f gfm+smart -t latex --shift-heading-level-by=-1 -o script-body.tex
xelatex -interaction=nonstopmode -jobname=speaker-script script.tex >/dev/null
xelatex -interaction=nonstopmode -jobname=speaker-script script.tex >/dev/null
grep -E "^!|Overfull|Missing character" speaker-script.log | head || true
echo "built speaker-script.pdf"
