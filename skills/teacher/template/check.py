#!/usr/bin/env python3
"""Checks that slides and script match, for every chapter."""
import re, sys, glob, os
ok = True
for sp in sorted(glob.glob('chapitres/c*-slides.tex')):
    n = re.search(r'c(\d+)-slides', sp).group(1)
    sc = f'chapitres/c{n}-script.tex'
    s = open(sp).read()
    s_nc = re.sub(r'(?<!\\)%.*', '', s)
    frames = re.findall(r'\\begin\{frame\}(.*?)\\end\{frame\}', s_nc, re.S)
    labels, marks = [], []
    for f in frames:
        m = re.search(r'\\label\{([^}]*)\}', f)
        labels.append(m.group(1) if m else None)
        marks.append('exo' if '\\exomark' in f else 'sol' if '\\solmark' in f else '')
    pb = []
    if None in labels: pb.append(f'{labels.count(None)} frame(s) without a label')
    if len(set(labels)) != len(labels): pb.append('duplicate labels')
    for i, mk in enumerate(marks):
        if mk == 'exo' and (i + 1 >= len(marks) or marks[i+1] != 'sol'):
            pb.append(f'exercise {labels[i]} is not followed by a solution')
        if mk == 'sol' and (i == 0 or marks[i-1] not in ('exo', 'sol')):
            pb.append(f'solution {labels[i]} does not follow an exercise')
    if re.search(r'\\pause\b|\\only<|\\onslide|\\uncover|<\d+-|allowframebreaks', s_nc):
        pb.append('overlay found')
    if os.path.exists(sc):
        t = re.sub(r'(?<!\\)%.*', '', open(sc).read())
        sl = re.findall(r'\\slide\{([^}]*)\}', t)
        if sl != labels:
            miss = [l for l in labels if l not in sl]; extra = [l for l in sl if l not in labels]
            pb.append(f'script out of step (missing {miss[:5]}, extra {extra[:5]}, order ok={[l for l in labels if l in sl]==[l for l in sl if l in labels]})')
        if '$' in t: pb.append('$ in the script')
        if re.search(r'\\begin\{(itemize|enumerate|tabular|figure)', t): pb.append('list or table in the script')
        for sym in ['→', '≈', '×', '≤', '≥', '∑', '∇', '⊙']:
            if sym in t: pb.append(f'symbol {sym} in the script')
        words = len(re.sub(r'\\[a-zA-Z]+', ' ', t).split())
        pauses = t.count('\\pauseaudio')
    else:
        pb.append('no script'); words = pauses = 0
    nexo = marks.count('exo')
    nbey = sum('\\beyond' in f for f in frames)
    print(f'c{n}: {len(frames)} slides, {nexo} exercises, {nbey} beyond, {pauses} pauses, ~{words} words ({words/150:.0f} min)'
          + ('' if not pb else '\n   PROBLEMS: ' + ' ; '.join(pb)))
    ok &= not pb
sys.exit(0 if ok else 1)
