// Magis Content Review. Signs people in, decrypts the posts of their tabs, shows them as LinkedIn mockups
// and shares comments through Firestore.

import { renderCard, captionHtml, esc, previewFrame, authorName } from "./cards.js";
import { absTime, relTime, ctStamp, newId, initial, toCsv, download, shortDate, debounce } from "./util.js";
import { open as openBackend } from "./backend.js";
import { importKey, fetchDecrypted, fetchJson } from "./crypto.js";
import { zipStore } from "./zip.js";
import { startTour, tourOnFirstVisit } from "./tour.js";

const CR = window.__CR__;
const BATCHES = CR.batches;
const ALL_TABS = CR.tabs;

// Status rules
//   Draft: in the app, no comments or approval yet.
//   For Revision: set by the app when a comment is saved.
//   Approved: set in the app by the reviewer.
//   Scheduled and Published: set in the sheet by hand. They show after the next build and win over the app.
const APP_STATUSES = ["Draft", "For Revision", "Approved"];
const SHEET_STATUSES = ["Scheduled", "Published"];
// The tabs this person may open. Set after sign in from the users document.
let TABS = [];
const svg16 = (inner) => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">${inner}</svg>`;
const STATUS_ICON = {
  Draft: svg16(`<path d="M6 3h9l4 4v14H6zM14 3v5h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`),
  "For Revision": svg16(`<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`),
  Approved: svg16(`<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  Scheduled: svg16(`<rect x="4" y="5" width="16" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M9 3v4M15 3v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`),
  Published: svg16(`<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 12.5l3 3 5-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`),
};
const ICON = {
  prev: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  next: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  comment: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 20l1-4.6A8 8 0 1 1 21 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4l2-2zM10 21h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  download: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  person: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  undo: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M9 5L4 10l5 5M4 10h9a6 6 0 0 1 0 12h-2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {
      /* storage can be blocked, the app still works for this visit */
    }
  },
};
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isWide = () => window.matchMedia("(min-width: 1000px)").matches;
// With the Comments panel open, post threads show beside the post only when the screen is very wide.
const roomForBoth = () => window.matchMedia("(min-width: 1700px)").matches;
const sideVisible = () => !S.panel || roomForBoth();

// ---------- state ----------
const lastBatch = BATCHES.length ? BATCHES[BATCHES.length - 1].id : "";
const S = {
  batchId: BATCHES.some((b) => b.id === store.get("cr_batch")) ? store.get("cr_batch") : lastBatch,
  tab: "magis",
  me: null, // { name, role, tabs } from the users document
  uid: null,
  keys: {}, // tab id to CryptoKey
  data: {}, // batch id to the posts this person may read
  byTab: {},
  bell: { comments: new Map(), reads: new Set(), open: false },
  B: null,
  conn: "connecting",
  threads: new Map(),
  comments: new Map(),
  statuses: new Map(),
  outbox: new Map(),
  filter: { state: "all", post: "all", mine: false },
  active: null,
  panel: false,
  composer: null,
  drafts: {},
  editing: null,
  replyOpen: new Set(),
  resolvedOpen: new Set(),
  sel: null,
  opener: null,
  unsubs: [],
  bellUnsubs: [],
  loaded: { threads: false, comments: false },
  seen: new Set(),
  capSig: {},
  sideSig: {},
};

const batch = () => BATCHES.find((b) => b.id === S.batchId) || { id: "", title: "" };
const posts = () => S.data[S.batchId] || [];
const tabPosts = () => posts().filter((p) => p.who === S.tab);
const postById = (id) => posts().find((p) => p.post_id === id);
const ctx = () => ({});
const myName = () => (S.me && S.me.name) || "";
const isAdmin = () => !!S.me && S.me.role === "admin";
// Every person with a login on a tab approves its posts. The name comes from the account, and the rules check it.
const canApprove = () => !!S.me;
const tabLabel = (id) => (ALL_TABS.find((t) => t.id === id) || { label: id }).label;
const channelName = (p) => tabLabel(p.who);
const tabOfPost = (pid) => {
  const p = postById(pid);
  return p ? p.who : null;
};
const tabOfThread = (t) => (t && (t._tab || tabOfPost(t.post_id))) || null;
const findPost = (pid) => {
  for (const b of BATCHES) {
    const hit = (S.data[b.id] || []).find((p) => p.post_id === pid);
    if (hit) return { post: hit, batchId: b.id };
  }
  return null;
};

// ---------- derived view ----------
const SLOW_MS = 10000;

function recFor(cid) {
  for (const r of S.outbox.values()) if (r.cid === cid) return r;
  return null;
}

function commentState(c) {
  const rec = recFor(c.id);
  if (rec) return rec.state === "failed" ? "failed" : Date.now() - rec.since > SLOW_MS ? "slow" : "sending";
  return c._pending ? "sending" : "";
}

// Merge saved data with sends that have not reached the server (failed or slow ones stay visible).
function buildView() {
  const threads = new Map(S.threads);
  const comments = new Map(S.comments);
  for (const rec of S.outbox.values()) {
    if (rec.kind === "thread" && !threads.has(rec.tid)) {
      threads.set(rec.tid, { id: rec.tid, ...rec.thread, uid: S.uid, createdAt: rec.since, status: "open", _local: true });
    }
    if (!comments.has(rec.cid)) {
      comments.set(rec.cid, { id: rec.cid, ...rec.comment, threadId: rec.tid || rec.comment.threadId, uid: S.uid, createdAt: rec.since, deleted: false, isReply: rec.kind === "reply", _local: true });
    }
  }
  const byThread = new Map();
  for (const c of comments.values()) {
    if (c.deleted) continue;
    if (!byThread.has(c.threadId)) byThread.set(c.threadId, []);
    byThread.get(c.threadId).push(c);
  }
  for (const list of byThread.values()) list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1));
  const live = [];
  for (const t of threads.values()) if (byThread.has(t.id)) live.push(t);
  live.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1));
  return { threads: live, byThread };
}

let VIEW = { threads: [], byThread: new Map() };

function locate(text, t) {
  const q = t.quote;
  if (!q) return null;
  if (t.qStart != null && text.substr(t.qStart, q.length) === q) return { s: t.qStart, e: t.qStart + q.length };
  const i = text.indexOf(q);
  return i >= 0 ? { s: i, e: i + q.length } : null;
}

function statusOf(pid) {
  const p = postById(pid);
  const base = (p && p.status) || "Draft";
  if (SHEET_STATUSES.includes(base)) return base;
  const s = S.statuses.get(pid);
  if (s && APP_STATUSES.includes(s.status)) return s.status;
  return APP_STATUSES.includes(base) ? base : "Draft";
}

// A saved comment moves a Draft or Approved post to For Revision, in the same save.
function autoStatus(post) {
  const cur = statusOf(post.post_id);
  return cur === "Draft" || cur === "Approved" ? { status: "For Revision", by: "Auto" } : null;
}

function postCommentCount(pid) {
  let n = 0;
  for (const t of VIEW.threads) if (t.post_id === pid) n += VIEW.byThread.get(t.id).length;
  return n;
}

// ---------- shell ----------
const logoImg = (cls) => `<span class="${cls}" role="img" aria-label="Magis"></span>`;

function buildShell() {
  $("#app").innerHTML = `
  <a class="skip" href="#feed">Skip To Posts</a>
  <div id="banner" class="banner" role="status" hidden></div>
  <header class="hdr" id="hdr">
    <div class="hdr-row">
      <div class="hdr-brand">${logoImg("hdr-logo")}<h1 class="hdr-title">Magis Content Review</h1></div>
      <div class="hdr-tools">
        <label class="sr" for="batch-sel">Month</label>
        <select id="batch-sel" class="sel" aria-label="Month">${BATCHES.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select>
        <button type="button" class="btn btn-quiet" id="tour-btn">Take The Tour</button>
        ${isAdmin() ? `<div class="menu-wrap"><button type="button" class="btn btn-quiet" id="bell-btn" aria-expanded="false" aria-controls="bell-pop">${ICON.bell}<span>Notifications</span><span class="count" id="bell-count" hidden></span></button><div class="bell-pop" id="bell-pop" role="region" aria-label="Notifications" hidden></div></div>` : ""}
        <span class="acct" id="who-text">${ICON.person}<span id="who-name"></span></span>
        <button type="button" class="btn btn-quiet" id="signout-btn">Sign Out</button>
        <button type="button" class="btn btn-main" id="cm-btn" aria-expanded="false" aria-controls="panel">${ICON.comment}<span>Comments</span><span class="count" id="cm-count" hidden></span></button>
      </div>
    </div>
    <div class="hdr-sub">
      <div class="tabs" role="tablist" aria-label="Tabs">${TABS.map((t) => `<button type="button" role="tab" class="tab" id="tab-${t.id}" data-tab="${t.id}" aria-controls="feed"><span>${t.label}</span><span class="tab-n" data-tabn="${t.id}" hidden></span></button>`).join("")}</div>
      <div class="postnav" id="postnav" role="group" aria-label="Posts To Review">
        <button type="button" class="btn btn-quiet btn-sm" id="nav-prev" data-nav="-1">${ICON.prev}<span>Previous Post</span></button>
        <button type="button" class="btn btn-quiet btn-sm" id="nav-next" data-nav="1"><span>Next Post</span>${ICON.next}</button>
      </div>
      <div class="progress" id="progress" role="group" aria-label="Review progress"></div>
    </div>
  </header>
  <div class="layout">
    <main class="feed-wrap"><div id="feed" class="feed" role="tabpanel" tabindex="-1"></div></main>
    <div id="panel" class="panel" role="complementary" aria-labelledby="pn-title">
      <div class="pn-head">
        <h2 id="pn-title" tabindex="-1">Comments</h2>
        <div class="pn-actions">
          <div class="menu-wrap">
            <button type="button" class="btn btn-quiet" id="exp-btn" aria-expanded="false" aria-controls="exp-menu">${ICON.download}<span>Export Comments</span></button>
            <div class="menu" id="exp-menu" hidden>
              <button type="button" class="menu-item" data-exp="csv">Download CSV</button>
              <button type="button" class="menu-item" data-exp="json">Download JSON</button>
            </div>
          </div>
          <button type="button" class="icon-btn" id="pn-close" aria-label="Close Comments">${ICON.close}</button>
        </div>
      </div>
      <div class="pn-filters" id="pn-filters">
        <div class="seg" role="group" aria-label="Thread State">
          <button type="button" class="seg-btn" data-state="all">All</button>
          <button type="button" class="seg-btn" data-state="open">Open</button>
          <button type="button" class="seg-btn" data-state="resolved">Resolved</button>
        </div>
        <div class="pn-row">
          <label class="sr" for="post-filter">Post</label>
          <select id="post-filter" class="sel sel-wide" aria-label="Post"></select>
          <button type="button" class="btn btn-quiet" id="mine-btn" aria-pressed="false">My Threads</button>
        </div>
      </div>
      <div id="composer-slot"></div>
      <div id="pn-list" class="pn-list"></div>
    </div>
  </div>
  <div class="backdrop" id="backdrop" hidden></div>
  <div class="bottombar" id="bottombar">
    <button type="button" class="btn btn-main" id="cm-btn2" aria-controls="panel">${ICON.comment}<span>Comments</span><span class="count" id="cm-count2" hidden></span></button>
  </div>
  <button type="button" class="sel-pop" id="sel-pop" hidden>${ICON.comment}<span>Comment</span></button>
  <div class="toast" id="toast" role="status" hidden></div>
  <div class="sr" id="live" aria-live="polite"></div>
  <div id="modal-root"></div>`;
}

// ---------- tabs and progress ----------
function syncTabs() {
  for (const t of TABS) {
    const btn = $("#tab-" + t.id);
    const on = S.tab === t.id;
    btn.setAttribute("aria-selected", String(on));
    btn.tabIndex = on ? 0 : -1;
    const list = posts().filter((p) => p.who === t.id);
    const pending = list.filter((p) => ["Draft", "For Revision"].includes(statusOf(p.post_id))).length;
    const n = $(`[data-tabn="${t.id}"]`);
    n.hidden = pending === 0;
    n.textContent = pending;
    n.setAttribute("aria-label", `${pending} waiting`);
    btn.title = `${list.length} post${list.length === 1 ? "" : "s"}, ${pending} waiting for review or approval`;
  }
  $("#feed").setAttribute("aria-labelledby", "tab-" + S.tab);
}

function syncProgress() {
  const all = posts();
  const total = all.length;
  let done = 0;
  let rev = 0;
  let draft = 0;
  for (const p of all) {
    const s = statusOf(p.post_id);
    if (s === "Draft") draft += 1;
    else if (s === "For Revision") rev += 1;
    else done += 1;
  }
  const pct = (n) => (total ? (n / total) * 100 : 0);
  $("#progress").innerHTML = `<div class="prog-top"><span class="prog-main"><strong>${done} of ${total}</strong> approved</span><span class="prog-legend">${draft} waiting for review, ${rev} waiting for approval</span></div>
    <div class="prog-bar" role="progressbar" aria-label="Posts approved" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-valuetext="${done} of ${total} posts approved. ${draft} waiting for review. ${rev} waiting for approval."><span class="pg pg-done" style="width:${pct(done)}%"></span><span class="pg pg-rev" style="width:${pct(rev)}%"></span><span class="pg pg-draft" style="width:${pct(draft)}%"></span></div>`;
}

// ---------- previous and next post that still needs review or approval ----------
const isPending = (p) => ["Draft", "For Revision"].includes(statusOf(p.post_id));

// The post to jump to from where the reader is now, or null. Approved posts are skipped.
// Within the open tab it follows the page position. Past either end it continues on the other tab.
let lastJump = "";
function navTarget(step) {
  const line = $("#hdr").getBoundingClientRect().bottom;
  // the last post cannot always reach the top of the screen, so a jump that ended at the page bottom counts as reached
  const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  const inTab = [...document.querySelectorAll(".post")].filter((el) => {
    const p = postById(el.dataset.pid);
    return p && isPending(p);
  });
  const hit = step > 0
    ? inTab.find((el) => el.getBoundingClientRect().top > line + 64 && !(atBottom && el.dataset.pid === lastJump))
    : [...inTab].reverse().find((el) => el.getBoundingClientRect().top < line + 8);
  if (hit) return postById(hit.dataset.pid);
  const at = TABS.findIndex((t) => t.id === S.tab);
  const other = TABS[at + step];
  if (!other) return null;
  const list = posts().filter((p) => p.who === other.id && isPending(p));
  return (step > 0 ? list[0] : list[list.length - 1]) || null;
}

function syncNav() {
  for (const step of [-1, 1]) {
    const btn = $(step < 0 ? "#nav-prev" : "#nav-next");
    if (!btn) continue;
    const t = navTarget(step);
    btn.setAttribute("aria-disabled", String(!t));
    btn.title = t ? `Go to ${t.short}` : step < 0 ? "No earlier post is waiting" : "No later post is waiting";
  }
}

function jumpPost(step) {
  const t = navTarget(step);
  if (!t) return;
  lastJump = t.post_id;
  showPost(t.post_id);
  $("#live").textContent = `Showing ${t.short}, ${channelName(t)}.`;
  syncNav();
}

function setTab(id, opts = {}) {
  if (!TABS.some((t) => t.id === id) || (id === S.tab && !opts.force)) return;
  S.tab = id;
  store.set("cr_tab", id);
  hidePop();
  const cp = S.composer && postById(S.composer.pid);
  if (S.composer && (!cp || cp.who !== id) && !opts.keepComposer) {
    S.composer = null;
    S.drafts.composer = "";
  }
  renderFeed();
  syncFeed();
  renderSides();
  renderComposers();
  syncTabs();
  syncNav();
}

// Bring a post into view, switching tabs if it lives on the other channel.
function showPost(pid) {
  const p = postById(pid);
  if (!p) return false;
  if (p.who !== S.tab) setTab(p.who, { keepComposer: true });
  const el = document.getElementById("p-" + pid);
  if (el) el.scrollIntoView({ block: "start", behavior: reduceMotion() ? "auto" : "smooth" });
  return !!el;
}

// ---------- feed ----------
function postHtml(p) {
  return `<article class="post" id="p-${esc(p.post_id)}" data-pid="${esc(p.post_id)}" aria-label="${esc(p.short)}">
    <div class="post-main">
      <div class="post-status"><span class="chip chip-static" data-status></span></div>
      <div class="card-slot">${renderCard(p, ctx())}</div>
    </div>
    <div class="post-col">
    <div class="post-rail" role="group" aria-label="Controls for this post">
      <button type="button" class="rail-btn rail-add" data-act="add" data-tip="Add Comment">${ICON.comment}<span class="rail-label">Add Comment</span> <span class="rail-count" data-count hidden></span></button>
      <button type="button" class="rail-btn" data-act="copy" data-tip="Copy Post Text">${ICON.copy}<span class="rail-label">Copy Post Text</span></button>
      ${p.visuals && p.visuals.length ? `<button type="button" class="rail-btn" data-act="download" data-tip="Download">${ICON.download}<span class="rail-label">Download</span></button>` : ""}
      <button type="button" class="rail-btn rail-pill rail-approve" data-act="approve" hidden>Approve</button>
      <button type="button" class="rail-btn rail-pill rail-undo" data-act="unapprove" hidden>Undo Approval</button>
    </div>
    <div class="post-side" role="group" aria-label="Comments on this post"><div class="side-composer"></div><div class="side-threads"></div></div>
    </div>
  </article>`;
}

function renderFeed() {
  const list = tabPosts();
  $("#feed").innerHTML = list.length
    ? list.map(postHtml).join("")
    : `<p class="empty empty-feed">No posts on this tab for ${esc(batch().title)} yet.</p>`;
  $("#batch-sel").value = S.batchId;
  S.capSig = {};
  S.sideSig = {};
  hydrateImages();
}

// Update the live parts of each post without rebuilding the cards.
function syncFeed() {
  for (const p of posts()) {
    const el = document.getElementById("p-" + p.post_id);
    if (!el) continue;
    const st = statusOf(p.post_id);
    const chip = $("[data-status]", el);
    chip.className = "chip chip-static chip-" + st.toLowerCase().replace(/\s+/g, "-");
    chip.innerHTML = `${STATUS_ICON[st]}<span>${st}</span>`;
    const rec = S.statuses.get(p.post_id);
    chip.title = SHEET_STATUSES.includes(st) ? "Set in the content calendar" : rec ? `${rec.by === "Auto" ? "Set automatically" : "Set by " + rec.by}, ${absTime(rec.at)}` : "";
    $('[data-act="approve"]', el).hidden = !(canApprove() && (st === "Draft" || st === "For Revision"));
    $('[data-act="unapprove"]', el).hidden = !(canApprove() && st === "Approved");
    const n = postCommentCount(p.post_id);
    const cnt = $("[data-count]", el);
    cnt.hidden = n === 0;
    cnt.textContent = n;
  }
  syncCaptions();
  syncTabs();
  syncProgress();
  syncNav();
}

function syncCaptions() {
  for (const p of tabPosts()) {
    const capEl = document.querySelector(`.li-cap[data-cap="${CSS.escape(p.post_id)}"]`);
    if (!capEl) continue;
    const hls = [];
    for (const t of VIEW.threads) {
      if (t.post_id !== p.post_id || !t.quote) continue;
      if (t.status === "resolved" && t.id !== S.active) continue;
      const loc = locate(p.caption, t);
      if (loc) hls.push({ s: loc.s, e: loc.e, id: t.id });
    }
    const sig = JSON.stringify(hls);
    if (S.capSig[p.post_id] !== sig) {
      S.capSig[p.post_id] = sig;
      capEl.innerHTML = captionHtml(p.caption, hls);
    }
    $$("mark.hl", capEl).forEach((m) => m.classList.toggle("is-active", !!S.active && m.dataset.tids.split(" ").includes(S.active)));
  }
}

// ---------- threads (shown beside each post and in the Comments panel) ----------
function timeHtml(ms) {
  if (!ms) return "";
  return `<time datetime="${new Date(ms).toISOString()}" title="${esc(absTime(ms))}">${esc(relTime(ms))}</time>`;
}

// pre is "" in the Comments panel and "s-" beside a post, so every element id stays unique.
function commentHtml(c, pre) {
  const mine = !!S.uid && c.uid === S.uid;
  const st = commentState(c);
  const rec = recFor(c.id);
  let state = "";
  if (st === "failed") state = `<div class="c-state c-bad" role="alert">Not Sent. <button type="button" class="link-btn" data-act="retry" data-rid="${esc(rec.id)}">Retry</button> <button type="button" class="link-btn" data-act="discard" data-rid="${esc(rec.id)}">Discard</button></div>`;
  else if (st === "slow") state = `<div class="c-state">Still Sending. <button type="button" class="link-btn" data-act="retry" data-rid="${esc(rec.id)}">Retry</button></div>`;
  else if (st === "sending") state = `<div class="c-state">Sending</div>`;
  let body;
  if (S.editing === c.id) {
    body = `<label class="sr" for="${pre}edit-${esc(c.id)}">Edit Comment</label><textarea id="${pre}edit-${esc(c.id)}" class="ta" rows="3" maxlength="4000">${esc(S.drafts["edit:" + c.id] != null ? S.drafts["edit:" + c.id] : c.body)}</textarea>
      <div class="row"><button type="button" class="btn btn-main btn-sm" data-act="save-edit" data-cid="${esc(c.id)}">Save</button><button type="button" class="btn btn-quiet btn-sm" data-act="cancel-edit">Cancel</button></div>`;
  } else {
    body = `<div class="c-body">${esc(c.body)}</div>`;
  }
  const own = mine && !st && S.editing !== c.id ? `<span class="c-own"><button type="button" class="link-btn" data-act="edit" data-cid="${esc(c.id)}">Edit</button><button type="button" class="link-btn" data-act="delete" data-cid="${esc(c.id)}">Delete</button></span>` : "";
  return `<div class="c" data-cid="${esc(c.id)}">
    <div class="c-head"><span class="c-av" aria-hidden="true">${esc(initial(c.author))}</span><span class="c-name">${esc(c.author)}</span><span class="c-time">${timeHtml(c.createdAt)}${c.editedAt ? " (edited)" : ""}</span>${own}</div>
    ${body}${state}
  </div>`;
}

function threadHtml(t, cs, post, pre = "") {
  const found = post ? !!locate(post.caption, t) : false;
  const changed = post && t.quote && !found;
  const quote = t.quote ? `<blockquote class="quote${found ? "" : " quote-gone"}">${esc(t.quote)}</blockquote>` : "";
  const badge = changed ? `<span class="tag" title="This comment was written about wording that has since changed.">Text Changed</span>` : "";
  let resolvedLine = "";
  if (t.status === "resolved") resolvedLine = `<div class="th-note">Resolved by ${esc(t.resolvedBy || "Reviewer")}${t.resolvedAt ? ", " + timeHtml(t.resolvedAt) : ""}</div>`;
  else if (t.reopenedAt) resolvedLine = `<div class="th-note">Reopened by ${esc(t.reopenedBy || "Reviewer")}, ${timeHtml(t.reopenedAt)}</div>`;
  const replyOpen = S.replyOpen.has(t.id);
  const reply = replyOpen
    ? `<div class="reply"><label class="sr" for="${pre}reply-${esc(t.id)}">Reply</label><textarea id="${pre}reply-${esc(t.id)}" class="ta" rows="2" maxlength="4000" placeholder="Write a reply">${esc(S.drafts["reply:" + t.id] || "")}</textarea><div class="row"><button type="button" class="btn btn-main btn-sm" data-act="send-reply" data-tid="${esc(t.id)}">Send Reply</button><button type="button" class="btn btn-quiet btn-sm" data-act="cancel-reply" data-tid="${esc(t.id)}">Cancel</button></div></div>`
    : "";
  const resolveBtn = t._local
    ? ""
    : t.status === "resolved"
    ? `<button type="button" class="btn btn-quiet btn-sm" data-act="reopen" data-tid="${esc(t.id)}">Reopen</button>`
    : `<button type="button" class="btn btn-quiet btn-sm" data-act="resolve" data-tid="${esc(t.id)}">Resolve</button>`;
  return `<section class="th${t.status === "resolved" ? " th-done" : ""}${S.active === t.id ? " th-active" : ""}" id="${pre}t-${esc(t.id)}" data-tid="${esc(t.id)}" tabindex="-1" aria-label="Comment thread">
    ${badge ? `<div class="th-tags">${badge}</div>` : ""}
    ${quote}
    ${cs.map((c) => commentHtml(c, pre)).join("")}
    ${resolvedLine}
    ${reply}
    ${replyOpen ? "" : `<div class="th-actions"><button type="button" class="btn btn-quiet btn-sm" data-act="reply" data-tid="${esc(t.id)}">Reply</button>${resolveBtn}</div>`}
  </section>`;
}

// Replace the content of a box and keep the focused field, its caret and its text.
function setHtmlKeepFocus(box, html) {
  const ae = document.activeElement;
  const keep = ae && box.contains(ae) && ae.id ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;
  box.innerHTML = html;
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) {
      el.focus({ preventScroll: true });
      if (keep.s != null && el.setSelectionRange) el.setSelectionRange(keep.s, keep.e);
    }
  }
}

function sideSig(p, ts) {
  const ids = new Set(ts.map((t) => t.id));
  return JSON.stringify([
    ts.map((t) => [t.id, t.status, t.resolvedBy, t.resolvedAt, t.reopenedAt, t.quote, VIEW.byThread.get(t.id).map((c) => [c.id, c.body, c.editedAt, c.author, c.createdAt, commentState(c)])]),
    ts.some((t) => t.id === S.active) ? S.active : null,
    [...S.replyOpen].filter((id) => ids.has(id)),
    S.editing,
    S.uid || "",
    p.caption.length,
    Math.floor(Date.now() / 60000),
  ]);
}

// The threads beside each post. Open threads show in full. Resolved ones fold into one line.
function renderSides() {
  for (const p of tabPosts()) {
    const post = document.getElementById("p-" + p.post_id);
    const host = post && $(".side-threads", post);
    if (!host) continue;
    const ts = VIEW.threads.filter((t) => t.post_id === p.post_id);
    const sig = sideSig(p, ts);
    if (S.sideSig[p.post_id] === sig) continue;
    S.sideSig[p.post_id] = sig;
    const open = ts.filter((t) => t.status !== "resolved");
    const done = ts.filter((t) => t.status === "resolved");
    let html = open.map((t) => threadHtml(t, VIEW.byThread.get(t.id), p, "s-")).join("");
    if (done.length) {
      html += `<details class="th-resolved" data-pid="${esc(p.post_id)}"${S.resolvedOpen.has(p.post_id) ? " open" : ""}><summary>${done.length} resolved thread${done.length === 1 ? "" : "s"}</summary>${done.map((t) => threadHtml(t, VIEW.byThread.get(t.id), p, "s-")).join("")}</details>`;
    }
    setHtmlKeepFocus(host, html);
  }
}

// ---------- the Comments panel ----------
function passesFilter(t) {
  const f = S.filter;
  if (f.state === "open" && t.status === "resolved") return false;
  if (f.state === "resolved" && t.status !== "resolved") return false;
  if (f.post !== "all" && t.post_id !== f.post) return false;
  if (f.mine) {
    const cs = VIEW.byThread.get(t.id) || [];
    const me = myName().toLowerCase();
    if (!cs.some((c) => (S.uid && c.uid === S.uid) || (me && String(c.author).toLowerCase() === me))) return false;
  }
  return true;
}

function renderList() {
  const list = $("#pn-list");
  const top = list.scrollTop;
  const filtered = VIEW.threads.filter(passesFilter);
  const groups = [];
  for (const p of posts()) {
    const ts = filtered.filter((t) => t.post_id === p.post_id);
    if (ts.length) groups.push({ post: p, threads: ts });
  }
  const known = new Set(posts().map((p) => p.post_id));
  const archived = filtered.filter((t) => !known.has(t.post_id));
  let html = groups
    .map(
      (g) =>
        `<div class="grp"><h3 class="grp-h"><button type="button" class="grp-link" data-act="goto-post" data-pid="${esc(g.post.post_id)}">${esc(g.post.short)}</button><span class="grp-date">${esc(channelName(g.post))}, ${esc(g.post.date)}</span></h3>${g.threads
          .map((t) => threadHtml(t, VIEW.byThread.get(t.id), g.post))
          .join("")}</div>`
    )
    .join("");
  if (archived.length) {
    html += `<div class="grp"><h3 class="grp-h"><span>Archived Posts</span><span class="grp-date">These posts are no longer in the batch</span></h3>${archived
      .map((t) => `<div class="arch-id">Post ${esc(t.post_id)}</div>` + threadHtml(t, VIEW.byThread.get(t.id), null))
      .join("")}</div>`;
  }
  if (!html) {
    const any = VIEW.threads.length > 0;
    html = `<p class="empty">${any ? "No threads match these filters." : S.conn === "none" ? "Comments are not set up yet." : "No comments yet. Select text in a post or choose Add Comment beside a post."}</p>`;
  }
  setHtmlKeepFocus(list, html);
  list.scrollTop = top;
}

function renderFilters() {
  $$(".seg-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.state === S.filter.state)));
  $("#mine-btn").setAttribute("aria-pressed", String(S.filter.mine));
  const sel = $("#post-filter");
  const cur = S.filter.post;
  sel.innerHTML = `<option value="all">All Posts</option>` + posts().map((p) => `<option value="${esc(p.post_id)}">${esc(shortDate(p.iso))}: ${esc(p.short)}</option>`).join("");
  sel.value = posts().some((p) => p.post_id === cur) ? cur : "all";
  if (sel.value === "all") S.filter.post = "all";
}

// Both the panel list and the side threads update together.
function refreshThreads() {
  renderList();
  renderSides();
}

// ---------- the new comment box ----------
// It opens beside the post when the post's side column shows, and in the panel otherwise.
function composerHost() {
  if (!S.composer) return null;
  return sideVisible() ? "side" : "panel";
}

function composerHtml(host) {
  const c = S.composer;
  const p = postById(c.pid);
  return `<form class="composer" id="composer" novalidate>
    <h2 class="composer-h">New Comment${host === "panel" && p ? " On " + esc(p.short) : ""}</h2>
    ${c.quote ? `<blockquote class="quote">${esc(c.quote)}</blockquote>` : ""}
    <label class="lbl" for="composer-ta">Your Comment</label>
    <textarea id="composer-ta" class="ta" rows="4" maxlength="4000" placeholder="Write your comment">${esc(S.drafts.composer || "")}</textarea>
    <div class="row"><button type="submit" class="btn btn-main">Post Comment</button><button type="button" class="btn btn-quiet" id="composer-cancel">Cancel</button><span class="hint">Posting as ${esc(myName())}</span></div>
  </form>`;
}

function renderComposers() {
  $("#composer-slot").innerHTML = "";
  $$(".side-composer").forEach((el) => (el.innerHTML = ""));
  const host = composerHost();
  if (!host) return;
  let target = $("#composer-slot");
  if (host === "side") {
    const post = document.getElementById("p-" + S.composer.pid);
    target = post && $(".side-composer", post);
    if (!target) target = $("#composer-slot");
  }
  target.innerHTML = composerHtml(target.id === "composer-slot" ? "panel" : "side");
  const ta = $("#composer-ta");
  ta.focus({ preventScroll: true });
  ta.addEventListener("input", () => (S.drafts.composer = ta.value));
  ta.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submitComposer();
  });
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    submitComposer();
  });
  $("#composer-cancel").addEventListener("click", closeComposer);
  target.scrollIntoView({ block: "nearest" });
}

function renderChrome() {
  $("#who-name").textContent = `Signed In As ${myName()}`;
  const open = VIEW.threads.filter((t) => t.status !== "resolved").length;
  for (const id of ["cm-count", "cm-count2"]) {
    const el = $("#" + id);
    el.hidden = open === 0;
    el.textContent = open;
  }
  for (const id of ["cm-btn", "cm-btn2"]) $("#" + id).setAttribute("aria-expanded", String(S.panel));
}

const banners = {};
function setBanner(key, text) {
  if (text) banners[key] = text;
  else delete banners[key];
  const el = $("#banner");
  const first = Object.values(banners)[0];
  el.hidden = !first;
  el.textContent = first || "";
}

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 5000);
}

let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    VIEW = buildView();
    syncFeed();
    refreshThreads();
    renderChrome();
  });
}

// ---------- panel open and close ----------
function setPanel(open, opener) {
  S.panel = open;
  document.body.classList.toggle("panel-open", open);
  const wide = isWide();
  $("#backdrop").hidden = !(open && !wide);
  $("#panel").classList.toggle("is-open", open);
  if (open) {
    S.opener = opener || document.activeElement;
    $("#panel").setAttribute("role", wide ? "complementary" : "dialog");
    if (!wide) $("#panel").setAttribute("aria-modal", "true");
    else $("#panel").removeAttribute("aria-modal");
    if (!S.composer) $("#pn-title").focus({ preventScroll: true });
  } else {
    $("#panel").removeAttribute("aria-modal");
    if (S.opener && document.contains(S.opener)) S.opener.focus({ preventScroll: true });
  }
  renderChrome();
  if (S.composer) renderComposers();
}

function startComposer(pid, quote, qStart) {
  const p = postById(pid);
  if (p && p.who !== S.tab) setTab(p.who, { keepComposer: true });
  S.composer = { pid, quote: quote || "", qStart: qStart == null ? null : qStart };
  S.drafts.composer = "";
  renderComposers();
}

function closeComposer() {
  S.composer = null;
  S.drafts.composer = "";
  renderComposers();
}

// ---------- sending ----------
function runSend(rec) {
  rec.state = "sending";
  rec.since = Date.now();
  rec.run().then(
    () => {
      S.outbox.delete(rec.id);
      schedule();
    },
    (err) => {
      rec.state = "failed";
      rec.err = err;
      schedule();
    }
  );
}

function requireBackend() {
  if (!S.B) {
    toast("Comments are not connected. Reload the page and try again.");
    return false;
  }
  return true;
}

function submitComposer() {
  const c = S.composer;
  const body = (S.drafts.composer || "").trim();
  if (!c || !body || !requireBackend()) return;
  const p = postById(c.pid);
  const tid = newId();
  const cid = newId();
  const thread = { post_id: c.pid, quote: c.quote, qStart: c.qStart, author: myName() };
  const comment = { post_id: c.pid, body, author: myName() };
  const bid = S.batchId;
  const auto = autoStatus(p);
  const tab = p.who;
  const rec = { id: tid, kind: "thread", tid, cid, thread, comment, run: () => S.B.createThread(tab, bid, tid, thread, cid, comment, auto) };
  S.outbox.set(tid, rec);
  runSend(rec);
  S.filter.state = S.filter.state === "resolved" ? "all" : S.filter.state;
  S.active = tid;
  closeComposer();
  renderFilters();
  schedule();
}

function sendReply(tid) {
  const body = (S.drafts["reply:" + tid] || "").trim();
  if (!body || !requireBackend()) return;
  const t = VIEW.threads.find((x) => x.id === tid);
  const cid = newId();
  const comment = { threadId: tid, post_id: t.post_id, body, author: myName() };
  const bid = S.batchId;
  const post = postById(t.post_id);
  const auto = post ? autoStatus(post) : null;
  const tab = tabOfThread(t);
  const rec = { id: cid, kind: "reply", cid, comment, run: () => S.B.addComment(tab, bid, cid, comment, auto) };
  S.outbox.set(cid, rec);
  runSend(rec);
  delete S.drafts["reply:" + tid];
  S.replyOpen.delete(tid);
  schedule();
}

function guard(promise, msg) {
  promise.catch(() => toast(msg));
}

// ---------- selection popover ----------
function capOf(node) {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  return el ? el.closest(".li-cap") : null;
}

function hidePop() {
  $("#sel-pop").hidden = true;
  S.sel = null;
}

const onSelection = debounce(() => {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hidePop();
  const r = sel.getRangeAt(0);
  const cap = capOf(r.startContainer);
  if (!cap || cap !== capOf(r.endContainer)) return hidePop();
  const pre = document.createRange();
  pre.selectNodeContents(cap);
  pre.setEnd(r.startContainer, r.startOffset);
  let s = pre.toString().length;
  let text = r.toString();
  const lead = text.length - text.trimStart().length;
  text = text.trim();
  s += lead;
  if (text.length < 2) return hidePop();
  if (text.length > 600) text = text.slice(0, 600);
  S.sel = { pid: cap.dataset.cap, quote: text, qStart: s };
  const rect = r.getBoundingClientRect();
  const pop = $("#sel-pop");
  pop.hidden = false;
  const w = pop.offsetWidth || 120;
  const below = !isWide() || rect.top < 56;
  pop.style.top = (below ? rect.bottom + 10 : rect.top - 46) + "px";
  pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8)) + "px";
}, 120);

// ---------- thread selection ----------
function selectThread(tid, opts = {}) {
  S.active = tid;
  const t = VIEW.threads.find((x) => x.id === tid);
  const post = t && postById(t.post_id);
  if (post && opts.scrollFeed !== false && post.who !== S.tab) setTab(post.who, { keepComposer: true });
  syncCaptions();
  $$(".th").forEach((el) => el.classList.toggle("th-active", el.dataset.tid === tid));
  if (!t) return;
  const target = $("mark.hl.is-active") || document.getElementById("p-" + t.post_id);
  if (opts.scrollFeed !== false && target) {
    if (!isWide()) setPanel(false);
    target.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" });
  }
}

// ---------- menus and approval ----------
function closeMenus() {
  $("#exp-menu").hidden = true;
  $("#exp-btn").setAttribute("aria-expanded", "false");
}

// The reviewer approves a post, or takes the approval back.
function approvePost(pid) {
  const p = postById(pid);
  if (!p || !canApprove() || !requireBackend()) return;
  const open = VIEW.threads.filter((t) => t.post_id === pid && t.status !== "resolved").length;
  if (open && !window.confirm(`This post has ${open} open comment thread${open === 1 ? "" : "s"}. Approve it anyway?`)) return;
  guard(S.B.setStatus(p.who, S.batchId, pid, "Approved", myName()), "Could not save the approval. Try again.");
}

function unapprovePost(pid) {
  const p = postById(pid);
  if (!p || !canApprove() || !requireBackend()) return;
  const next = postCommentCount(pid) > 0 ? "For Revision" : "Draft";
  guard(S.B.setStatus(p.who, S.batchId, pid, next, myName()), "Could not undo the approval. Try again.");
}

// ---------- export ----------
function exportData() {
  const rows = [];
  const threads = [];
  const order = new Map(posts().map((p, i) => [p.post_id, i]));
  const sorted = [...VIEW.threads].sort((a, b) => (order.has(a.post_id) ? order.get(a.post_id) : 999) - (order.has(b.post_id) ? order.get(b.post_id) : 999) || (a.createdAt || 0) - (b.createdAt || 0));
  for (const t of sorted) {
    const p = postById(t.post_id);
    const cs = VIEW.byThread.get(t.id);
    const info = {
      post_id: t.post_id,
      post_title: p ? p.title : "Archived Post",
      tab: p ? channelName(p) : "",
      publish_date: p ? p.date : "",
      status: p ? statusOf(p.post_id) : "",
      thread_id: t.id,
      anchored_quote: t.quote || "",
      thread_state: t.status === "resolved" ? "Resolved" : "Open",
      resolved_by: t.status === "resolved" ? t.resolvedBy || "" : "",
      resolved_time: t.status === "resolved" ? ctStamp(t.resolvedAt) : "",
    };
    threads.push({ ...info, comments: cs.map((c) => ({ comment_id: c.id, comment_type: c.isReply ? "Reply" : "Comment", comment_text: c.body, author: c.author, created_time: ctStamp(c.createdAt), edited: !!c.editedAt })) });
    for (const c of cs) rows.push({ ...info, comment_id: c.id, comment_type: c.isReply ? "Reply" : "Comment", comment_text: c.body, author: c.author, created_time: ctStamp(c.createdAt) });
  }
  return { rows, threads };
}

const EXPORT_COLS = ["post_id", "post_title", "tab", "publish_date", "status", "thread_id", "anchored_quote", "comment_id", "comment_type", "comment_text", "author", "created_time", "thread_state", "resolved_by", "resolved_time"];

function doExport(kind) {
  const { rows, threads } = exportData();
  const stamp = ctStamp(Date.now()).slice(0, 10).replace(/-/g, "_");
  const base = `magis_comments_${S.batchId.replace(/-/g, "_")}_exported_${stamp}`;
  if (kind === "csv") download(base + ".csv", "text/csv", toCsv(rows, EXPORT_COLS));
  else download(base + ".json", "application/json", JSON.stringify({ batch: S.batchId, batch_title: batch().title, exported_central_time: ctStamp(Date.now()), time_zone: "Central Time", threads }, null, 2));
  toast(`${rows.length} comment${rows.length === 1 ? "" : "s"} exported.`);
}

// ---------- images, copy and download ----------
const urlCache = new Map();
const assetPath = (tab, id) => `data/assets/${tab}/${encodeURIComponent(id)}.enc?v=${encodeURIComponent(CR.build)}`;

function assetUrl(tab, id, mime) {
  const k = tab + "/" + id;
  if (!urlCache.has(k)) {
    urlCache.set(
      k,
      fetchDecrypted(S.keys[tab], assetPath(tab, id)).then((buf) => URL.createObjectURL(new Blob([buf], { type: mime || "image/png" })))
    );
  }
  return urlCache.get(k);
}

// Images arrive encrypted. Each one is opened with its tab's key after the post is on the page.
function hydrateImages() {
  for (const img of $$("img[data-asset]:not([data-done])")) {
    img.dataset.done = "1";
    assetUrl(img.dataset.tab, img.dataset.asset, img.dataset.mime).then(
      (u) => (img.src = u),
      () => img.setAttribute("alt", img.alt + ". The image could not be loaded.")
    );
  }
}

function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const extOf = (name) => (/\.[A-Za-z0-9]+$/.exec(name) || [""])[0].toLowerCase();

// One file downloads as itself. A carousel downloads as one zip, slides in order. A Drive or direct link opens in a new tab.
async function downloadPost(pid) {
  const p = postById(pid);
  const list = p && p.visuals;
  if (!list || !list.length) return;
  const first = list[0];
  if (!first.asset) {
    const url = first.drive ? `https://drive.google.com/file/d/${encodeURIComponent(first.drive)}/view` : first.url;
    if (url) window.open(url, "_blank", "noopener");
    return;
  }
  try {
    const files = [];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const data = new Uint8Array(await fetchDecrypted(S.keys[p.who], assetPath(p.who, v.asset)));
      files.push({ name: list.length === 1 ? v.name : `${p.post_id}-slide-${String(i + 1).padStart(2, "0")}${extOf(v.name)}`, data, mime: v.mime });
    }
    if (files.length === 1) saveBlob(files[0].name, new Blob([files[0].data], { type: files[0].mime || "application/octet-stream" }));
    else saveBlob(`${p.post_id}-slides.zip`, zipStore(files));
  } catch (e) {
    toast("Could not download the files. Try again.");
  }
}

