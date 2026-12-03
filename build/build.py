#!/usr/bin/env python3
"""Build tool for the Magis Content Review portal. Run from the repo root.

  python3 build/build.py keys                 make the three tab keys once (local/tab_keys.json) and print them
  python3 build/build.py build                the page at the repo root: index.html and data/ (encrypted posts and images)
  python3 build/build.py dev [--emulator]     the same into build/dist/site, for local tests, never published

Inputs (all stay out of git, see .gitignore):
  posts.json            the posts, made by build/csv_to_posts.py
  local/assets/         the image files named in Creative Assets
  local/tab_keys.json   one AES key per tab (made by the keys command, kept in Drive)
  firebase-config.json  the Firebase web app config (optional until Firebase is set up)

Privacy design: every tab's posts and images are encrypted with that tab's key.
The key sits in a Firestore document that the rules release only to people on that tab.
index.html holds no post copy. data/ holds only ciphertext.
No password is read or written by this tool.
"""
import base64, hashlib, json, os, re, secrets, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = os.path.join(ROOT, "build")
DIST = os.path.join(B, "dist")
FONT_DIR = os.path.join(B, "node_modules", "@fontsource")
TAB_IDS = ["magis", "thaddeus", "courtney"]
TAB_LABELS = {"magis": "Magis", "thaddeus": "Thaddeus", "courtney": "Courtney"}
EMULATOR = {"host": "127.0.0.1", "firestorePort": 8080, "authPort": 9099}
EMULATOR_CONFIG = {"apiKey": "demo-key", "authDomain": "demo-magis-review.firebaseapp.com", "projectId": "demo-magis-review", "appId": "demo"}
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}


def read(path, mode="r"):
    with open(path, mode, **({} if "b" in mode else {"encoding": "utf-8"})) as fh:
        return fh.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def b64(path):
    return base64.b64encode(read(path, "rb")).decode()


def fonts_css():
    faces = []
    for w in (500, 700):
        faces.append(("Space Grotesk", w, "space-grotesk/files/space-grotesk-latin-%d-normal.woff2" % w))
    for w in (400, 500, 600, 700):
        faces.append(("Inter", w, "inter/files/inter-latin-%d-normal.woff2" % w))
    out = []
    for fam, w, rel in faces:
        out.append(
            '@font-face{font-family:"%s";font-style:normal;font-weight:%d;font-display:swap;'
            'src:url(data:font/woff2;base64,%s) format("woff2");}' % (fam, w, b64(os.path.join(FONT_DIR, rel)))
        )
    return "\n".join(out)


def logo_css():
    return ":root{--logo-img:url(data:image/png;base64,%s)}" % b64(os.path.join(B, "assets", "magis_logo.png"))


def favicon():
    return "data:image/png;base64," + b64(os.path.join(B, "assets", "magis_logo.png"))


def esbuild(entry, out):
    # On Windows npx is npx.cmd, so look it up by its full name.
    cmd = [shutil.which("npx") or "npx", "--no-install", "esbuild", entry, "--bundle", "--minify", "--format=iife", "--target=es2020", "--outfile=" + out, "--log-level=warning"]
    subprocess.run(cmd, cwd=B, check=True)


def js_json(obj):
    # safe inside an inline script tag
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def load_posts():
    path = os.environ.get("CR_POSTS") or os.path.join(ROOT, "posts.json")
    if not os.path.exists(path):
        sys.exit("posts.json is missing. Run build/csv_to_posts.py first.")
    return json.loads(read(path))


def keys_path():
    return os.environ.get("CR_KEYS") or os.path.join(ROOT, "local", "tab_keys.json")


def load_keys():
    path = keys_path()
    if not os.path.exists(path):
        sys.exit("local/tab_keys.json is missing. Run: python3 build/build.py keys")
    keys = json.loads(read(path))
    for t in TAB_IDS:
        if t not in keys or len(base64.b64decode(keys[t])) != 32:
            sys.exit("local/tab_keys.json needs a 32 byte key for the tab %s." % t)
    return keys


def load_firebase(emulator):
    if emulator:
        return EMULATOR_CONFIG
    path = os.path.join(ROOT, "firebase-config.json")
    if os.path.exists(path):
        return json.loads(read(path))
    print("NOTE: firebase-config.json not found. This build shows the sign in page with sign in switched off.", file=sys.stderr)
    return None


def encrypt_jobs(jobs):
    if not jobs:
        return
    subprocess.run([shutil.which("node") or "node", os.path.join(B, "crypt.mjs")], input=json.dumps(jobs), text=True, encoding="utf-8", check=True)


