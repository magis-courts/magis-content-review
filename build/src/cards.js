// LinkedIn style post cards for the Magis portal.
// Every function returns an HTML string. Text is always escaped.

export const esc = (s) =>
  String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const URL_RE = /https?:\/\/[^\s<]+/g;
const TAG_RE = /#[A-Za-z0-9]+/g;

// Build caption HTML from plain text. The element text content always equals the
// plain text, so selection offsets map straight back to the stored caption.
// hls: [{ s, e, id }] ranges to highlight (anchored comment quotes).
export function captionHtml(text, hls = []) {
  const tokens = [];
  for (const m of text.matchAll(URL_RE)) tokens.push({ s: m.index, e: m.index + m[0].length });
  for (const m of text.matchAll(TAG_RE)) {
    const s = m.index;
    if (tokens.some((t) => s >= t.s && s < t.e)) continue;
    tokens.push({ s, e: s + m[0].length });
  }
  const cuts = new Set([0, text.length]);
  tokens.forEach((t) => (cuts.add(t.s), cuts.add(t.e)));
  hls.forEach((h) => (cuts.add(h.s), cuts.add(h.e)));
  const pts = [...cuts].sort((a, b) => a - b);
  let out = "";
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a === b) continue;
    const chunk = esc(text.slice(a, b));
    const isLink = tokens.some((t) => t.s <= a && b <= t.e);
    const ids = hls.filter((h) => h.s <= a && b <= h.e).map((h) => h.id);
    if (ids.length) {
      out += `<mark class="hl${isLink ? " li-link" : ""}" data-tids="${esc(ids.join(" "))}">${chunk}</mark>`;
    } else if (isLink) {
      out += `<span class="li-link">${chunk}</span>`;
    } else {
      out += chunk;
    }
  }
  return out;
}


// ---- Visuals: encrypted images packaged by the build, Drive links, direct links, and video files ----
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const driveThumb = (id) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1200`;
const drivePreview = (id) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
const visualAlt = (post) => post.alt || post.short || post.title || "Post visual";

export const AUTHORS = {
  magis: { name: "Magis", kind: "Company Page", initials: "M" },
  thaddeus: { name: "Thaddeus Diamond", kind: "Personal Profile", initials: "TD" },
  courtney: { name: "Courtney Wachal", kind: "Personal Profile", initials: "CW" },
};

// Shown for a carousel, image or video post whose Creative Assets are still empty.
function visualPlaceholder(post) {
  const label = post.kind === "video" ? "Video" : post.kind === "carousel" ? "Carousel" : "Image";
  const shape = post.kind === "video" ? "vz-sq" : "vz-45";
  const icon = `<svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 18l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  return `<div class="vz ${shape} vz-empty" role="img" aria-label="${label} not added yet"><div class="vz-empty-in">${icon}<div class="vz-empty-t">${label} not added yet</div></div></div>`;
}

const chevron = (dir) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="${dir === "prev" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// tab is the tab whose key opens the image. The app decrypts it after the card is on the page.
function imageTag(v, alt, tab) {
  if (v.asset) {
    return `<img class="vz-img" src="${BLANK}" data-asset="${esc(v.asset)}" data-tab="${esc(tab)}" data-mime="${esc(v.mime || "image/png")}" alt="${esc(alt)}" decoding="async">`;
  }
  const src = v.drive ? driveThumb(v.drive) : v.url;
  const attrs = v.drive ? ` data-drive="${esc(v.drive)}"` : "";
  return `<img class="vz-img" src="${esc(src)}"${attrs} alt="${esc(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
}

export function previewFrame(id, title) {
  return `<iframe class="vz-frame" src="${esc(drivePreview(id))}" title="${esc(title)}" loading="lazy" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer"></iframe>`;
}

const playIcon = `<svg viewBox="0 0 30 34" width="30" height="34" aria-hidden="true" focusable="false"><path d="M4 2l24 15L4 32z" fill="#fff"/></svg>`;