async function copyPost(pid) {
  const p = postById(pid);
  if (!p) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(p.caption);
    ok = true;
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = p.caption;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch (e2) {
      ok = false;
    }
    ta.remove();
  }
  toast(ok ? "Post text copied." : "Could not copy. Select the text and copy it by hand.");
}

// ---------- notification bell (Geri) ----------
const unreadList = () =>
  [...S.bell.comments.values()]
    .filter((c) => !c.deleted && !c._pending && c.uid !== S.uid && !S.bell.reads.has(c.id))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

function renderBell() {
  const btn = $("#bell-btn");
  if (!btn) return;
  const list = unreadList();
  const cnt = $("#bell-count");
  cnt.hidden = list.length === 0;
  cnt.innerHTML = `${list.length}<span class="sr"> unread</span>`;
  const pop = $("#bell-pop");
  if (pop.hidden) return;
  const items = list
    .slice(0, 100)
    .map((c) => {
      const hit = findPost(c.post_id);
      const where = hit ? `${esc(tabLabel(hit.post.who))}: ${esc(hit.post.short)}` : esc(c.post_id);
      const excerpt = c.body.length > 140 ? c.body.slice(0, 137) + "..." : c.body;
      return `<li class="bp-item"><button type="button" class="bp-open" data-bell="open" data-id="${esc(c.id)}"><span class="bp-who">${esc(c.author)}</span><span class="bp-post">${where}</span><span class="bp-text">${esc(excerpt)}</span><span class="bp-time">${esc(absTime(c.createdAt))}</span></button><button type="button" class="btn btn-quiet btn-sm" data-bell="read" data-id="${esc(c.id)}" aria-label="Mark As Read, comment from ${esc(c.author)}">Mark As Read</button></li>`;
    })
    .join("");
  pop.innerHTML = `<div class="bp-head"><h2 class="bp-title">Notifications</h2><button type="button" class="btn btn-quiet btn-sm" data-bell="all"${list.length ? "" : " disabled"}>Mark All As Read</button></div>${
    list.length ? `<ul class="bp-list">${items}</ul>` : `<p class="empty">No unread comments.</p>`
  }`;
}

