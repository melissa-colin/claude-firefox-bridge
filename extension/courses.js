'use strict';

// Course page, background side: passes requests to the bridge program, and tells
// the chat which slide is on screen.

const courseRequests = new Map();
let nextCourseRequest = 1;
let courseNow = null; // { slug, slide, total, title, text, quiz }
let coursePort = null;
let wantedCourse = null; // the course on screen, whose conversation the chat shows

function tellCourse(msg) {
  if (coursePort && chat.course && courseNow && courseNow.slug === chat.course) coursePort.postMessage(msg);
}

// Claude's verdict on the user's answer: the course page decides what to do with it.
function answerGraded({ verdict }) {
  if (!['right', 'partly', 'wrong', 'not_an_answer'].includes(verdict)) throw new Error('Unknown verdict.');
  if (!chat.course || !courseNow || courseNow.slug !== chat.course || !courseNow.quiz) throw new Error('No question is pending. Just reply.');
  tellCourse({ event: 'graded', verdict });
  return verdict === 'right' ? 'Noted. The voice goes on after your reply.' : 'Noted. The voice waits for the user.';
}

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
  coursePort = p;
  p.onDisconnect.addListener(() => { if (coursePort === p) { coursePort = null; courseNow = null; wantedCourse = null; } });
  p.onMessage.addListener((msg) => {
    if (msg.op === 'where') courseNow = msg.where;
    else if (msg.op === 'chat') {
      wantedCourse = msg.slug;
      if (wantedCourse) openCourseChat(wantedCourse);
    }
    else {
      askCourse(msg.op, msg.args).then(
        (result) => p.postMessage({ id: msg.id, result }),
        (e) => p.postMessage({ id: msg.id, error: e.message })
      );
    }
  });
});

// Each course has its own conversation, found again the next time. A reply in progress
// in another conversation is not cut: its end calls this again.
async function openCourseChat(slug) {
  await historyQueue;
  if (chat.course === slug || chat.busy || wantedCourse !== slug) return;
  const known = (await readHistory()).find((c) => c.course === slug);
  if (known) await openConversation(known.id);
  else switchTo({ ...newConversation(), course: slug });
}

function coursePrefix() {
  if (!chat.course || !courseNow || courseNow.slug !== chat.course) return '';
  const { quiz } = courseNow;
  return `[Course: slide ${courseNow.slide} of ${courseNow.total}, "${courseNow.title}". The voice says on this slide:\n${Policy.clip(courseNow.text, 4000)}]\n${quiz ? `[Question pending. The voice stopped to let the user answer.
Asked: ${quiz.question ? `${quiz.question}\n` : ''}${quiz.task}
What the voice will say next (not heard yet, often the answer): ${quiz.next}
If the message below is an answer, judge its meaning, not its wording or spelling, then call answer_graded first:
- right: reply in one or two short sentences. The voice goes on by itself, so ask nothing.
- partly or wrong: say what is right, then explain simply what is missing or wrong, with the idea behind it. The user presses the button to go on, or tries again.
- not_an_answer: a question or a request for help. Help without giving the whole answer away, unless the user asks for it.]\n` : ''}`;
}
