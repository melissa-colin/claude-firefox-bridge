'use strict';

// Course page, background side: passes requests to the bridge program, and tells
// the chat which slide is on screen.

const courseRequests = new Map();
let nextCourseRequest = 1;
let courseNow = null; // { slug, slide, total, title, text }

function askCourse(op, args) {
  if (!port || state.status !== 'connected') return Promise.reject(new Error(browser.i18n.getMessage('notConnected')));
  return new Promise((resolve, reject) => {
    const id = nextCourseRequest++;
    courseRequests.set(id, { resolve, reject, parts: [] });
    port.postMessage({ type: 'course', id, op, args });
  });
}

// Answers come in parts, because a native message holds 1 MB.
function onCourseMessage(msg) {
  const r = courseRequests.get(msg.id);
  if (!r) return;
  if (msg.data) r.parts.push(msg.data);
  if (!msg.last) return;
  courseRequests.delete(msg.id);
  if (msg.error) r.reject(new Error(msg.error));
  else r.resolve(JSON.parse(r.parts.join('')));
}

function courseHostGone() {
  for (const r of courseRequests.values()) r.reject(new Error(browser.i18n.getMessage('err_hostGone')));
  courseRequests.clear();
}

async function openCoursePage() {
  const url = browser.runtime.getURL('course/course.html');
  const [tab] = await browser.tabs.query({ url: `${url}*` });
  if (tab) {
    await browser.tabs.update(tab.id, { active: true });
    await browser.windows.update(tab.windowId, { focused: true });
  } else await browser.tabs.create({ url });
}

browser.runtime.onConnect.addListener((p) => {
  if (p.name !== 'course') return;
  if (p.sender.id !== browser.runtime.id || !p.sender.url.startsWith(browser.runtime.getURL('course/'))) { p.disconnect(); return; }
  p.onDisconnect.addListener(() => { courseNow = null; });
  p.onMessage.addListener((msg) => {
    if (msg.op === 'where') courseNow = msg.where;
    else if (msg.op === 'chat') openCourseChat(msg.slug);
    else {
      askCourse(msg.op, msg.args).then(
        (result) => p.postMessage({ id: msg.id, result }),
        (e) => p.postMessage({ id: msg.id, error: e.message })
      );
    }
  });
});

// Each course has its own conversation, found again the next time.
async function openCourseChat(slug) {
  if (chat.course === slug) return;
  await historyQueue;
  const known = (await readHistory()).find((c) => c.course === slug);
  if (known) await openConversation(known.id);
  else switchTo({ ...newConversation(), course: slug });
}

function coursePrefix() {
  if (!chat.course || !courseNow || courseNow.slug !== chat.course) return '';
  return `[Course: slide ${courseNow.slide} of ${courseNow.total}, "${courseNow.title}". The voice says on this slide:\n${Policy.clip(courseNow.text, 4000)}]\n`;
}
