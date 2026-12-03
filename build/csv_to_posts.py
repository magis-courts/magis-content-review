#!/usr/bin/env python3
"""Convert the Magis Content Calendar (three tabs exported as CSV) into posts.json.

Usage:
    python3 build/csv_to_posts.py --calendar local/calendar_magis.csv local/calendar_thaddeus.csv local/calendar_courtney.csv \
        --month 2026-12 --batch-title "December 2026" [--merge posts.json] [--assets local/assets]

Tabs and Post ID prefixes: Magis (MG-0001), Thaddeus (TH-0001), Courtney (CO-0001).
The Post ID is the permanent identity of a post. Comments stay attached to it.

Creative Assets (one entry per line, in slide order):
  * a file name such as th-0001-1.png, read from the assets folder (the build encrypts it per tab)
  * a Google Drive share link, or a direct https link to an image or video file
  * a video is one Drive link to a zip file, or an https link to an mp4 or webm
  * a prefix image:, pdf: or video: sets the type

A repost on the Magis tab is written Reshare of TH-0001 (or CO-0001) in Format.
"""
import argparse, csv, datetime, json, os, re, sys

TABS = [
    # id, sheet tab name, post id prefix, name shown on the post
    {"id": "magis", "name": "Magis", "prefix": "MG", "author": "Magis"},
    {"id": "thaddeus", "name": "Thaddeus", "prefix": "TH", "author": "Thaddeus Diamond"},
    {"id": "courtney", "name": "Courtney", "prefix": "CO", "author": "Courtney Wachal"},
]
BY_ID = {t["id"]: t for t in TABS}
BY_PREFIX = {t["prefix"]: t for t in TABS}
STATUSES = ("Draft", "For Revision", "Approved", "Scheduled", "Published")
CAL = {
    "id": "Post ID",
    "title": "Post Title",
    "date": "Publish Date",
    "fmt": "Format",
    "text": "Post Text",
    "first": "LinkedIn First Comment",
    "assets": "Creative Assets",
    "alt": "Alt Text (Image Description)",
    "status": "Status",
}
ID_RE = re.compile(r"^[A-Z]{2}-\d{4}$")
DRIVE_ID_PATTERNS = [r"/file/d/([A-Za-z0-9_-]{10,})", r"[?&]id=([A-Za-z0-9_-]{10,})", r"/d/([A-Za-z0-9_-]{10,})"]
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif")
VIDEO_EXT = (".mp4", ".webm")
FORMAT_HELP = "Text only, Text only long, Poll, Photo, Carousel (N slides), Single image, Short video, Product demo video, or Reshare of TH-0001"
SMALL = {"a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "via", "with"}


def title_case(s):
    words = s.split(" ")
    out = []
    for i, w in enumerate(words):
        lw = w.lower()
        if i not in (0, len(words) - 1) and lw in SMALL:
            out.append(lw)
        elif w.isupper() and len(w) > 1:
            out.append(w)
        else:
            out.append(w[:1].upper() + w[1:])
    return " ".join(out)


def display_date(iso):
    d = datetime.date.fromisoformat(iso)
    return d.strftime("%a, %b ") + str(d.day) + d.strftime(", %Y")


def format_kind(fmt_raw):
    low = fmt_raw.strip().lower()
    for prefix, kind in (
        ("reshare", "reshare"),
        ("carousel", "carousel"),
        ("product demo video", "video"),
        ("short video", "video"),
        ("single image", "image"),
        ("photo", "image"),
        ("poll", "text"),
        ("text only", "text"),
    ):
        if low.startswith(prefix):
            return kind
    return None


def display_format(raw):
    r = raw.strip()
    low = r.lower()
    if low.startswith("reshare"):
        return "Repost"
    m = re.match(r"carousel \((\d+) slides?\)", low)
    if m:
        return "Carousel, %s Slides" % m.group(1)
    if low.startswith("product demo video"):
        tail = re.search(r"about (\d+) seconds", low)
        return "Product Demo Video" + (", About %s Seconds" % tail.group(1) if tail else "")
    if low.startswith("single image"):
        return "Single Image, Stat Callout" if "stat callout" in low else "Single Image"
    if low.startswith("text only"):
        return "Text Only, Long" if "long" in low else "Text Only"
    return title_case(re.sub(r"\s*\(.*?\)", "", r))


def parse_visuals(cell, fmt_raw, n, assets_dir=None):
    """Read Creative Assets into a list of visuals. Raises SystemExit with a plain message on a bad entry."""
    cell = (cell or "").strip()
    if not cell:
        return None
    tokens = [t for t in re.split(r"[\s;,]+", cell) if t]
    low = fmt_raw.lower()
    is_video_fmt = low.startswith("product demo video") or low.startswith("short video")
    out = []
    for tok in tokens:
        m = re.match(r"^(image|pdf|video):(.+)$", tok, re.I)
        kind, link = (m.group(1).lower(), m.group(2)) if m else (None, tok)
        if kind is None:
            if is_video_fmt:
                kind = "video"
            elif low.startswith("carousel") and len(tokens) == 1 and ("drive.google.com" in link or "docs.google.com" in link):
                kind = "pdf"
            else:
                kind = "image"
        if "://" not in link and "/" not in link and link.lower().endswith(IMAGE_EXT):
            if kind != "image":
                raise SystemExit("Post %s: the file %s is an image, so the Format must be an image or carousel." % (n, link))
            if assets_dir is not None and not os.path.exists(os.path.join(assets_dir, link)):
                raise SystemExit("Post %s: the file %s is not in the assets folder %s." % (n, link, assets_dir))
            out.append({"type": "image", "file": link})
            continue
        if "drive.google.com" in link or "docs.google.com" in link:
            drive = None
            for pat in DRIVE_ID_PATTERNS:
                hit = re.search(pat, link)
                if hit:
                    drive = hit.group(1)
                    break
            if not drive:
                raise SystemExit("Post %s: cannot read a Drive file id from the link: %s" % (n, link))
            out.append({"type": kind, "drive": drive})
            continue
        path = link.split("?")[0].lower()
        ok_ext = IMAGE_EXT if kind == "image" else VIDEO_EXT if kind == "video" else ()
        if link.startswith("https://") and path.endswith(ok_ext):
            out.append({"type": kind, "url": link})
            continue
        raise SystemExit("Post %s: cannot use the visual entry: %s (use a file name from the assets folder, a Google Drive share link, or an https link to an image or video file)" % (n, link))
    kinds = {v["type"] for v in out}
    if len(kinds) > 1:
        raise SystemExit("Post %s: all visual entries must be the same type, found %s" % (n, ", ".join(sorted(kinds))))
    if out[0]["type"] in ("video", "pdf") and len(out) > 1:
        raise SystemExit("Post %s: a %s takes one entry, found %d" % (n, out[0]["type"], len(out)))
    return out


def read_calendar(path, tab):
    """Read one tab of the Content Calendar, exported as CSV. Returns rows with their sheet row number."""
    with open(path, newline="", encoding="utf-8-sig") as fh:
        reader = csv.DictReader(fh)
        missing = [c for c in CAL.values() if c not in (reader.fieldnames or [])]
        if missing:
            raise SystemExit("%s tab: these columns are missing: %s" % (tab["name"], ", ".join(missing)))
        out = []
        for i, raw in enumerate(reader, start=2):
            row = {k: (v or "").strip("\r\n ") for k, v in raw.items() if k}
            if not any(row.values()):
                continue
            row["_row"] = i
            row["_tab"] = tab
            out.append(row)
    return out


def build_batch_calendar(paths, month, batch_title, assets_dir=None):
    """Build one batch (one month) from the three tabs. paths: three CSV files in the order Magis, Thaddeus, Courtney."""
    rows = []
    for tab, path in zip(TABS, paths):
        rows += read_calendar(path, tab)
    seen = {}
    posts = []
    for row in rows:
        tab = row["_tab"]
        where = "%s tab, row %d" % (tab["name"], row["_row"])
        pid = row[CAL["id"]]
        if not pid:
            raise SystemExit("%s: Post ID is empty. Fill it with the ID script, or type the next free ID." % where)
        if not ID_RE.match(pid):
            raise SystemExit("%s: Post ID %r must look like %s-0001." % (where, pid, tab["prefix"]))
        if not pid.startswith(tab["prefix"] + "-"):
            raise SystemExit("%s: Post ID %s must start with %s- on the %s tab." % (where, pid, tab["prefix"], tab["name"]))
        if pid in seen:
            raise SystemExit("%s: Post ID %s is already used in %s." % (where, pid, seen[pid]))
        seen[pid] = where
        iso = row[CAL["date"]]
        try:
            datetime.date.fromisoformat(iso)
        except ValueError:
            raise SystemExit("%s: Publish Date %r must be written YYYY-MM-DD." % (where, iso))
        if not iso.startswith(month + "-"):
            continue
        fmt_raw = row[CAL["fmt"]]
        kind = format_kind(fmt_raw)
        if not kind:
            raise SystemExit("%s: Format %r is not one of: %s." % (where, fmt_raw, FORMAT_HELP))
        text = row[CAL["text"]]
        if not text:
            raise SystemExit("%s: Post Text is empty." % where)
        status = row[CAL["status"]] or "Draft"
        if status not in STATUSES:
            raise SystemExit("%s: Status %r must be one of %s." % (where, status, ", ".join(STATUSES)))
        reshare = None
        if kind == "reshare":
            if tab["id"] != "magis":
                raise SystemExit("%s: only the Magis tab holds reposts." % where)
            m = re.match(r"reshare of ([A-Z]{2}-\d{4})\s*$", fmt_raw, re.I)
            if not m:
                raise SystemExit("%s: write a repost as Reshare of TH-0001 (the ID of the founder post)." % where)
            reshare = m.group(1).upper()
        visuals = parse_visuals(row[CAL["assets"]], fmt_raw, pid, assets_dir)
        if visuals and kind in ("text", "reshare"):
            raise SystemExit("%s: a %s post takes no Creative Assets. Use Photo, Single image, Carousel or Short video." % (where, "text only" if kind == "text" else "repost"))
        if visuals and kind == "video" and visuals[0]["type"] != "video":
            raise SystemExit("%s: a video post needs one Drive link to the video zip, or an https link to an mp4." % where)
        title = row[CAL["title"]] or text.split("\n")[0]
        pages = None
        if kind == "carousel":
            m = re.search(r"\((\d+) slides?\)", fmt_raw, re.I)
            pages = int(m.group(1)) if m else None
            if pages and visuals and len(visuals) > 1 and len(visuals) != pages:
                raise SystemExit("%s: the Format says %d slides but Creative Assets lists %d." % (where, pages, len(visuals)))
        posts.append({
            "post_id": pid,
            "n": 0,
            "iso": iso,
            "date": display_date(iso),
            "who": tab["id"],
            "fmt": display_format(fmt_raw),
            "kind": kind,
            "pages": pages,
            "status": status,
            "title": title,
            "short": title if len(title) <= 44 else title[:41].rstrip() + "...",
            "caption": text,
            "comment": row[CAL["first"]] or None,
            "alt": (row[CAL["alt"]] or None) if kind not in ("text", "reshare") else None,
            "media": None,
            "visuals": visuals,
            "reshare": reshare,
        })
    ids = {p["post_id"]: p for p in posts}
    for p in posts:
        if not p["reshare"]:
            continue
        target = ids.get(p["reshare"])
        if not target or target["who"] not in ("thaddeus", "courtney"):
            raise SystemExit("Post %s reshares %s, which is not a Thaddeus or Courtney post in %s." % (p["post_id"], p["reshare"], month))
        # The repost carries its own copy of what the card shows, so a Magis reader never needs another tab's key.
        p["embed"] = {
            "post_id": target["post_id"],
            "who": target["who"],
            "date": target["date"],
            "first": target["caption"].split("\n")[0],
            "visuals": target["visuals"] if target["visuals"] and target["visuals"][0]["type"] == "image" else None,
            "alt": target["alt"],
            "short": target["short"],
        }
    order = {t["id"]: i for i, t in enumerate(TABS)}
    posts.sort(key=lambda p: (p["iso"], order[p["who"]], p["post_id"]))
    for i, p in enumerate(posts, start=1):
        p["n"] = i
    return {"id": month, "title": batch_title, "posts": posts}


def merge(existing, batch):
    existing["batches"] = [b for b in existing["batches"] if b["id"] != batch["id"]] + [batch]
    existing["batches"].sort(key=lambda b: b["id"])
    return existing


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--calendar", nargs=3, required=True, metavar=("MAGIS_CSV", "THADDEUS_CSV", "COURTNEY_CSV"), help="the three Content Calendar tabs, exported as CSV, in this order")
    ap.add_argument("--month", required=True, help="YYYY-MM")
    ap.add_argument("--batch-title", required=True)
    ap.add_argument("--merge")
    ap.add_argument("--assets", default="local/assets", help="folder with the image files named in Creative Assets")
    ap.add_argument("--out", default="posts.json")
    a = ap.parse_args()
    if not re.match(r"^\d{4}-\d{2}$", a.month):
        raise SystemExit("--month must look like 2026-12")
    batch = build_batch_calendar(a.calendar, a.month, a.batch_title, a.assets)
    if not batch["posts"]:
        raise SystemExit("No posts have a Publish Date in %s." % a.month)
    missing = [p["post_id"] for p in batch["posts"] if p["kind"] in ("carousel", "image", "video") and not p["visuals"]]
    if missing:
        print("NOTE: %d posts have no Creative Assets yet and show a placeholder: %s" % (len(missing), ", ".join(missing)))
    data = {"batches": []}
    if a.merge and os.path.exists(a.merge):
        data = json.load(open(a.merge, encoding="utf-8"))
    data = merge(data, batch)
    with open(a.out, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1, ensure_ascii=False)
    print("Wrote %s with %d posts in batch %s" % (a.out, len(batch["posts"]), batch["id"]))


if __name__ == "__main__":
    main()
