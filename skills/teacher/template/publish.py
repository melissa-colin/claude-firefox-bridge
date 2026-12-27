#!/usr/bin/env python3
"""Puts a finished course in the folder that Sidepaw reads.

Usage, from the work folder, after ./build.sh:
    python3 publish.py <slug>           # writes the course
    python3 publish.py <slug> --check   # checks it, writes nothing
Refuses an incomplete contexte.md, or a script that does not match the slides.
The folder: $SIDEPAW_COURSES, else the one chosen when Sidepaw was installed, else ~/Sidepaw/courses.
"""
import datetime, filecmp, json, os, re, shutil, subprocess, sys, tarfile, tempfile, unicodedata
from pathlib import Path

SECTIONS = ['Subject', 'Goal and deadline', 'Audience and level', 'Sources', 'Choices made', 'Plan', 'Doubtful points']


def stop(msg):
    sys.exit(f'ERROR: {msg}')


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def course_root():
    if os.environ.get('SIDEPAW_COURSES'):
        return Path(os.environ['SIDEPAW_COURSES']).expanduser()
    state = Path(os.environ.get('CLAUDE_FIREFOX_BRIDGE_DIR', Path.home() / '.claude-firefox-bridge'))
    try:
        chosen = json.loads((state / 'config.json').read_text()).get('courses')
    except (OSError, ValueError):
        chosen = None
    return Path(chosen).expanduser() if chosen else Path.home() / 'Sidepaw' / 'courses'


def phrases():
    """The fixed phrases of the narration, as written in lang.tex."""
    found = dict(re.findall(r'\\newcommand\{\\(courselang|say\w+)\}\{([^{}]*)\}', Path('lang.tex').read_text()))
    missing = {'courselang', 'saygoto', 'saypause', 'sayresume', 'saybreak', 'saygoon'} - found.keys()
    if missing:
        stop('lang.tex does not define ' + ', '.join(sorted(missing)))
    return found


def check_context(f):
    if not f.exists():
        stop('contexte.md is missing (start from context-template.md)')
    t = re.sub(r'<!--.*?-->', '', f.read_text(), flags=re.S)
    if '{{' in t:
        stop('contexte.md still has {{fields}} to fill in')
    parts = dict(re.findall(r'^## (.+?)\s*\n(.*?)(?=^## |\Z)', t, re.S | re.M))
    empty = [s for s in SECTIONS if len(parts.get(s, '').strip()) < 3]
    if empty:
        stop('missing or empty sections in contexte.md: ' + ', '.join(empty))
    return t


def compact(s):
    return re.sub(r'\W+', '', unicodedata.normalize('NFKC', s)).lower()


def chapter_titles():
    titles = set()
    for f in sorted(Path('chapitres').glob('*script.tex')):
        for t in re.findall(r'^\\chapitre\{(.*)\}\s*$', f.read_text(), re.M):
            titles.add(compact(re.sub(r'\\[a-zA-Z]+', '', t)))
    return titles


def spaced(phrase):
    """A phrase as a pattern: LaTeX may break the line or change the apostrophe."""
    return r'\s+'.join(re.escape(w).replace("'", "['’]") for w in phrase.split())