function setBell(open) {
  const pop = $("#bell-pop");
  if (!pop) return;
  S.bell.open = open;
  pop.hidden = !open;
  $("#bell-btn").setAttribute("aria-expanded", String(open));
  if (open) {
    renderBell();
    const first = $("[data-bell]", pop);
    if (first) first.focus();
  }
}

function markRead(ids) {
  if (!ids.length || !S.B) return;
  S.B.markRead(S.uid, ids).catch(() => toast("Could not save that. Try again."));
}

function openNotification(id) {
  const c = [...S.bell.comments.values()].find((x) => x.id === id);
  if (!c) return;
  markRead([id]);
  setBell(false);
  if (c._batch !== S.batchId) switchBatch(c._batch);
  S.active = c.threadId;
  showPost(c.post_id);
  schedule();
}

function subscribeBell() {
  S.bellUnsubs.forEach((f) => f());
  S.bellUnsubs = [];
  for (const t of TABS) {
    for (const b of BATCHES) {
      const prefix = `${t.id}|${b.id}|`;
      S.bellUnsubs.push(
        S.B.listenComments(
          t.id,
          b.id,
          (list) => {
            for (const k of [...S.bell.comments.keys()]) if (k.startsWith(prefix)) S.bell.comments.delete(k);
            for (const c of list) S.bell.comments.set(prefix + c.id, { ...c, _tab: t.id, _batch: b.id });
            renderBell();
          },
          () => {}
        )
      );
    }
  }
  S.bellUnsubs.push(
    S.B.listenReads(
      S.uid,
      (ids) => {
        S.bell.reads = new Set(ids);
        renderBell();
      },
      () => {}
    )
  );
}

