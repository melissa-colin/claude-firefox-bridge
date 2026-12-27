'use strict';

// Turns a course into the list of paragraphs that the voice reads. The same list gives the text sent
// to ElevenReader, so the paragraph being read tells which slide to show and when to stop.

(() => {
  const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 80);

  // Older courses also ask for a pause in the middle of a paragraph: "Mets en pause, et redis... Puis reprends."
  // Only as an order that starts a sentence: "quand je dis mets en pause" explains how the course works.
  const STOP = /(?:^|[.!?]\s+)Mets(?:-moi| la lecture)? en pause\b/;

  function toUnits(course) {
    const say = { pause: 'Petite pause.', reprise: 'On reprend.', ...course.phrases };
    const units = [{ slide: 1, kind: 'title', text: `${course.titre.replace(/[\s.]+$/, '')}.` }];
    for (const s of course.slides) {
      const title = (s.titre || '').replace(/[\s.]+$/, '');
      if (title) units.push({ slide: s.slide, kind: 'heading', text: `${title[0].toUpperCase()}${title.slice(1)}.` });
      for (const m of s.morceaux) {
        if (m.type === 'pause') {
          // The voice says what to do, and is stopped when it starts "On reprend".
          units.push({ slide: s.slide, kind: 'pause', task: m.texte.replace(/\s+/g, ' ').trim(), text: `${say.pause} ${m.texte}`.trim().replace(/\s+/g, ' ') });
          units.push({ slide: s.slide, kind: 'resume', text: say.reprise });
          continue;
        }
        for (const p of m.texte.split(/\n\s*\n/)) {
          const text = p.replace(/\s+/g, ' ').trim();
          // Slides change by themselves: no need to announce them.
          if (text && norm(text) && !/^Passe à la slide \d+ ?:/.test(text)) units.push({ slide: s.slide, kind: STOP.test(text) ? 'stop' : 'text', text });
        }
      }
      if (!units.some((u) => u.slide === s.slide)) units.push({ slide: s.slide, kind: 'text', text: `Slide ${s.slide}.` });
    }
    return units;
  }

  const toText = (units) => `${units.map((u) => u.text).join('\n\n')}\n`;
  const firstOf = (units, slide) => units.findIndex((u) => u.slide === slide && u.kind !== 'title');

  // "Answer out loud" says nothing without the question the voice has just read. "Hide the slide and
  // draw the graph again" is complete: a question found nearby would be about something else.
  const VAGUE = /^(?:réponds|réfléchis|fais (?:le|la|les|tes)\b|calcule|prends (?:le temps|ton temps|environ|une|deux|trois|quatre|cinq)|vrai ou faux|(?:note|écris|donne|choisis) (?:ta|tes) réponse|answer\b|think\b|calculate|work (?:it|them) out|take (?:a|one|two|three|four|five)\b|true or false|(?:write|give|choose) your answers?)/i;
  // From memory: showing what was said would give the answer away.
  const RECALL = /mémoire|redi[st]|redire|récite|raconte|de tête|sans regarder|cache|ferme les yeux|memory|recite|say again|redraw|without looking|hide the|close your eyes/i;
  const LISTED = /(?:^|[\s«])(?:Un|Deux|Trois|One|Two|Three|[A-D]|[a-d]|Petit [a-d]) ?:|\bQCM\b|\bQuestion [^:.?]{1,20}:[^]*\bQuestion [^:.?]{1,20}:/;

  // What is asked at a pause, and what the voice says next, which usually is the answer.
  function quizAt(units, at) {
    const stop = units[at].kind === 'stop';
    let task = units[at].task || units[at].text;
    if (stop) {
      task = task.slice(task.search(STOP)).replace(/^[.!?]\s+/, '').replace(/^Mets(?:-moi| la lecture)? en pause(?: ici| maintenant)?[\s,.:]*(?:et |puis )?/, '').replace(/\s*Puis reprends\.$/, '');
      task = task ? task[0].toUpperCase() + task.slice(1) : units[at].text;
    }
    const before = [];
    for (let i = at - 1; i >= 0 && units[i].slide === units[at].slide && units[i].kind === 'text'; i--) before.unshift(units[i].text);
    let question = '';
    if (VAGUE.test(task) && !RECALL.test(task) && before.length) {
      const sentences = before.join(' ').match(/[^.!?]+[.!?]+(?:\s*»)?/g) || [];
      let end = sentences.length;
      while (end > 0 && sentences.length - end < 3 && !sentences[end - 1].includes('?')) end--;
      let start = end;
      while (start > 0 && sentences[start - 1].includes('?') && end - start < 3) start--;
      if (LISTED.test(before.join('\n')) || !sentences.slice(start, end).join('').includes('?')) question = before.join('\n');
      else question = sentences.slice(start).join('').trim();
    }
    let next = '';
    for (let i = at + (stop ? 1 : 2); i < units.length && next.length < 1500 && units[i].kind !== 'pause' && units[i].slide <= units[at].slide + 1; i++) next += `${units[i].text}\n`;
    return { task, question: question.slice(0, 2500), next: next.slice(0, 2000).trim() };
  }

  // Which unit is each paragraph of the page? Short texts come back often ("On reprend."), so the
  // paragraphs whose text is unique in the course serve as anchors for their neighbours.
  function makeIndex(keys) {
    const places = new Map();
    keys.forEach((k, i) => { if (places.has(k)) places.get(k).push(i); else places.set(k, [i]); });
    return (shown, at) => {
      const here = places.get(shown[at]);
      if (!here) return -1;
      if (here.length === 1) return here[0];
      for (let d = 1; d < shown.length; d++) {
        for (const j of [at - d, at + d]) {
          const p = places.get(shown[j]);
          if (p && p.length === 1) {
            const expected = p[0] + (at - j);
            return here.reduce((best, x) => (Math.abs(x - expected) < Math.abs(best - expected) ? x : best));
          }
        }
      }
      return -1;
    };
  }

  const Units = { norm, toUnits, toText, firstOf, quizAt, makeIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = Units;
  else globalThis.Units = Units;
})();
