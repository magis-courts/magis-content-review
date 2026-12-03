# Magis Content Review

Private content review portal for Magis LinkedIn posts. Static page with per-person login and shared comments.

Thaddeus, Courtney and Jason read the posts as LinkedIn mockups, comment in threads and approve. Geri edits in the Magis Content Calendar sheet and gets status, comments and a notification bell in the app.

## At A Glance

| Item | Value |
|---|---|
| Live address | `https://magis-courts.github.io/magis-content-review/` |
| Repo | `magis-courts/magis-content-review` |
| Sign in | A name and a password per person. Firebase Auth email and password, with internal addresses `name@portal.example.com`. |
| Database | Firebase project `magis-content-review`, Spark plan (free) |
| Privacy | Each tab's posts and images are encrypted with their own AES key. The Firestore rules release a key only to people on that tab. |
| Cost | $0. No card on any service. No Cloud Functions, no Firebase Storage. |

## Roles

| Person | Role | Tabs | Extras |
|---|---|---|---|
| Thaddeus | reviewer | magis, thaddeus | |
| Courtney | reviewer | magis, courtney | |
| Jason | reviewer | magis, thaddeus, courtney | |
| Geri | admin | magis, thaddeus, courtney | Notification bell |

## How The Data Flows

```
Content Calendar (3 tabs) --CSV--> csv_to_posts.py --> posts.json (private)
posts.json + local/assets + local/tab_keys.json --> build.py --> index.html + data/*.enc (public, encrypted)
browser: sign in --> users/{uid} --> tabKeys/{tab} --> decrypt data/{tab}.enc --> posts
comments: tabs/{tab}/batches/{month}/threads|comments|postStatus   (rules check the tab)
bell:     reads/{uid}/items/{commentId}                            (Geri only)
```

## What Is In This Repo

| Path | What it is |
|---|---|
| `index.html` and `data/` | The built page and its encrypted data. These are the only files GitHub Pages needs. |
| `build/` | Converter, build script, app source (`build/src`), tests |
| `apps_script/Code.gs` | The script inside the sheet: Post IDs and the comment sync |
| `firebase/firestore.rules` | The rules to paste into Firebase |
| `firebase/firebase-config.example.json` | Shape of the Firebase web config |
| `firebase.json` | Emulator settings for the tests |

These stay on Geri's computer and never go in git (see `.gitignore`):

| Local file | Why |
|---|---|
| `posts.json` | Unpublished post copy. Keep a private copy in Drive. |
| `local/` | CSV exports, `assets/` images, `tab_keys.json` |
| `firebase-config.json` | The Firebase web config |

## Rebuild The App

Needs Node 20 or newer and Python 3.10 or newer.

```bash
cd build && npm install && cd ..
python3 build/build.py keys        # once, makes local/tab_keys.json
python3 build/build.py build       # writes index.html and data/ in the repo root
```

## Run The Tests

Needs Java 21 or newer for the Firebase emulators. The tests use made up posts and fake passwords.

```bash
npm install -g firebase-tools playwright
npx firebase emulators:start --only firestore,auth --project demo-magis-review
python3 -m http.server 8123 --bind 127.0.0.1 --directory build/dist/site
bash build/test/run_all.sh
```

Run the first two commands in their own terminals. The last command runs the converter tests, the rules tests, the sheet script tests and the browser tests (sign in, privacy between tabs, comments, approvals, the bell, downloads, accessibility scans on every screen, the phone layout and the quick tour).

## Risks To Know

- The Firebase web config sits in `index.html`. That is normal and safe: the rules and the website key restriction protect the data.
- Removing a person stops sign in at once. Posts they already read stay read. Rotate the tab keys for later months (see the SOP).
- Thaddeus and Courtney both read the Magis tab and its comments.
- Anyone who holds `local/tab_keys.json` can decrypt every tab. Keep it in the shared password manager only.