// ---------- sign in ----------
function loginHtml() {
  return `<main class="login">
    <div class="login-top"><span class="login-logo" role="img" aria-label="Magis"></span><span class="login-brand">Magis</span></div>
    <div class="login-col">
      <h1>Magis Content Review</h1>
      <div class="login-bar" aria-hidden="true"></div>
      <p class="login-lead">Sign in to read the posts and leave comments.</p>
      <form id="login-form" novalidate>
        <label class="field" for="login-name">Name</label>
        <input id="login-name" class="inp" name="username" autocomplete="username" autocapitalize="words" spellcheck="false" aria-describedby="login-err" required>
        <label class="field" for="login-pw">Password</label>
        <div class="pw">
          <input id="login-pw" class="inp" name="password" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" aria-describedby="login-err" required>
          <button type="button" id="login-toggle" class="btn btn-quiet" aria-pressed="false" aria-controls="login-pw">Show Password</button>
        </div>
        <p class="err" id="login-err" role="alert" hidden></p>
        <button type="submit" class="btn btn-main login-go" id="login-go">Sign In</button>
      </form>
    </div>
  </main>`;
}

function authMessage(e) {
  const code = (e && e.code) || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-email|missing-password/.test(code)) return "The name or password is not right. Check both and try again.";
  if (/too-many-requests/.test(code)) return "Too many tries. Wait a few minutes and try again.";
  if (/network/.test(code)) return "Cannot reach the sign in service. Check your connection and try again.";
  if (/user-disabled/.test(code)) return "This login is turned off. Ask Geri.";
  return "Could not sign in. Try again.";
}

