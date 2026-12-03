#!/usr/bin/env python3
"""Make synthetic test data (no real post copy): three calendar CSVs, image files and a fake tab keys file.
Writes into build/dist/fixtures. Run from the repo root."""
import base64, csv, json, os, secrets, struct, sys, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "build", "dist", "fixtures")
os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)
HEAD = ["Post ID", "Post Title", "Publish Date", "Format", "Post Text", "LinkedIn First Comment", "Creative Assets", "Alt Text (Image Description)", "Comments", "Status", "Target Audience", "Revision Notes", "LinkedIn Post URL"]


def png(path, w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    open(path, "wb").write(data)


for i, (name, rgb) in enumerate([("th-0001.png", (30, 95, 148)), ("th-0002-1.png", (18, 39, 74)), ("th-0002-2.png", (224, 185, 85)), ("th-0002-3.png", (28, 107, 75)), ("co-0001.png", (122, 90, 18))]):
    png(os.path.join(OUT, "assets", name), 40 + i, 50, rgb)


def row(pid, title, date, fmt, text, first="", assets="", alt="", status="Draft"):
    return [pid, title, date, fmt, text, first, assets, alt, "", status, "", "", ""]


tabs = {
    "magis": [
        row("MG-0001", "Magis intro", "2026-12-07", "Text only", "Magis turns the courtroom conversation into the structured record."),
        row("MG-0002", "Repost of the builder post", "2026-12-08", "Reshare of TH-0001", "Worth a read from our co-founder."),
        row("MG-0003", "Documentation poll", "2026-12-10", "Poll", "How much time does documentation take in your hearing?\nA) Under 10 minutes\nB) 10 to 30 minutes\nC) Over 30 minutes"),
    ],
    "thaddeus": [
        row("TH-0001", "Why I am building for courts", "2026-12-07", "Single image", "THADDEUS-FIRSTLINE-VISIBLE-ON-MAGIS\n\nThe rest of the builder post stays on the Thaddeus tab.", "https://example.com/demo", "th-0001.png", "A blue test image"),
        row("TH-0002", "The team behind the paperwork", "2026-12-09", "Carousel (3 slides)", "Three slides about the team and the paperwork.", "", "th-0002-1.png\nth-0002-2.png\nth-0002-3.png", "Three colored test slides"),
        row("TH-0003", "Typing during a hearing", "2026-12-11", "Short video", "A short talking head video about typing during a hearing.", "", "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view", "A video"),
        row("TH-0004", "Private builder note", "2026-12-14", "Text only", "THADDEUSSECRETMARK only Thaddeus and Jason may read this."),
    ],
    "courtney": [
        row("CO-0001", "The weekly status hearing", "2026-12-07", "Photo", "A photo from the bench, no names.", "", "co-0001.png", "A brown test image"),
        row("CO-0002", "What recovery asks", "2026-12-09", "Text only", "COURTNEYSECRETMARK only Courtney and Jason may read this."),
    ],
}
for tab, rows in tabs.items():
    with open(os.path.join(OUT, "calendar_%s.csv" % tab), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(HEAD)
        w.writerows(rows)

pw = {n: secrets.token_urlsafe(18) for n in ["Thaddeus", "Courtney", "Jason", "Geri", "Nobody"]}
json.dump(pw, open(os.path.join(OUT, "test_pw.json"), "w"))
keys = {t: base64.b64encode(secrets.token_bytes(32)).decode() for t in tabs}
json.dump(keys, open(os.path.join(OUT, "tab_keys.json"), "w"))
print("fixtures written to", OUT)
