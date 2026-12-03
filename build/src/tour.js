// Quick tour: a dimmed page, a ring around one control and a small card with Back, Next and Skip Tour.
// It opens by itself on a first visit (once per device) and again from the Take The Tour button.
// The tour never writes a comment, an approval or a name. Steps that would write are shown but locked.

const KEY = "cr_tour_done";

const $ = (s) => document.querySelector(s);
const seen = () => {
  try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; }
};
const mark = () => {
  try { localStorage.setItem(KEY, "1"); } catch (e) { /* private mode: the tour simply opens again next time */ }
};

function visible(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  for (let c = el; c && c !== document.body; c = c.parentElement) {
    if (c.hidden) return false;
    const st = getComputedStyle(c);
    if (st.display === "none" || st.visibility === "hidden") return false;
  }
  return true;
}
function firstVisible(sel) {
  for (const el of document.querySelectorAll(sel)) if (visible(el)) return el;
  return null;
}
const has = (sel) => !!firstVisible(sel);
const click = (sel) => { const el = firstVisible(sel); if (el) el.click(); };

const STEPS = [
  {
    title: "Welcome",
    body: "Here you read each LinkedIn post as it will look, then comment on it or approve it. This quick tour shows the controls. Nothing you do in the tour is saved.",
  },
  {
    title: "Your Tabs",
    body: "Posts are split by author. The number on each tab is how many of its posts still need review.",
    hint: "Click the second tab.",
    sel: ".tabs",
    hit: ".tab:nth-child(2)",
    skipIf: () => document.querySelectorAll(".tab").length < 2,
  },
  {
    title: "Progress Bar",
    body: "The bar fills as posts get approved, across all your tabs. It counts posts waiting for review and posts waiting for approval.",
    sel: "#progress",
  },
  {
    title: "Next Post",
    body: "Previous Post and Next Post jump to the posts that still need review or approval. Approved posts are skipped.",
    sel: "#postnav",
  },
  {
    title: "The Post",
    body: "Each post shows as it will look on LinkedIn, with its visual.",
    sel: ".post-main .card-slot",
  },
  {
    title: "Comment On Words",
    body: "Select any words in the post and a Comment button appears. Your note stays attached to those exact words.",
    sel: ".post-main .li-cap",
  },
  {
    title: "Add Comment",
    body: "These buttons sit beside every post. Add Comment is for a note on the whole post.",
    hint: "Click Add Comment.",
    sel: ".rail-add",
    done: () => has("#composer"),
  },
  {
    title: "Write Your Note",
    body: "Type your note here and press Post Comment. The team sees it right away. The tour closes this box without saving anything.",
    sel: "#composer",
    inert: true,
    leave: () => click("#composer-cancel"),
  },
  {
    title: "Copy And Download",
    body: "Copy Post Text copies the words of the post. Download saves the images, one file for a single image or one zip for a carousel.",
    sel: ".rail-btn[data-act=copy]",
    inert: true,
  },
  {
    title: "Approve",
    body: "Press Approve when a post is ready to go. A new comment on an approved post takes the approval back. Undo Approval withdraws an approval at any time.",
    sel: ".rail-approve",
    inert: true,
    skipIf: () => !has(".rail-approve"),
  },
  {
    title: "Comment Threads",
    body: "Comments on a post stay in this column, below the buttons. Use Reply to answer and Resolve when a note is handled.",
    sel: ".post-side",
    skipIf: () => !has(".post-side .th, .post-side .th-resolved"),
  },
  {
    title: "All Comments",
    body: "The Comments button opens every comment on every post in one list.",
    hint: "Click Comments.",
    sel: "#cm-btn, #cm-btn2",
    done: () => document.body.classList.contains("panel-open"),
    wait: 450,
  },
  {
    title: "The Comments Panel",
    body: "Filter by All, Open or Resolved, or by one post. Export Comments saves a copy of everything.",
    sel: "#panel",
    leave: () => { if (document.body.classList.contains("panel-open")) click("#pn-close"); },
  },
  {
    title: "Your Account",
    body: "You are signed in under your own name, and your name goes on every comment you write. Sign Out ends your session on this device.",
    sel: "#signout-btn",
  },
  {
    title: "Notifications",
    body: "The bell lists comments you have not read yet. Mark a comment as read, or mark them all at once.",
    sel: "#bell-btn",
    inert: true,
    skipIf: () => !has("#bell-btn"),
  },
  {
    title: "Replay The Tour",
    body: "Press Take The Tour whenever you want to see this again.",
    sel: "#tour-btn",
  },
  {
    title: "You Are Ready",
    body: "That is the whole tour. Read each post, comment where the words need work and approve the ones that are ready.",
  },
];