function showLogin(msg) {
  $("#app").innerHTML = loginHtml();
  const form = $("#login-form");
  const err = $("#login-err");
  const say = (t) => {
    err.textContent = t || "";
    err.hidden = !t;
  };
  say(msg);
  if (!CR.firebase) {
    say("Sign in is not set up yet. Ask Geri to finish the setup.");
    $("#login-go").disabled = true;
  }
  $("#login-toggle").addEventListener("click", (e) => {
    const pw = $("#login-pw");
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    e.currentTarget.setAttribute("aria-pressed", String(show));
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#login-name").value.trim();
    const pw = $("#login-pw").value;
    if (!name || !pw) return say("Enter your name and your password.");
    const go = $("#login-go");
    go.disabled = true;
    go.textContent = "Signing In";
    say("");
    try {
      const user = await S.B.signIn(name, pw);
      await enter(user);
    } catch (e2) {
      go.disabled = false;
      go.textContent = "Sign In";
      say(authMessage(e2));
    }
  });
  $("#login-name").focus();
}

function bootLoading() {
  $("#app").innerHTML = `<div class="boot" role="status">Loading</div>`;
}

const tabOrder = (id) => ALL_TABS.findIndex((t) => t.id === id);

// After sign in: read the account, fetch the key for each allowed tab, decrypt that tab's posts, then show the app.
async function enter(user) {
  S.uid = user.uid;
  bootLoading();
  let profile;
  try {
    profile = await S.B.profile(user.uid);
  } catch (e) {
    await S.B.logout();
    return showLogin("Could not load your account. Check your connection and try again.");
  }
  const mine = profile ? ALL_TABS.filter((t) => profile.tabs.includes(t.id)) : [];
  if (!profile || !mine.length || !["reviewer", "admin"].includes(profile.role)) {
    await S.B.logout();
    return showLogin("This login has no tabs yet. Ask Geri.");
  }
  try {
    const data = {};
    for (const t of mine) {
      const k = await S.B.tabKey(t.id);
      if (!k) throw new Error("no key");
      S.keys[t.id] = await importKey(k);
      const byBatch = await fetchJson(S.keys[t.id], `data/${t.id}.enc?v=${encodeURIComponent(CR.build)}`);
      for (const [bid, list] of Object.entries(byBatch)) (data[bid] = data[bid] || []).push(...list);
    }
    for (const list of Object.values(data)) list.sort((a, b) => a.iso.localeCompare(b.iso) || tabOrder(a.who) - tabOrder(b.who) || a.post_id.localeCompare(b.post_id));
    S.data = data;
  } catch (e) {
    await S.B.logout();
    return showLogin("Could not open the posts. Check your connection and try again.");
  }
  S.me = { name: profile.name, role: profile.role, tabs: mine.map((t) => t.id) };
  TABS = mine;
  S.tab = TABS.some((t) => t.id === store.get("cr_tab")) ? store.get("cr_tab") : TABS[0].id;
  startApp();
}

