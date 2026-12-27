#!/bin/bash
# Usage: ./test-chapter.sh 03   builds chapter 03 alone in build/c03/
set -e
N="$1"; HERE="$(cd "$(dirname "$0")" && pwd)"; B="$HERE/build/c$N"
mkdir -p "$B/chapitres"
cp "$HERE"/preamble-*.tex "$HERE/lang.tex" "$B/"; [ -d "$HERE/figs" ] && cp -r "$HERE/figs" "$B/" || true
cp "$HERE/chapitres/c$N-slides.tex" "$HERE/chapitres/c$N-script.tex" "$B/chapitres/"
cd "$B"
printf '%s\n' '\documentclass[aspectratio=169,11pt]{beamer}' '\input{preamble-slides}' '\begin{document}' "\\input{chapitres/c$N-slides}" '\end{document}' > slides.tex
printf '%s\n' '\documentclass[12pt]{article}' '\input{preamble-script}' '\begin{document}' "\\input{chapitres/c$N-script}" '\end{document}' > script.tex
for i in 1 2; do pdflatex -interaction=nonstopmode -halt-on-error slides.tex > slides.log.txt 2>&1 || { grep -an -A5 '^!' slides.log; exit 1; }; done
for i in 1 2; do pdflatex -interaction=nonstopmode -halt-on-error script.tex > script.log.txt 2>&1 || { grep -an -A5 '^!' script.log; exit 1; }; done
echo "Slides: $(pdfinfo slides.pdf | grep Pages)"
echo "Script: $(pdfinfo script.pdf | grep Pages)"
grep -aE "undefined|Overfull \\\\vbox|Overfull \\\\hbox \([0-9]{2,}" slides.log script.log | head -30 || true
grep -c "??" <(pdftotext script.pdf -) && echo "WARNING: ?? references in the script" || true
