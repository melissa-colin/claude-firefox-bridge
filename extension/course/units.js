'use strict';

// Turns a course into the list of paragraphs that the voice reads. The same list gives the text sent
// to ElevenReader, so the paragraph being read tells which slide to show and when to stop.

(() => {
  const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 80);

  function toUnits(course) {
    const units = [{ slide: 1, kind: 'title', text: `${course.titre.replace(/[\s.]+$/, '')}.` }];
    for (const s of course.slides) {
      const title = (s.titre || '').replace(/[\s.]+$/, '');
      if (title) units.push({ slide: s.slide, kind: 'heading', text: `${title[0].toUpperCase()}${title.slice(1)}.` });
      for (const m of s.morceaux) {
        if (m.type === 'pause') {
          // The voice says what to do, and is stopped when it starts "On reprend".
          units.push({ slide: s.slide, kind: 'pause', text: `Petite pause. ${m.texte}`.trim().replace(/\n+/g, ' ') });
          units.push({ slide: s.slide, kind: 'resume', text: 'On reprend.' });
          continue;
        }
        for (const p of m.texte.split(/\n\s*\n/)) {
          const text = p.replace(/\s+/g, ' ').trim();
          // Slides change by themselves: no need to announce them.
          if (text && norm(text) && !/^Passe à la slide \d+ ?:/.test(text)) units.push({ slide: s.slide, kind: 'text', text });
        }
      }
      if (!units.some((u) => u.slide === s.slide)) units.push({ slide: s.slide, kind: 'text', text: `Slide ${s.slide}.` });
    }
    return units;
  }

  const toText = (units) => `${units.map((u) => u.text).join('\n\n')}\n`;
  const firstOf = (units, slide) => units.findIndex((u) => u.slide === slide && u.kind !== 'title');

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

  const Units = { norm, toUnits, toText, firstOf, makeIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = Units;
  else globalThis.Units = Units;
})();