async function signOut() {
  if (S.B) await S.B.signOut();
  location.reload();
}

// ---------- backend wiring ----------
function mergeTabs() {
  const threads = new Map();
  const comments = new Map();
  const statuses = new Map();
  for (const t of TABS) {
    const d = S.byTab[t.id];
    if (!d) continue;
    d.threads.forEach((x) => threads.set(x.id, x));
    d.comments.forEach((x) => comments.set(x.id, x));
    d.statuses.forEach((x) => statuses.set(x.id, x));
  }
  S.threads = threads;
  S.comments = comments;
  S.statuses = statuses;
  schedule();
}

function subscribe() {
  if (!S.B || !S.batchId) return;
  S.unsubs.forEach((f) => f());
  S.unsubs = [];
  S.byTab = {};
  S.threads = new Map();
  S.comments = new Map();
  S.statuses = new Map();
  S.loaded = { threads: false, comments: false };
  S.seen = new Set();
  const loadedC = new Set();
  const loadedT = new Set();
  for (const t of TABS) {
    const tab = t.id;
    S.byTab[tab] = { threads: [], comments: [], statuses: [] };
    S.unsubs.push(
      S.B.listen(tab, S.batchId, {
        onThreads(list) {
          S.byTab[tab].threads = list.map((x) => ({ ...x, _tab: tab }));
          loadedT.add(tab);
          S.loaded.threads = loadedT.size === TABS.length;
          mergeTabs();
        },
        onComments(list) {
          const fresh = [];
          for (const c of list) if (!c._pending && !S.seen.has(c.id)) fresh.push(c);
          list.forEach((c) => !c._pending && S.seen.add(c.id));
          if (S.loaded.comments) {
            for (const c of fresh) {
              if (c.uid !== S.uid && !c.deleted) {
                const p = postById(c.post_id);
                $("#live").textContent = `New comment from ${c.author}${p ? " on " + p.short : ""}.`;
              }
            }
          }
          S.byTab[tab].comments = list.map((x) => ({ ...x, _tab: tab }));
          loadedC.add(tab);
          S.loaded.comments = loadedC.size === TABS.length;
          mergeTabs();
        },
        onStatuses(list) {
          S.byTab[tab].statuses = list.map((x) => ({ ...x, _tab: tab }));
          mergeTabs();
        },
        onError() {
          setBanner("net", "Cannot reach the comments right now. Check your connection. Comments you wrote stay on this page.");
        },
      })
    );
  }
}

