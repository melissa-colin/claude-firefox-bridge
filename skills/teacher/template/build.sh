#!/bin/bash
# Builds the whole course: slides, then script (which reads the slide numbers in slides.aux).
# Usage: ./build.sh   (from the work folder)
set -e
cd "$(dirname "$0")"
mkdir -p build/full/chapitres
cp preamble-*.tex lang.tex slides.tex script.tex build/full/; cp chapitres/*.tex build/full/chapitres/; [ -d figs ] && cp -r figs build/full/ || true
cd build/full
for i in 1 2; do pdflatex -interaction=nonstopmode -halt-on-error slides.tex > /dev/null || { grep -A5 '^!' slides.log; exit 1; }; done
for i in 1 2; do pdflatex -interaction=nonstopmode -halt-on-error script.tex > /dev/null || { grep -A5 '^!' script.log; exit 1; }; done
echo "slides: $(pdfinfo slides.pdf | grep Pages)"; echo "script: $(pdfinfo script.pdf | grep Pages)"
echo "Overfull vbox: $(grep -ac 'Overfull \\vbox' slides.log || true)"
echo "?? references in the script: $(pdftotext script.pdf - | grep -c '??' || true)"