let on = false;
let i = 0;
let dir = 1;
let timer = 0;
let advancing = false;
let startTab = "";
let els = null;
let returnFocus = null;

function make() {
  if (els) return els;
  const dims = [0, 1, 2, 3].map(() => {
    const d = document.createElement("div");
    d.className = "tdim";
    d.hidden = true;
    d.setAttribute("aria-hidden", "true");
    return d;
  });
  const ring = document.createElement("div");
  ring.className = "tring";
  ring.hidden = true;
  ring.setAttribute("aria-hidden", "true");
  const block = document.createElement("div");
  block.className = "tblock";
  block.hidden = true;
  block.setAttribute("aria-hidden", "true");
  const tip = document.createElement("div");
  tip.className = "ttip";
  tip.hidden = true;
  tip.setAttribute("role", "dialog");
  tip.setAttribute("aria-label", "Quick Tour");
  document.body.append(...dims, ring, block, tip);
  els = { dims, ring, block, tip };
  els.tip.addEventListener("click", (e) => {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    const a = b.getAttribute("data-a");
    if (a === "skip") close();
    else if (a === "back") go(i - 1);
    else if (i >= STEPS.length - 1) close();
    else go(i + 1);
  });
  return els;
}

function target() {
  const s = STEPS[i];
  return s.sel ? firstVisible(s.sel) : null;
}

function build() {
  const s = STEPS[i];
  const first = i === 0;
  const last = i === STEPS.length - 1;
  const label = first || last ? "Guided Tour" : `Step ${i} Of ${STEPS.length - 2}`;
  els.tip.innerHTML = `<p class="tstep">${label}</p><h2 class="thead">${s.title}</h2><p>${s.body}</p>${s.hint ? `<p class="thint">${s.hint}</p>` : ""}
    <div class="trow"><button type="button" class="btn btn-quiet" data-a="skip">${last ? "Close" : "Skip Tour"}</button>
    <div class="tbtns">${i > 0 && !last ? `<button type="button" class="btn btn-quiet" data-a="back">Back</button>` : ""}<button type="button" class="btn btn-main" data-a="next">${first ? "Start Tour" : last ? "Start Reviewing" : "Next"}</button></div></div>`;
}

function place() {
  if (!on) return;
  const { dims, ring, block, tip } = els;
  const t = target();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!t) {
    dims[0].style.cssText = `left:0;top:0;width:${vw}px;height:${vh}px`;
    dims.slice(1).forEach((d) => (d.style.cssText = "width:0;height:0"));
    dims.forEach((d) => (d.hidden = false));
    ring.hidden = true;
    block.hidden = true;
    tip.classList.add("tcenter");
    tip.style.left = "";
    tip.style.top = "";
    tip.hidden = false;
    return;
  }
  tip.classList.remove("tcenter");
  const r = t.getBoundingClientRect();
  const pad = 6;
  const L = Math.max(0, r.left - pad);
  const T = Math.max(0, r.top - pad);
  const R = Math.min(vw, r.right + pad);
  const B = Math.min(vh, r.bottom + pad);
  dims[0].style.cssText = `left:0;top:0;width:${vw}px;height:${T}px`;
  dims[1].style.cssText = `left:0;top:${B}px;width:${vw}px;height:${Math.max(0, vh - B)}px`;
  dims[2].style.cssText = `left:0;top:${T}px;width:${L}px;height:${B - T}px`;
  dims[3].style.cssText = `left:${R}px;top:${T}px;width:${Math.max(0, vw - R)}px;height:${B - T}px`;
  ring.style.cssText = `left:${L}px;top:${T}px;width:${R - L}px;height:${B - T}px`;
  dims.forEach((d) => (d.hidden = false));
  ring.hidden = false;
  tip.hidden = false;
  if (STEPS[i].inert) {
    block.style.cssText = `left:${L}px;top:${T}px;width:${R - L}px;height:${B - T}px`;
    block.hidden = false;
  } else block.hidden = true;
  const th = tip.offsetHeight;
  const tw = tip.offsetWidth;
  const cl = Math.max(8, Math.min(L, vw - tw - 8));
  let top;
  let left;
  if (B + 12 + th < vh - 8) { top = B + 12; left = cl; }
  else if (T - 12 - th > 8) { top = T - 12 - th; left = cl; }
  else if (L - 12 - tw > 8) { left = L - 12 - tw; top = Math.max(8, Math.min(T, vh - th - 8)); }
  else if (R + 12 + tw < vw - 8) { left = R + 12; top = Math.max(8, Math.min(T, vh - th - 8)); }
  else { left = Math.max(8, (vw - tw) / 2); top = (T + B) / 2 > vh / 2 ? 8 : vh - th - 8; }
  tip.style.left = left + "px";
  tip.style.top = top + "px";
}