function switchBatch(id) {
  if (!BATCHES.some((b) => b.id === id)) return;
  S.batchId = id;
  store.set("cr_batch", S.batchId);
  S.filter.post = "all";
  S.active = null;
  S.composer = null;
  S.replyOpen = new Set();
  renderFeed();
  renderComposers();
  renderFilters();
  subscribe();
  syncFeed();
  schedule();
}

// ---------- events ----------
const inputKey = (id) => {
  const m = /^(?:s-)?(reply|edit)-(.+)$/.exec(id || "");
  return m ? m[1] + ":" + m[2] : null;
};

function focusField(kind, id, scope) {
  const el = document.getElementById((scope || "") + kind + "-" + id) || document.getElementById(kind + "-" + id) || document.getElementById("s-" + kind + "-" + id);
  if (el) el.focus();
}

// Clicks inside a thread, in the Comments panel or beside a post.
function onThreadClick(e) {
  const scope = e.target.closest(".side-threads") ? "s-" : "";
  const b = e.target.closest("[data-act]");
  const card = e.target.closest(".th");
  if (!b) {
    if (card && !e.target.closest("textarea, a, button, summary")) selectThread(card.dataset.tid, { scrollFeed: scope === "" });
    return;
  }
  const a = b.dataset.act;
  const tid = b.dataset.tid || (card && card.dataset.tid);
  if (a === "goto-post") {
    if (!isWide()) setPanel(false);
    showPost(b.dataset.pid);
  }
  if (a === "reply") {
    S.replyOpen.add(tid);
    refreshThreads();
    focusField("reply", tid, scope);
    selectThread(tid, { scrollFeed: false });
  }
  if (a === "cancel-reply") {
    S.replyOpen.delete(tid);
    delete S.drafts["reply:" + tid];
    refreshThreads();
  }
  if (a === "send-reply") sendReply(tid);
  if (a === "resolve" || a === "reopen") {
    if (!requireBackend()) return;
    guard(S.B.setThreadState(tabOfThread(VIEW.threads.find((x) => x.id === tid)), S.batchId, tid, a === "resolve" ? "resolved" : "open", myName()), "Could not save that change. Try again.");
  }
  if (a === "edit") {
    S.editing = b.dataset.cid;
    refreshThreads();
    focusField("edit", b.dataset.cid, scope);
  }
  if (a === "cancel-edit") {
    delete S.drafts["edit:" + S.editing];
    S.editing = null;
    refreshThreads();
  }
  if (a === "save-edit") {
    const cid = b.dataset.cid;
    const body = (S.drafts["edit:" + cid] != null ? S.drafts["edit:" + cid] : S.comments.get(cid).body).trim();
    if (!body || !requireBackend()) return;
    guard(S.B.editComment(S.comments.get(cid)._tab, S.batchId, cid, body), "Could not save your edit. Try again.");
    delete S.drafts["edit:" + cid];
    S.editing = null;
    refreshThreads();
  }
  if (a === "delete") {
    if (!requireBackend()) return;
    if (window.confirm("Delete this comment?")) guard(S.B.deleteComment(S.comments.get(b.dataset.cid)._tab, S.batchId, b.dataset.cid), "Could not delete the comment. Try again.");
  }
  if (a === "retry") {
    const rec = S.outbox.get(b.dataset.rid);
    if (rec) {
      runSend(rec);
      schedule();
    }
  }
  if (a === "discard") {
    S.outbox.delete(b.dataset.rid);
    schedule();
  }
}

function onThreadInput(e) {
  const k = inputKey(e.target.id);
  if (k) S.drafts[k] = e.target.value;
}

function onThreadKey(e) {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    const k = inputKey(e.target.id);
    if (k && k.startsWith("reply:")) sendReply(k.slice(6));
  }
}

