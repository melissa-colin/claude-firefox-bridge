---
name: teacher
description: Makes a spoken course on any subject, in any language - Beamer slides with diagrams and mnemonics, and a narration cut by slide and by pause, that Sidepaw plays in Firefox with the slides changing by themselves. Use on /teacher, or when the user asks for a course to listen to, revision slides, or an audio lesson on a topic.
---

# /teacher: a spoken course with slides

You produce a course in one folder, read by the Courses page of Sidepaw (a Firefox extension):
- `slides.pdf`: very visual 16:9 Beamer slides (TikZ, mnemonics, pitfalls, recaps, optional exercises);
- the narration, spoken by a natural voice, that comments each slide like a good teacher and stops for the listener to think;
- `contexte.md`, read by a fresh Claude that answers questions and corrects answers during the course.

Everything you need is in this skill's folder: `template/` and `guidelines.md` (the full rules for whoever writes a chapter).
It needs `pdflatex` with the usual packages, `pdftotext`, `pdftoppm` and `python3`. If one is missing, say so first, with the install command.

## Step 1: ask, in one message, then wait

Skip what the arguments already answer. Number the questions, give each a default, and write in the user's language.
1. **Subject**: what is covered, and what is left out?
2. **Sources**: a folder, PDFs, notes, web pages? Default: your own knowledge, with care about figures.
3. **Goal and deadline**: exam (exact date and format), talk, curiosity, project?
4. **Level**: what is already known, what is hard, and how do they learn best?
5. **Length**: express (1 to 2 hours of audio, the default), standard (4 to 6), or in depth. A course that is too long is not finished: suggest express first.
6. **Exercises**: yes or no, and which kind (multiple choice, open questions, calculations)?
7. **Language** of the course. Default: the one they write in.

## Step 2: prepare the work folder

- Work on a local disk, in `~/sidepaw-work/<slug>/`. The slug has only lower-case letters, digits and hyphens.
- Copy `template/*` there. Copy `lang-en.tex` or `lang-fr.tex` as `lang.tex`. For another language, translate every phrase of `lang-en.tex`.
- Copy `guidelines.md` and fill in "The project". Create `chapitres/` and `sources/`.
- Put every source in `sources/`: text extracted with `pdftotext -layout`, and for web pages a file with the URL and the useful passages. Never change the originals.
- Copy `context-template.md` as `contexte.md`, and fill in what you already know, for a reader who has not seen this conversation.
- Plan 4 to 8 chapters for an express course, priorities first. `c00` is a short opening: title, how the pauses work, plan. Write it yourself.
- Write `slides.tex` and `script.tex`:

```latex
% slides.tex
\documentclass[aspectratio=169,11pt]{beamer}
\input{preamble-slides}
\title{...}\subtitle{...}\date{...}
\begin{document}
\input{chapitres/c00-slides}
\input{chapitres/c01-slides}
\end{document}

% script.tex
\documentclass[12pt]{article}
\input{preamble-script}
\begin{document}
\input{chapitres/c00-script}
\input{chapitres/c01-script}
\end{document}
```

The title slide of `c00` is `\begin{frame}[plain]\label{c00:titre}\titlepage\end{frame}`.

## Step 3: write the chapters

For more than two chapters, use one agent per chapter, all in one message so that they run in parallel. Give each one: the work folder, the order to read `guidelines.md`, the preambles and the example chapter in full, its two files and no other, the precise content with the sources to use, a visual metaphor, the number of slides and minutes, and the final checks.

## Step 4: check and publish

1. `./build.sh`, then `python3 check.py`: no `Overfull \vbox`, no `??`, every chapter in step.
2. Look at a sample of slides as PNG, and check the key figures again.
3. Finish `contexte.md`: choices made, plan with slide numbers, doubtful points.
4. `python3 publish.py <slug>` puts the course in the folder that Sidepaw reads. It refuses an incomplete context, or a script that does not match the slides: fix the cause, never work around it. Run it again after any later change.
5. Tell the user, in a few lines: number of slides and minutes, the plan, the recap slides, the doubtful points, and how to listen: **Sidepaw button in Firefox, then Courses**.

## Always

- Being right comes first: a wrong mnemonic or an invented figure is worse than none.
- Do not assume the user's gender in any text for them.
- The course folder may be synced or shared: put nothing private in it that the course does not need.
