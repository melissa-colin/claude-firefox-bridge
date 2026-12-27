'use strict';

// Courses made by the /teacher skill: one folder each, with cours.json (narration cut by slide
// and by pause), slides.pdf and contexte.md. Read only.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const root = () => process.env.SIDEPAW_COURSES || path.join(os.homedir(), 'gdrive', '.cours-teacher');

function courseDir(slug) {
  if (!SLUG.test(slug || '')) throw new Error('Bad course name.');
  return path.join(root(), slug);
}

async function readCourse(slug) {
  const c = JSON.parse(await fs.promises.readFile(path.join(courseDir(slug), 'cours.json'), 'utf8'));
  if (!Array.isArray(c.slides) || !c.slides.length) throw new Error(`Empty course: ${slug}`);
  return c;
}

async function listCourses() {
  let names;
  try { names = await fs.promises.readdir(root()); } catch { return { root: root(), courses: null }; }
  const found = await Promise.all(names.filter((n) => SLUG.test(n)).map(async (slug) => {
    try {
      const c = await readCourse(slug);
      return { slug, title: c.titre, date: c.publie, minutes: c.minutes, slides: c.slides.length };
    } catch { return null; }
  }));
  return { root: root(), courses: found.filter(Boolean) };
}

// The course folder may be on a slow network drive: work on a local copy of the slides.
async function localSlides(slug, cache) {
  const source = path.join(courseDir(slug), 'slides.pdf');
  const st = await fs.promises.stat(source);
  const file = path.join(cache, `${slug}-${st.size}-${Math.round(st.mtimeMs)}.pdf`);
  if (!fs.existsSync(file)) {
    await fs.promises.mkdir(cache, { recursive: true, mode: 0o700 });
    for (const old of await fs.promises.readdir(cache)) {
      if (old.replace(/-\d+-\d+\.pdf$/, '') === slug) await fs.promises.rm(path.join(cache, old), { force: true });
    }
    const part = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    await fs.promises.copyFile(source, part);
    await fs.promises.rename(part, file);
  }
  return file;
}

async function slideImage(slug, slide, cache) {
  if (!Number.isInteger(slide) || slide < 1) throw new Error('Bad slide number.');
  const pdf = await localSlides(slug, cache);
  return new Promise((resolve, reject) => {
    execFile('pdftoppm', ['-f', String(slide), '-l', String(slide), '-singlefile', '-scale-to-x', '1920', '-scale-to-y', '-1', '-png', pdf],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 30000 }, (e, out) => {
        if (e && e.code === 'ENOENT') reject(new Error('pdftoppm is not installed (package poppler-utils).'));
        else if (e || !out.length) reject(new Error(`Slide ${slide} cannot be shown.`));
        else resolve(`data:image/png;base64,${out.toString('base64')}`);
      });
  });
}

function coursePrompt(slug) {
  let context = '';
  try { context = fs.readFileSync(path.join(courseDir(slug), 'contexte.md'), 'utf8').slice(0, 40000); } catch { /* old course */ }
  return `

The user is following a spoken course with slides, and paused it to ask you something. You are the teacher of this course.
- A [Course: ...] block before their message gives the slide on screen and what the voice said on it. "This", "here" mean that slide.
- Answer first, in a few short sentences, in the course's language. Use the course's own notations, images and mnemonics.
- The current folder holds the course: script.txt (whole narration), slides.pdf (Read it with pages to see a slide), contexte.md, sources/. You can read it with Read, Grep and Glob, not change it.
- Check sources/ before you state a precise fact or number. Say so when the answer is not in the sources, or if the course seems wrong.
${context ? `\nContext written by the author of the course:\n${context}` : ''}`;
}

async function answer(op, args, cache) {
  if (op === 'list') return listCourses();
  if (op === 'open') return readCourse(args.slug);
  if (op === 'slide') return slideImage(args.slug, args.slide, cache);
  throw new Error(`Unknown course request: ${op}`);
}

module.exports = { answer, courseDir, coursePrompt, listCourses, slideImage };
