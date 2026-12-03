#!/usr/bin/env python3
"""Converter tests for csv_to_posts.py. Run from the repo root: python3 -I build/test/converter.py"""
import csv, json, os, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONV = os.path.join(ROOT, "build", "csv_to_posts.py")
HEAD = ["Post ID", "Post Title", "Publish Date", "Format", "Post Text", "LinkedIn First Comment", "Creative Assets", "Alt Text (Image Description)", "Comments", "Status", "Target Audience", "Revision Notes", "LinkedIn Post URL"]
ok = bad = 0


def t(name, cond, extra=""):
    global ok, bad
    if cond:
        ok += 1
    else:
        bad += 1
    print("ok   " if cond else "FAIL ", name, "" if cond else extra)


def row(pid="", title="T", date="2026-12-07", fmt="Text only", text="Body", first="", assets="", alt="", status=""):
    return [pid, title, date, fmt, text, first, assets, alt, "", status, "", "", ""]


def run(tabs, month="2026-12", assets=None, merge=None, out=None):
    d = tempfile.mkdtemp()
    paths = []
    for name in ("magis", "thaddeus", "courtney"):
        p = os.path.join(d, name + ".csv")
        with open(p, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(HEAD)
            w.writerows(tabs.get(name, []))
        paths.append(p)
    out = out or os.path.join(d, "posts.json")
    cmd = [sys.executable, "-I", CONV, "--calendar"] + paths + ["--month", month, "--batch-title", "Test", "--out", out, "--assets", assets or d]
    if merge:
        cmd += ["--merge", merge]
    r = subprocess.run(cmd, capture_output=True, text=True)
    data = json.load(open(out)) if r.returncode == 0 and os.path.exists(out) else None
    return r, data, d


def fails(tabs, needle, **kw):
    r, _, _ = run(tabs, **kw)
    return r.returncode != 0 and needle in (r.stdout + r.stderr), (r.stdout + r.stderr)[-200:]


# a good month
d = tempfile.mkdtemp()
open(os.path.join(d, "a.png"), "wb").write(b"x")
good = {
    "magis": [row("MG-0001", "M1", fmt="Text only"), row("MG-0002", "M2", "2026-12-08", "Reshare of TH-0001", "Worth a read")],
    "thaddeus": [row("TH-0001", "T1", fmt="Single image", text="First line\nSecond line", assets="a.png", alt="alt"), row("TH-0002", "T2", "2026-12-09", "Short video", assets="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view")],
    "courtney": [row("CO-0001", "C1", fmt="Photo", assets="a.png"), row("CO-0002", "C2", fmt="Poll", text="Question\nA\nB")],
}
r, data, _ = run(good, assets=d)
t("a good month converts", r.returncode == 0 and data and len(data["batches"][0]["posts"]) == 6, r.stderr)
posts = {p["post_id"]: p for p in data["batches"][0]["posts"]} if data else {}
t("each post lands on its own tab", posts["MG-0001"]["who"] == "magis" and posts["TH-0001"]["who"] == "thaddeus" and posts["CO-0001"]["who"] == "courtney")
t("a repost carries the founder's first line", posts["MG-0002"]["embed"]["first"] == "First line" and posts["MG-0002"]["embed"]["who"] == "thaddeus")
t("a repost carries the founder's image", posts["MG-0002"]["embed"]["visuals"][0]["file"] == "a.png")
t("the repost does not carry the rest of the founder post", "Second line" not in json.dumps(posts["MG-0002"]["embed"]))
t("a poll is a text post", posts["CO-0002"]["kind"] == "text")
t("a short video is a video post with a Drive link", posts["TH-0002"]["kind"] == "video" and posts["TH-0002"]["visuals"][0]["drive"] == "1AbCdEfGhIjKlMnOp")
t("a photo is an image post with a file", posts["CO-0001"]["kind"] == "image" and posts["CO-0001"]["visuals"][0]["file"] == "a.png")
t("status defaults to Draft", posts["MG-0001"]["status"] == "Draft")

# merge keeps other months
out = os.path.join(d, "merged.json")
run(good, assets=d, out=out)
jan = {"magis": [row("MG-0003", "Jan", "2027-01-05")]}
r2, data2, _ = run(jan, month="2027-01", merge=out, out=out)
t("merging another month keeps the first month", r2.returncode == 0 and [b["id"] for b in data2["batches"]] == ["2026-12", "2027-01"], r2.stderr)

# errors
t("a Post ID with the wrong prefix is refused", *fails({"magis": [row("TH-0001")]}, "must start with MG-"))
t("an empty Post ID is refused", *fails({"magis": [row("")]}, "Post ID is empty"))
t("a badly formed Post ID is refused", *fails({"magis": [row("MG-1")]}, "must look like MG-0001"))
t("a repeated Post ID is refused", *fails({"magis": [row("MG-0001"), row("MG-0001")]}, "already used"))
t("a bad date is refused", *fails({"magis": [row("MG-0001", date="12/07/2026")]}, "YYYY-MM-DD"))
t("a bad status is refused", *fails({"magis": [row("MG-0001", status="Done")]}, "Status"))
t("an unknown format is refused", *fails({"magis": [row("MG-0001", fmt="Webinar")]}, "is not one of"))
t("empty post text is refused", *fails({"magis": [row("MG-0001", text="")]}, "Post Text is empty"))
t("a repost of a post that is not there is refused", *fails({"magis": [row("MG-0001", fmt="Reshare of TH-0009")]}, "not a Thaddeus or Courtney post"))
t("a repost of a Magis post is refused", *fails({"magis": [row("MG-0001"), row("MG-0002", fmt="Reshare of MG-0001")]}, "not a Thaddeus or Courtney post"))
t("a repost on the Thaddeus tab is refused", *fails({"thaddeus": [row("TH-0001", fmt="Reshare of CO-0001")]}, "only the Magis tab holds reposts"))
t("a repost written wrongly is refused", *fails({"magis": [row("MG-0001", fmt="Reshare the Dec 7 post")]}, "Reshare of TH-0001"))
t("assets on a text post are refused", *fails({"magis": [row("MG-0001", assets="a.png")]}, "takes no Creative Assets", assets=d))
t("an image file that is missing is refused", *fails({"thaddeus": [row("TH-0001", fmt="Single image", assets="nope.png")]}, "is not in the assets folder", assets=d))
t("a video entry that is not a video is refused", *fails({"thaddeus": [row("TH-0001", fmt="Short video", assets="a.png")]}, "is an image", assets=d))
t("a carousel with the wrong slide count is refused", *fails({"thaddeus": [row("TH-0001", fmt="Carousel (3 slides)", assets="a.png\na.png")]}, "lists 2", assets=d))
t("a month with no posts is refused", *fails({"magis": [row("MG-0001", date="2027-02-01")]}, "No posts have a Publish Date"))

print("\n%d passed, %d failed" % (ok, bad))
sys.exit(1 if bad else 0)