// Full size visual inside a post card.
export function visualsFull(post) {
  const list = post.visuals;
  const alt = visualAlt(post);
  const type = list[0].type;
  if (type === "video") {
    const v = list[0];
    if (v.url) return `<div class="vz vz-sq"><video class="vz-media" controls preload="metadata" playsinline src="${esc(v.url)}" aria-label="${esc(alt)}"></video></div>`;
    // A Drive video is one zip file. It downloads with the Download button beside the post.
    return `<div class="vz vz-sq vz-video" role="img" aria-label="${esc(alt)}"><div class="vz-video-in"><span class="vz-play">${playIcon}</span><span class="vz-video-t">Video File</span><span class="vz-video-s">Use Download beside the post</span></div></div>`;
  }
  if (type === "pdf") return `<div class="vz vz-45">${previewFrame(list[0].drive, alt)}</div>`;
  if (list.length === 1) return `<div class="vz vz-45">${imageTag(list[0], alt, post.who)}</div>`;
  const n = list.length;
  const slides = list.map((v, i) => `<figure class="vz-slide">${imageTag(v, `Slide ${i + 1} of ${n}`, post.who)}</figure>`).join("");
  return `<div class="vz vz-45 vz-car" role="group" aria-roledescription="carousel" aria-label="${esc(alt)}">
    <div class="vz-track" tabindex="0" aria-label="Slides, use the arrow keys to move">${slides}</div>
    <div class="vz-chip" data-vz-count aria-hidden="true">1 / ${n}</div>
    <button type="button" class="vz-nav vz-prev" data-vz="prev" aria-label="Previous Slide" disabled>${chevron("prev")}</button>
    <button type="button" class="vz-nav vz-next" data-vz="next" aria-label="Next Slide">${chevron("next")}</button>
  </div>`;
}

// Image cover for a repost embed. Returns "" when the original has no image.
function visualThumb(orig, tab) {
  const first = orig.visuals && orig.visuals[0];
  if (!first || first.type !== "image") return "";
  return `<div class="vz vz-thumb">${imageTag(first, visualAlt(orig), tab)}</div>`;
}

const icons = {
  like: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M7 10v11H3V10h4zm0 0l4-8c1.6 0 2.6 1.3 2.3 2.8L12.7 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  comment: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 20l1-4.6A8 8 0 1 1 21 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  repost: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  send: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};


function avatar(who, size) {
  if (who === "magis") return `<span class="av av-magis av-${size}" aria-hidden="true"></span>`;
  return `<span class="av av-person av-${size}" aria-hidden="true">${esc((AUTHORS[who] || { initials: "?" }).initials)}</span>`;
}

const globe = `<svg class="globe" viewBox="0 0 16 16" width="12" height="12" aria-label="Public" role="img" focusable="false"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 8h13M8 1.5c2 2 2.8 4.2 2.8 6.5S10 12.5 8 14.5C6 12.5 5.2 10.3 5.2 8S6 3.5 8 1.5z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`;
export const authorName = (who) => (AUTHORS[who] || { name: who }).name;
const authorKind = (who) => (AUTHORS[who] || { kind: "" }).kind;

// A repost shows the original post's first line and cover. The data travels inside the reposting tab's own file.
function reshareEmbed(e, tab) {
  const thumb = visualThumb(e, tab);
  return `<div class="li-embed">
    <div class="li-hd li-hd-sm">${avatar(e.who, "sm")}<div><div class="li-name">${esc(authorName(e.who))}</div><div class="li-sub">${esc(authorKind(e.who))} &#183; ${esc(e.date)} &#183; ${globe}</div></div></div>
    <div class="li-embed-cap">${captionHtml(e.first)}</div>${thumb}</div>`;
}

// Full card. hls highlights quotes in the post text.
export function renderCard(post, ctx, hls = []) {
  const wantsVisual = ["carousel", "image", "video"].includes(post.kind);
  const media = post.visuals && post.visuals.length ? visualsFull(post) : wantsVisual ? visualPlaceholder(post) : "";
  const embed = post.reshare && post.embed ? reshareEmbed(post.embed, post.who) : "";
  const first = post.comment
    ? `<div class="li-fc">${avatar(post.who, "xs")}<div class="li-fc-body"><div class="li-fc-name">${esc(authorName(post.who))} <span class="li-fc-tag">&#183; Author</span></div><div class="li-fc-text">${captionHtml(post.comment)}</div></div></div>`
    : "";
  const act = ["like", "comment", "repost", "send"]
    .map((k) => `<span class="li-act-i">${icons[k]}<span>${k[0].toUpperCase() + k.slice(1)}</span></span>`)
    .join("");
  return `<div class="li-card" data-pid="${esc(post.post_id)}">
    <div class="li-hd">${avatar(post.who, "md")}<div><div class="li-name">${esc(authorName(post.who))}</div><div class="li-sub">${esc(authorKind(post.who))} &#183; ${esc(post.date)} &#183; ${globe}</div></div></div>
    <div class="li-cap" data-cap="${esc(post.post_id)}">${captionHtml(post.caption, hls)}</div>
    ${media}${embed}
    <div class="li-act" aria-hidden="true">${act}</div>
    ${first}
  </div>`;
}