def read_script(pdf, say):
    """Cuts the narration: one entry per slide, made of voice and pause pieces."""
    text = run('pdftotext', '-layout', str(pdf), '-').replace('\f', '\n\n')
    text = re.sub(r'^[ \t]*(Slide \d+\.[^\n]*)$', r'\n\1\n', text, flags=re.M)
    paragraphs = [re.sub(r'\s+', ' ', p).strip() for p in re.split(r'\n[ \t]*\n', text) if p.strip()]
    titles, slides, chapter = chapter_titles(), [], ''
    for p in paragraphs:
        m = re.fullmatch(r'Slide (\d+)\.', p)
        if m:
            slides.append({'slide': int(m[1]), 'chapitre': chapter, 'titre': '', 'text': []})
            continue
        if compact(p) in titles:
            chapter = p.rstrip('.')
            continue
        if not slides:
            continue
        s = slides[-1]
        m = re.match(spaced(say['saygoto']) + r' \d+ ?: (.*)', p)
        if m and not s['titre']:
            s['titre'] = m[1].rstrip('.')  # spoken as a title: Sidepaw changes the slides by itself
            continue
        s['text'].append(p)
    for s in slides:
        t, s['morceaux'] = '\n\n'.join(s.pop('text')), []
        for i, piece in enumerate(re.split(spaced(say['saypause']), t)):
            if i:
                task, *rest = re.split(spaced(say['sayresume']), piece, maxsplit=1)
                s['morceaux'].append({'type': 'pause', 'texte': task.strip()})
                piece = rest[0] if rest else ''
            if piece.strip():
                s['morceaux'].append({'type': 'voix', 'texte': piece.strip()})
    return slides


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1 or not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,79}', args[0]):
        stop('give a simple slug, for example: publish.py linear-algebra')
    slug, dry = args[0], '--check' in sys.argv
    context, say = check_context(Path('contexte.md')), phrases()
    slides_pdf, script_pdf = Path('build/full/slides.pdf'), Path('build/full/script.pdf')
    for f in (slides_pdf, script_pdf):
        if not f.exists():
            stop(f'{f} is missing: run ./build.sh')
    info = run('pdfinfo', '-isodates', str(slides_pdf))
    pages = int(re.search(r'Pages:\s+(\d+)', info)[1])
    m = re.search(r'CreationDate:\s+(\S+)', info)
    # pdfinfo writes +01, browsers want +01:00
    made = re.sub(r'([+-]\d\d)$', r'\1:00', m[1]) if m else datetime.datetime.now().astimezone().isoformat(timespec='seconds')
    slides = read_script(script_pdf, say)
    if [s['slide'] for s in slides] != list(range(1, pages + 1)):
        stop(f'the script has {len(slides)} slides and the PDF {pages} pages, or the order is wrong')
    untitled = [str(s['slide']) for s in slides if not s['titre']]
    if untitled:
        stop('no spoken title found on slides ' + ', '.join(untitled) + ': do the phrases of lang.tex match the script?')
    m = re.search(r'^# (.+)$', context, re.M)
    pauses = sum(x['type'] == 'pause' for s in slides for x in s['morceaux'])
    words = sum(len(x['texte'].split()) for s in slides for x in s['morceaux'])
    course = {'version': 1, 'slug': slug, 'titre': m[1].strip() if m else slug, 'langue': say['courselang'],
              'phrases': {'pause': say['saybreak'], 'reprise': say['saygoon']},
              'produit': made, 'publie': datetime.date.today().isoformat(), 'minutes': max(1, round(words / 150)), 'slides': slides}
    print(f"{course['titre']}: {pages} slides, {pauses} pauses, about {course['minutes']} min")
    if dry:
        return

    root = course_root()
    dest = root / slug
    # Everything is prepared on the local disk first: the course folder may be a network drive.
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        shutil.copy(slides_pdf, t / 'slides.pdf')
        shutil.copy(script_pdf, t / 'script.pdf')
        shutil.copy('contexte.md', t / 'contexte.md')
        (t / 'cours.json').write_text(json.dumps(course, ensure_ascii=False, indent=1))
        (t / 'script.txt').write_text('\n\n'.join(
            '\n\n'.join([f"Slide {s['slide']}: {s['titre']}."] + [
                x['texte'] if x['type'] == 'voix' else f"[Pause] {x['texte']}" for x in s['morceaux']]) for s in slides) + '\n')
        if Path('sources').exists():
            shutil.copytree('sources', t / 'sources', ignore=shutil.ignore_patterns('.git', '__pycache__', 'node_modules', '.env*'))
        with tarfile.open(t / 'latex.tar.gz', 'w:gz') as tar:
            for f in ['slides.tex', 'script.tex', 'lang.tex', 'guidelines.md', 'chapitres', 'figs', *map(str, Path('.').glob('preamble-*.tex'))]:
                if Path(f).exists():
                    tar.add(f)
        files = [f.relative_to(t) for f in t.rglob('*') if f.is_file()]
        for f in files:
            (dest / f).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(t / f, dest / f)
        wrong = [str(f) for f in files if not filecmp.cmp(t / f, dest / f, shallow=False)]
        if wrong:
            stop('bad copy: ' + ', '.join(wrong))
    print(f'Published in {dest} ({len(files)} files)')


main()