function wire() {
  document.addEventListener("selectionchange", onSelection);
  const pop = $("#sel-pop");
  pop.addEventListener("pointerdown", (e) => e.preventDefault());
  pop.addEventListener("click", () => {
    const s = S.sel;
    if (!s) return;
    const w = window.getSelection();
    if (w) w.removeAllRanges();
    hidePop();
    startComposer(s.pid, s.quote, s.qStart);
  });

  const feedEl = $("#feed");
  feedEl.addEventListener("click", (e) => {
    if (e.target.closest(".side-threads")) return onThreadClick(e);
    const nav = e.target.closest(".vz-nav");
    if (nav) {
      const track = $(".vz-track", nav.closest(".vz-car"));
      track.scrollBy({ left: (nav.dataset.vz === "next" ? 1 : -1) * track.clientWidth, behavior: reduceMotion() ? "auto" : "smooth" });
      return;
    }
    const mark = e.target.closest("mark.hl");
    if (mark && !window.getSelection().toString()) {
      const tid = mark.dataset.tids.split(" ")[0];
      S.active = tid;
      syncCaptions();
      $$(".th").forEach((el) => el.classList.toggle("th-active", el.dataset.tid === tid));
      let el = document.getElementById("s-t-" + tid);
      if (el && sideVisible()) {
        const d = el.closest("details");
        if (d) d.open = true;
      } else {
        setPanel(true, mark);
        el = document.getElementById("t-" + tid);
      }
      if (el) el.scrollIntoView({ block: "nearest" });
      return;
    }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const pid = b.closest(".post") && b.closest(".post").dataset.pid;
    if (b.dataset.act === "approve") approvePost(pid);
    if (b.dataset.act === "unapprove") unapprovePost(pid);
    if (b.dataset.act === "add") startComposer(pid, "", null);
    if (b.dataset.act === "copy") copyPost(pid);
    if (b.dataset.act === "download") downloadPost(pid);
  });
  feedEl.addEventListener("input", (e) => e.target.closest(".side-threads") && onThreadInput(e));
  feedEl.addEventListener("keydown", (e) => e.target.closest(".side-threads") && onThreadKey(e));
  feedEl.addEventListener(
    "toggle",
    (e) => {
      const d = e.target;
      if (d.classList && d.classList.contains("th-resolved")) {
        if (d.open) S.resolvedOpen.add(d.dataset.pid);
        else S.resolvedOpen.delete(d.dataset.pid);
      }
    },
    true
  );

  // Visuals: carousel counter, and a Drive preview when a Drive image cannot load.
  const syncCarousel = (car) => {
    const track = $(".vz-track", car);
    const n = $$(".vz-slide", car).length;
    const i = Math.max(0, Math.min(n - 1, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
    $("[data-vz-count]", car).textContent = `${i + 1} / ${n}`;
    $('[data-vz="prev"]', car).disabled = i === 0;
    $('[data-vz="next"]', car).disabled = i >= n - 1;
  };
  feedEl.addEventListener(
    "scroll",
    (e) => {
      if (e.target.classList && e.target.classList.contains("vz-track")) syncCarousel(e.target.closest(".vz-car"));
    },
    true
  );
  feedEl.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (img.tagName === "IMG" && img.dataset.drive) {
        img.insertAdjacentHTML("afterend", previewFrame(img.dataset.drive, img.alt));
        img.remove();
      }
    },
    true
  );

  // Channel tabs
  const tabsEl = $(".tabs");
  tabsEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) setTab(b.dataset.tab);
  });
  tabsEl.addEventListener("keydown", (e) => {
    const i = TABS.findIndex((t) => t.id === S.tab);
    let n = null;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    if (e.key === "ArrowLeft") n = (i + TABS.length - 1) % TABS.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = TABS.length - 1;
    if (n === null) return;
    e.preventDefault();
    setTab(TABS[n].id);
    $("#tab-" + TABS[n].id).focus();
  });

  const openPanelBtn = (btn) => () => (S.panel ? setPanel(false) : setPanel(true, btn));
  $("#cm-btn").addEventListener("click", openPanelBtn($("#cm-btn")));
  $("#cm-btn2").addEventListener("click", openPanelBtn($("#cm-btn2")));
  $("#pn-close").addEventListener("click", () => setPanel(false));
  $("#backdrop").addEventListener("click", () => setPanel(false));
  $("#signout-btn").addEventListener("click", signOut);
  const bellBtn = $("#bell-btn");
  if (bellBtn) {
    bellBtn.addEventListener("click", () => setBell(!S.bell.open));
    $("#bell-pop").addEventListener("click", (e) => {
      const b = e.target.closest("[data-bell]");
      if (!b) return;
      if (b.dataset.bell === "open") openNotification(b.dataset.id);
      if (b.dataset.bell === "read") {
        markRead([b.dataset.id]);
        bellBtn.focus();
      }
      if (b.dataset.bell === "all") {
        markRead(unreadList().map((c) => c.id));
        bellBtn.focus();
      }
    });
  }
  $("#tour-btn").addEventListener("click", startTour);
  for (const b of $$("[data-nav]")) {
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-disabled") !== "true") jumpPost(Number(b.dataset.nav));
    });
  }
  let navFrame = 0;
  window.addEventListener("scroll", () => {
    if (navFrame) return;
    navFrame = requestAnimationFrame(() => { navFrame = 0; syncNav(); });
  }, { passive: true });

  $("#batch-sel").addEventListener("change", (e) => switchBatch(e.target.value));

  $("#pn-filters").addEventListener("click", (e) => {
    const b = e.target.closest(".seg-btn");
    if (b) S.filter.state = b.dataset.state;
    if (e.target.closest("#mine-btn")) S.filter.mine = !S.filter.mine;
    renderFilters();
    renderList();
  });
  $("#post-filter").addEventListener("change", (e) => {
    S.filter.post = e.target.value;
    renderList();
  });

  $("#exp-btn").addEventListener("click", () => {
    const m = $("#exp-menu");
    const open = m.hidden;
    closeMenus();
    m.hidden = !open;
    $("#exp-btn").setAttribute("aria-expanded", String(open));
    if (open) $(".menu-item", m).focus();
  });
  $("#exp-menu").addEventListener("click", (e) => {
    const b = e.target.closest("[data-exp]");
    if (b) {
      doExport(b.dataset.exp);
      closeMenus();
      $("#exp-btn").focus();
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu-wrap")) closeMenus();
    if (S.bell.open && !e.target.closest(".menu-wrap")) setBell(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (S.bell.open) {
      setBell(false);
      $("#bell-btn").focus();
      return;
    }
    if (!$("#exp-menu").hidden) {
      closeMenus();
      return;
    }
    if (S.panel && !$("#modal-root").firstChild) setPanel(false);
  });

  const list = $("#pn-list");
  list.addEventListener("input", onThreadInput);
  list.addEventListener("keydown", onThreadKey);
  list.addEventListener("click", onThreadClick);

  // Warn before leaving while a comment is still on its way to the server.
  window.addEventListener("beforeunload", (e) => {
    const waiting = S.outbox.size > 0 || [...S.comments.values()].some((c) => c._pending);
    if (waiting) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  window.addEventListener("online", () => setBanner("off", null));
  window.addEventListener("offline", () => setBanner("off", "You are offline. Comments send when you reconnect."));
  if (!navigator.onLine) setBanner("off", "You are offline. Comments send when you reconnect.");
  window.matchMedia("(min-width: 1000px)").addEventListener("change", () => setPanel(S.panel));
  window.matchMedia("(min-width: 1700px)").addEventListener("change", () => {
    renderComposers();
    schedule();
  });

  // refresh relative times, and surface slow sends
  setInterval(() => {
    if (S.panel || S.outbox.size || VIEW.threads.length) schedule();
  }, 5000);

  if ("ResizeObserver" in window) {
    new ResizeObserver(() => document.documentElement.style.setProperty("--hdr-h", $("#hdr").offsetHeight + "px")).observe($("#hdr"));
  }
}

// ---------- start ----------
function startApp() {
  buildShell();
  renderFeed();
  renderFilters();
  wire();
  renderChrome();
  syncFeed();
  S.conn = "ok";
  document.body.dataset.backend = "ok";
  subscribe();
  if (isAdmin()) subscribeBell();
  if (location.hash.startsWith("#p-")) showPost(location.hash.slice(3));
  tourOnFirstVisit();
}

async function boot() {
  if (!CR.firebase) {
    S.conn = "none";
    return showLogin();
  }
  bootLoading();
  try {
    S.B = openBackend({ config: CR.firebase, emulator: CR.emulator });
    const user = await S.B.restore();
    if (user) return enter(user);
  } catch (e) {
    S.conn = "error";
  }
  showLogin(S.conn === "error" ? "Could not start the sign in service. Reload the page and try again." : "");
}

boot();