function bring() {
  const t = target();
  if (!t) return;
  const r = t.getBoundingClientRect();
  for (let c = t; c && c !== document.body; c = c.parentElement) if (getComputedStyle(c).position === "fixed") return;
  if (r.top < 150 || r.bottom > window.innerHeight - 70) {
    window.scrollTo({ top: Math.max(0, r.top + window.pageYOffset - Math.max(190, window.innerHeight * 0.25)), behavior: "auto" });
  }
}

function show() {
  const s = STEPS[i];
  advancing = false;
  if (s.skipIf && s.skipIf()) {
    i = Math.max(0, Math.min(STEPS.length - 1, i + dir));
    return show();
  }
  build();
  bring();
  place();
  const b = els.tip.querySelector("[data-a=next]");
  if (b) b.focus({ preventScroll: true });
}

function go(n) {
  if (n < 0 || n >= STEPS.length) return;
  if (STEPS[i].leave) STEPS[i].leave();
  dir = n >= i ? 1 : -1;
  i = n;
  show();
}

function tick() {
  if (!on) return;
  const s = STEPS[i];
  place();
  if (s.done && !advancing && s.done()) {
    advancing = true;
    setTimeout(() => { if (on && STEPS[i] === s) go(i + 1); }, s.wait || 350);
  }
}

function onHit(e) {
  if (!on) return;
  const s = STEPS[i];
  if (!s.hit || advancing) return;
  if (!(e.target.closest && e.target.closest(s.hit))) return;
  advancing = true;
  setTimeout(() => { if (on && STEPS[i] === s) go(i + 1); }, s.wait || 500);
}

function onKey(e) {
  if (on && e.key === "Escape") { e.stopPropagation(); close(); }
}

function close() {
  if (!on) return;
  on = false;
  clearInterval(timer);
  const { dims, ring, block, tip } = els;
  dims.forEach((d) => (d.hidden = true));
  ring.hidden = true;
  block.hidden = true;
  tip.hidden = true;
  if (STEPS[i].leave) STEPS[i].leave();
  if (document.body.classList.contains("panel-open")) click("#pn-close");
  if (has("#composer")) click("#composer-cancel");
  const cur = $(".tab[aria-selected=true]");
  if (cur && startTab && cur.dataset.tab !== startTab) click("#tab-" + startTab);
  mark();
  window.scrollTo(0, 0);
  document.removeEventListener("click", onHit, true);
  document.removeEventListener("keydown", onKey, true);
  if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
}

export function startTour() {
  if (on) return;
  make();
  const cur = $(".tab[aria-selected=true]");
  startTab = (cur && cur.dataset.tab) || "";
  returnFocus = document.activeElement;
  if (document.body.classList.contains("panel-open")) click("#pn-close");
  if (has("#composer")) click("#composer-cancel");
  const firstTab = document.querySelector(".tab");
  if (firstTab && startTab !== firstTab.dataset.tab) firstTab.click();
  i = 0;
  dir = 1;
  on = true;
  window.scrollTo(0, 0);
  document.addEventListener("click", onHit, true);
  document.addEventListener("keydown", onKey, true);
  show();
  clearInterval(timer);
  timer = setInterval(tick, 140);
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
}

// Opens the tour once per device, after the reviewer has chosen a name and the posts are on screen.
export function tourOnFirstVisit() {
  if (seen()) return;
  const wait = setInterval(() => {
    if (seen()) return clearInterval(wait);
    const modal = $("#modal-root");
    if ($(".post") && modal && !modal.firstElementChild && !on) {
      clearInterval(wait);
      startTour();
    }
  }, 400);
}