def package_assets(posts_by_tab, keys, assets_dir, out_dir):
    """Encrypt every image file named in a post, per tab. Replaces {file} with {asset, name, mime}.
    A repost carries a copy of the original's image inside the Magis data, so it is encrypted with the Magis key."""
    jobs = []
    done = set()

    def one(visuals, tab):
        for v in visuals or []:
            if "file" not in v:
                continue
            name = v["file"]
            src = os.path.join(assets_dir, name)
            if not os.path.exists(src):
                sys.exit("The image %s is missing from %s." % (name, assets_dir))
            digest = hashlib.sha256(read(src, "rb")).hexdigest()[:20]
            aid = digest
            v["asset"] = aid
            v["name"] = name
            v["mime"] = MIME.get(os.path.splitext(name)[1].lower(), "application/octet-stream")
            del v["file"]
            if (tab, aid) not in done:
                done.add((tab, aid))
                jobs.append({"key": keys[tab], "in": src, "out": os.path.join(out_dir, "data", "assets", tab, aid + ".enc")})

    for tab, batches in posts_by_tab.items():
        for plist in batches.values():
            for p in plist:
                one(p.get("visuals"), tab)
                if p.get("embed"):
                    one(p["embed"].get("visuals"), tab)
    encrypt_jobs(jobs)
    return len(jobs)


def build_site(out_dir, emulator=False):
    keys = load_keys()
    data = load_posts()
    assets_dir = os.environ.get("CR_ASSETS") or os.path.join(ROOT, "local", "assets")
    batches = [{"id": b["id"], "title": b["title"]} for b in data["batches"]]
    posts_by_tab = {t: {b["id"]: [] for b in data["batches"]} for t in TAB_IDS}
    for b in data["batches"]:
        for p in b["posts"]:
            if p["who"] not in posts_by_tab:
                sys.exit("Post %s has an unknown tab %s." % (p["post_id"], p["who"]))
            posts_by_tab[p["who"]][b["id"]].append(p)
    # a clean data folder, so a removed image never stays behind
    data_dir = os.path.join(out_dir, "data")
    if os.path.isdir(data_dir):
        for dp, dn, fn in os.walk(data_dir, topdown=False):
            for f in fn:
                os.remove(os.path.join(dp, f))
            for d in dn:
                os.rmdir(os.path.join(dp, d))
    n_assets = package_assets(posts_by_tab, keys, assets_dir, out_dir)
    jobs = [{"key": keys[t], "text": json.dumps(posts_by_tab[t], ensure_ascii=False), "out": os.path.join(out_dir, "data", t + ".enc")} for t in TAB_IDS]
    encrypt_jobs(jobs)
    build_id = hashlib.sha256(b"".join(read(os.path.join(out_dir, "data", t + ".enc"), "rb") for t in TAB_IDS)).hexdigest()[:10]

    js = os.path.join(DIST, "app.js")
    esbuild("src/app.js", js)
    css = "\n".join([fonts_css(), logo_css(), read(os.path.join(B, "src", "cards.css")), read(os.path.join(B, "src", "app.css"))])
    cfg = {"firebase": load_firebase(emulator), "emulator": EMULATOR if emulator else None, "batches": batches, "build": build_id, "tabs": [{"id": t, "label": TAB_LABELS[t]} for t in TAB_IDS]}
    html = (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="robots" content="noindex, nofollow">\n<title>Magis Content Review</title>\n'
        '<link rel="icon" href="%s">\n<style>\n%s\n</style>\n</head>\n<body>\n<div id="app"></div>\n'
        "<script>window.__CR__=%s;</script>\n<script>\n%s\n</script>\n</body>\n</html>\n" % (favicon(), css, js_json(cfg), read(js))
    )
    write(os.path.join(out_dir, "index.html"), html)
    print("Wrote %s/index.html (%d KB), 3 encrypted tabs and %d encrypted images. Build %s." % (out_dir, len(html) // 1024, n_assets, build_id))


def cmd_keys():
    path = keys_path()
    keys = json.loads(read(path)) if os.path.exists(path) else {}
    made = []
    for t in TAB_IDS:
        if t not in keys:
            keys[t] = base64.b64encode(secrets.token_bytes(32)).decode()
            made.append(t)
    write(path, json.dumps(keys, indent=1) + "\n")
    print("Keys file: %s (keep a private copy in Drive, never commit it)" % path)
    print("Made new keys for: %s" % (", ".join(made) if made else "none, all three already exist"))
    print("\nIn the Firebase console create these documents in the collection tabKeys, each with one string field named key:")
    for t in TAB_IDS:
        print("  tabKeys/%s   key = %s" % (t, keys[t]))


def cmd_build(emulator=False):
    out = ROOT
    if emulator:
        sys.exit("An emulator build never goes to the repo root. Use the dev command.")
    build_site(out)


def cmd_dev(emulator):
    out = os.environ.get("CR_DEV_OUT") or os.path.join(DIST, "site")
    build_site(out, emulator)


if __name__ == "__main__":
    a = sys.argv[1:]
    c = a[0] if a else ""
    if c == "keys":
        cmd_keys()
    elif c == "build":
        cmd_build("--emulator" in a)
    elif c == "dev":
        cmd_dev("--emulator" in a)
    else:
        sys.exit(__doc__)
