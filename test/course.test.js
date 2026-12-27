'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const U = require('../extension/course/units.js');
const { claudeArgs } = require('../host/chat.js');
const courses = require('../host/courses.js');

const COURSE = { titre: 'Essai', slides: [
  { slide: 1, titre: 'début', morceaux: [{ type: 'voix', texte: 'Passe à la slide 1 : début.\n\nBonjour à toi.' }, { type: 'pause', texte: 'Réponds.' }, { type: 'voix', texte: 'Alors ?' }] },
  { slide: 2, titre: '', morceaux: [{ type: 'pause', texte: 'Dessine.' }, { type: 'voix', texte: 'Alors ?' }] },
  { slide: 3, titre: '', morceaux: [] },
] };

test('a course becomes paragraphs, without the slide announcements', () => {
  const u = U.toUnits(COURSE);
  assert.deepEqual(u.map((x) => `${x.slide} ${x.kind} ${x.text}`), [
    '1 title Essai.', '1 heading Début.', '1 text Bonjour à toi.', '1 pause Petite pause. Réponds.', '1 resume On reprend.', '1 text Alors ?',
    '2 pause Petite pause. Dessine.', '2 resume On reprend.', '2 text Alors ?', '3 text Slide 3.']);
  assert.deepEqual([1, 2, 3].map((s) => U.firstOf(u, s)), [1, 6, 9]);
  const keys = u.map((x) => U.norm(x.text));
  const at = U.makeIndex(keys);
  keys.forEach((_, i) => { const from = Math.max(0, i - 2); assert.equal(at(keys.slice(from, i + 3), i - from), i); });
  assert.equal(at(['inconnu'], 0), -1);
});

test('the question at a pause is shown, without giving the answer away', () => {
  const quiz = (voice, task) => {
    const u = U.toUnits({ titre: 'T', slides: [{ slide: 1, titre: '', morceaux: [{ type: 'voix', texte: voice }, { type: 'pause', texte: task }, { type: 'voix', texte: 'Réponse : parce que.' }] }] });
    return U.quizAt(u, u.findIndex((x) => x.kind === 'pause'));
  };
  const q = quiz('Une longue explication. Pourquoi geler ?', 'Réponds à voix haute.');
  assert.deepEqual([q.question, q.next], ['Pourquoi geler ?', 'Réponse : parce que.']);
  assert.equal(quiz('Les trois S : Sens, Surprise. Clair ?', 'Redis les trois S de mémoire.').question, '');
  assert.equal(quiz('Pourquoi ?', 'Cache la slide et dessine le graphe.').question, '');
  const u = U.toUnits({ titre: 'T', slides: [{ slide: 1, titre: '', morceaux: [{ type: 'voix', texte: 'Quand je dis mets en pause, arrête. Voilà.\n\nOn a fini. Mets en pause, et essaie de tout redire, de mémoire. Puis reprends.\n\nLa suite.' }] }] });
  assert.deepEqual(u.map((x) => x.kind), ['title', 'text', 'stop', 'text']);
  assert.deepEqual(U.quizAt(u, 2), { task: 'Essaie de tout redire, de mémoire.', question: '', next: 'La suite.' });
  assert.match(quiz('Exercice. Question un : a ? Question deux : b ?', 'Réponds par écrit.').question, /Question un/);
  assert.match(quiz('Un QCM. A : oui. B : non.', 'Prends deux minutes.').question, /A : oui/);
});

test('courses are read from their folder only, and Claude cannot change them', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfb-courses-'));
  process.env.SIDEPAW_COURSES = d;
  t.after(() => { delete process.env.SIDEPAW_COURSES; fs.rmSync(d, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(d, 'essai'));
  fs.mkdirSync(path.join(d, 'casse'));
  fs.writeFileSync(path.join(d, 'essai', 'cours.json'), JSON.stringify({ ...COURSE, minutes: 3 }));
  fs.writeFileSync(path.join(d, 'essai', 'contexte.md'), 'But : ZEBRE');
  assert.deepEqual((await courses.listCourses()).courses.map((c) => [c.slug, c.title, c.slides]), [['essai', 'Essai', 3]]);
  for (const slug of ['../essai', '..', '/etc', 'a/b', '']) assert.throws(() => courses.courseDir(slug));
  for (const slug of ['..', '.corbeille', '', 'casse', 'absent']) await assert.rejects(courses.trashCourse(slug), slug);
  await courses.renameCourse('essai', '  Mon\n\u202e nom ');
  assert.equal((await courses.listCourses()).courses[0].title, 'Mon nom');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'essai', 'cours.json'), 'utf8')).titre, 'Essai', 'the text for the voice must not change');
  await courses.renameCourse('essai', ' ');
  assert.equal((await courses.listCourses()).courses[0].title, 'Essai');
  await assert.rejects(courses.renameCourse('../essai', 'x'));
  const { name } = await courses.trashCourse('essai');
  assert.equal((await courses.listCourses()).courses.length, 0);
  for (const bad of ['../essai', 'essai', '..', `../essai.${Date.now()}`]) await assert.rejects(courses.restoreCourse(bad), bad);
  await courses.restoreCourse(name);
  assert.equal((await courses.listCourses()).courses.length, 1);
  const args = claudeArgs({ bridge: '/b', stateDir: '/s', session: 'x', course: 'essai' });
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.match(args[args.indexOf('--system-prompt') + 1], /ZEBRE/);
});
