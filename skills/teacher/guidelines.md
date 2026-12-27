# Guidelines for writing a chapter

## The project
- Subject: {{SUBJECT}}
- Goal and deadline: {{GOAL}}
- Audience, level, and how they learn best: {{AUDIENCE}}
- Sources that have authority: {{SOURCES}}
- Length: {{LENGTH}}
- Exercises: {{EXERCISES}}
- Language: {{LANGUAGE}}

People remember through images, mnemonics and repetition, not quantity. Short, clear and memorable beats complete.

## Files
- Yours: `chapitres/cNN-slides.tex` and `chapitres/cNN-script.tex`, labels starting with `cNN:`. Touch no other file.
- Do not change the preambles or `lang.tex`. Read them for the macros.
- `example-slides.tex` and `example-script.tex` show the style, density and tone to aim for. They are in French: write in the course's language.
- `./test-chapter.sh NN` builds your chapter alone. `python3 check.py` checks that slides and script match.

## Slides
1. Start with `\section{Title}`, then `\begin{frame}\label{cNN:titre}\sectionpage\end{frame}`.
2. Every frame has its own `\label{cNN:xxx}`, right after `\begin{frame}{Title}`.
3. **No overlay** (`\pause`, `\only`, `\onslide`, `\uncover`, `<2->`, `allowframebreaks`): one frame is one page, or the numbers are wrong.
4. At most one badge, on the first line: `\mnemomark`, `\exomark` (exercise), `\solmark` (solution), `\piegemark` (pitfall), `\recapmark`, `\tpmark` (practice), `\beyond` (goes beyond the sources: be honest about it).
5. Boxes: `defbox`, `thmbox`, `intuibox`, `warnbox`, `exobox`, `solbox`, `exambox`, `mnemobox`, `retenir`, with an optional title in brackets. A title with a comma, `=` or maths needs double braces: `[{{Title, like this}}]`.
   TikZ styles: `neuron`, `inneuron`, `outneuron`, `blockbox`, `arr`. Colours: bleu, orange, vert, rouge, violet, gris, and each with `clair`.
6. An exercise and its solution are never on the same slide: `\exomark`, then `\solmark` on the next one. The solution says why the right answer is right, and why each wrong one is wrong.
7. Nothing overflows. Turn the pages into PNG with `pdftoppm -r 60 -png` and **look at all of them**: no overlap, no cut text. One idea per slide.
8. Visual first: accurate diagrams, labels on the drawing, little text.
9. Never invent a reference or a figure. What cannot be checked is not written.

## Content
- For each key idea: one striking image and one mnemonic that is both correct and easy. One metaphor for the whole chapter beats ten.
- Go from a concrete example to the general case, and justify each step. Check every calculation with a script.
- End with a recap slide: the chapter on one slide.

## Narration
It is read by a voice, exactly as written. It sounds like a teacher speaking: warm, direct, short sentences.
1. Start with `\chapitre{Title}`.
2. For **every** frame, in the same order: `\slide{cNN:xxx}{title as spoken}`, then the text. Do not write "go to the next slide": Sidepaw changes the slides by itself.
3. No formula, symbol or abbreviation: everything in words, as you would say it.
4. Only paragraphs of prose: no list, table or footnote.
5. Describe the drawing to guide the eye: "look at the bottom left: the curve starts flat...".
6. Pauses with `\pauseaudio{...}`, about every 3 or 4 slides, and after every exercise. Sidepaw stops there and shows the text, and Claude corrects the written answer. So **write the whole question inside the macro**, never the answer: `\pauseaudio{Why does the gradient vanish with a sigmoid? Answer in one sentence.}`
7. 50 to 140 words per slide. Explain and add, do not read the slide.

## Before you finish
`./test-chapter.sh NN` and `python3 check.py` are clean, all slides looked at, facts checked again. Report: slides, exercises, minutes, sources used, choices made, doubtful points.
