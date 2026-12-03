// Tests for apps_script/Code.gs. Google's services are replaced by small stand ins.
// The sync part talks to the real Firebase emulator (Firestore on 8080, Auth on 9099).
const { execFileSync } = require("child_process");
const path = require("path");
let ok = 0, bad = 0;
const t = (n, c, x = "") => { (c ? ok++ : bad++); console.log(c ? "ok   " : "FAIL ", n, x); };

// ---- stand ins for Google's services ----
const props = {};
global.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) };
global.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
global.Utilities = {
  formatDate(d, tz, fmt) {
    if (fmt === "yyyy-MM-dd") return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).formatToParts(d).map((p) => [p.type, p.value]));
    return `${parts.month} ${parts.day}, ${parts.year}, ${parts.hour}:${parts.minute} ${parts.dayPeriod} ${parts.timeZoneName}`;
  },
};
global.UrlFetchApp = {
  fetch(url, o = {}) {
    const args = ["-s", "--noproxy", "*", "-w", "\n%{http_code}", "-X", (o.method || "get").toUpperCase()];
    for (const [k, v] of Object.entries(o.headers || {})) args.push("-H", `${k}: ${v}`);
    if (o.payload !== undefined) {
      if (typeof o.payload === "string") args.push("-H", `Content-Type: ${o.contentType || "application/json"}`, "--data", o.payload);
      else args.push("--data", Object.entries(o.payload).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&"));
    }
    args.push(url);
    const out = execFileSync("curl", args, { encoding: "utf8" });
    const i = out.lastIndexOf("\n");
    return { getResponseCode: () => Number(out.slice(i + 1)), getContentText: () => out.slice(0, i) };
  },
};

// A tiny in memory sheet with the calls the script uses.
function makeSheet(name, rows) {
  const grid = rows.map((r) => r.slice());
  const sheet = {
    getName: () => name,
    getLastRow: () => grid.length,
    getLastColumn: () => grid[0].length,
    getMaxRows: () => 1000,
    getDataRange: () => ({ getValues: () => grid.map((r) => r.slice()) }),
    getRange(row, col, nr = 1, nc = 1) {
      return {
        setValue: (v) => { grid[row - 1][col - 1] = v; },
        setValues: (vs) => vs.forEach((r, i) => r.forEach((v, j) => { grid[row - 1 + i][col - 1 + j] = v; })),
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => grid[row - 1 + i][col - 1 + j])),
      };
    },
    _grid: grid,
  };
  return sheet;
}
const sheets = {};
global.SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] || null, toast() {} }) };

const code = require(path.join(__dirname, "..", "..", "apps_script", "Code.gs"));
const HEAD = ["Post ID", "Post Title", "Publish Date", "Format", "Post Text", "LinkedIn First Comment", "Creative Assets", "Alt Text (Image Description)", "Comments", "Status", "Target Audience", "Revision Notes", "LinkedIn Post URL"];
const row = (id, title, date, status = "Draft", comments = "") => [id, title, date, "Text only", title ? "Some text" : "", "", "", "", comments, status, "", "", ""];

// ---- Post IDs ----
let plan = code.planIds([["TH-0001", "A", "2027-01-04"], ["TH-0002", "B", "2027-01-05"], ["", "C", "2027-01-06"]], { id: 0, title: 1, date: 2 }, "TH", 0);
t("the next ID follows the highest ID", plan.assignments.length === 1 && plan.assignments[0].id === "TH-0003");
plan = code.planIds([["", "", ""], ["", "New", ""]], { id: 0, title: 1, date: 2 }, "MG", 0);
t("an empty row gets no ID, a row with a title does", plan.assignments.length === 1 && plan.assignments[0].index === 1 && plan.assignments[0].id === "MG-0001");
plan = code.planIds([["CO-0001", "A", ""], ["", "B", ""]], { id: 0, title: 1, date: 2 }, "CO", 5);
t("an issued number is never reused", plan.assignments[0].id === "CO-0006");
plan = code.planIds([["", "A", ""], ["", "B", ""], ["", "C", ""]], { id: 0, title: 1, date: 2 }, "TH", 0);
t("several new rows get consecutive IDs", plan.assignments.map((a) => a.id).join() === "TH-0001,TH-0002,TH-0003");
plan = code.planIds([["MG-0007", "A", ""], ["", "B", ""]], { id: 0, title: 1, date: 2 }, "TH", 0);
t("another tab's IDs do not count", plan.assignments[0].id === "TH-0001");

sheets["Thaddeus"] = makeSheet("Thaddeus", [HEAD, row("TH-0001", "First", "2027-01-04"), row("TH-0002", "Second", "2027-01-05"), row("", "Third", "2027-01-06")]);
let n = code.fillIdsInSheet_(sheets["Thaddeus"], "TH");
t("the sheet gets the missing ID written", n === 1 && sheets["Thaddeus"]._grid[3][0] === "TH-0003");
t("running it again changes nothing", code.fillIdsInSheet_(sheets["Thaddeus"], "TH") === 0);
sheets["Thaddeus"]._grid.pop(); // the last post is deleted from the sheet
sheets["Thaddeus"]._grid.push(row("", "Replacement", "2027-01-07"));
code.fillIdsInSheet_(sheets["Thaddeus"], "TH");
t("a deleted post's ID is not given to a new post", sheets["Thaddeus"]._grid[3][0] === "TH-0004", sheets["Thaddeus"]._grid[3][0]);
sheets["Magis"] = makeSheet("Magis", [HEAD, row("", "Magis one", "2027-01-08")]);
code.fillIdsInSheet_(sheets["Magis"], "MG");
t("each tab counts on its own", sheets["Magis"]._grid[1][0] === "MG-0001", sheets["Magis"]._grid[1][0]);

// ---- formatting ----
const d = (s) => new Date(s);
const threads = [
  { id: "t2", status: "open", quote: "", createdAt: d("2026-12-04T15:00:00Z") },
  { id: "t1", status: "resolved", quote: "two\ndifferent   records", createdAt: d("2026-12-03T21:15:00Z"), resolvedBy: "Geri", resolvedAt: d("2026-12-04T15:10:00Z") },
  { id: "t3", status: "open", quote: "", createdAt: d("2026-12-05T15:00:00Z") },
];
const comments = [
  { threadId: "t1", createdAt: d("2026-12-03T21:15:00Z"), author: "Jason", body: "Please soften this line." },
  { threadId: "t1", createdAt: d("2026-12-03T22:00:00Z"), author: "Geri", body: "Done.", editedAt: d("2026-12-03T22:05:00Z") },
  { threadId: "t2", createdAt: d("2026-12-04T15:00:00Z"), author: "Courtney", body: "What about the cover?" },
  { threadId: "t2", createdAt: d("2026-12-04T16:00:00Z"), author: "Courtney", body: "Removed one", deleted: true },
  { threadId: "t3", createdAt: d("2026-12-05T15:00:00Z"), author: "Jason", body: "gone", deleted: true },
];
const text = code.formatThreads(threads, comments);
const expected = [
  '[Resolved] On "two different records":',
  "Dec 3, 2026, 3:15 PM CST, Jason: Please soften this line.",
  "Dec 3, 2026, 4:00 PM CST, Geri: Done. (edited)",
  "Resolved by Geri, Dec 4, 2026, 9:10 AM CST",
  "",
  "[Open]",
  "Dec 4, 2026, 9:00 AM CST, Courtney: What about the cover?",
].join("\n");
t("a thread reads as dated lines in Central Time, oldest thread first", text === expected, text === expected ? "" : "\n" + text);
t("deleted comments and empty threads are left out", !text.includes("Removed one") && !text.includes("gone"));
t("no comments gives an empty cell", code.formatThreads([], []) === "");
t("a very long thread is shortened", code.formatThreads([{ id: "x", status: "open", quote: "", createdAt: d("2026-12-03T21:15:00Z") }], [{ threadId: "x", createdAt: d("2026-12-03T21:15:00Z"), author: "A", body: "z".repeat(50000) }]).includes("Shortened"));

// ---- status ----
t("Scheduled is never overwritten", code.nextStatus("Scheduled", "Approved") === "Scheduled");
t("Published is never overwritten", code.nextStatus("Published", "For Revision") === "Published");
t("the app status wins over Draft", code.nextStatus("Draft", "For Revision") === "For Revision");
t("the app status wins over an older Approved", code.nextStatus("Approved", "For Revision") === "For Revision");
t("a blank status becomes Draft", code.nextStatus("", undefined) === "Draft");
t("no app record keeps the current status", code.nextStatus("Approved", undefined) === "Approved");
t("the sign in name maps to the internal address", code.emailFor_(" Geri ") === "geri@portal.example.com");

// ---- the whole sync against the emulator (rules on) ----
const FS = "http://127.0.0.1:8080/v1/projects/demo-magis-review/databases/(default)/documents";
const ts = (s) => ({ timestampValue: s });
const str = (s) => ({ stringValue: s });
const arr = (a) => ({ arrayValue: { values: a.map(str) } });
function curl(args) {
  return execFileSync("curl", ["-s", "--noproxy", "*", ...args], { encoding: "utf8" });
}
function put(pathName, fields) {
  const out = curl(["-X", "PATCH", "-H", "Authorization: Bearer owner", "-H", "Content-Type: application/json", "--data", JSON.stringify({ fields }), `${FS}/${pathName}`]);
  if (out.includes('"error"')) throw new Error(out.slice(0, 200));
}
const AUTH = "http://127.0.0.1:9099";
function signUp(email, password) {
  const out = curl(["-X", "POST", "-H", "Content-Type: application/json", "--data", JSON.stringify({ email, password, returnSecureToken: true }), `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`]);
  const j = JSON.parse(out);
  if (!j.localId) throw new Error(out.slice(0, 200));
  return j.localId;
}
const run = Date.now();
const SYNCPW = require("crypto").randomBytes(12).toString("hex");
const geriUid = signUp(`geri${run}@portal.example.com`, SYNCPW);
// The sync account is named geri in the real app. Here it gets a unique address so repeat runs do not collide.
put(`users/${geriUid}`, { name: str("Geri"), role: str("admin"), tabs: arr(["magis", "thaddeus", "courtney"]) });
const month = "2031-05";
const base = (tab) => `tabs/${tab}/batches/${month}`;
put(`${base("thaddeus")}/threads/ta`, { post_id: str("TH-0001"), quote: str("opening line"), author: str("Jason"), uid: str("u1"), createdAt: ts("2031-05-02T15:00:00Z"), status: str("open") });
put(`${base("thaddeus")}/comments/ca1`, { threadId: str("ta"), post_id: str("TH-0001"), body: str("Soften the opening."), author: str("Jason"), uid: str("u1"), createdAt: ts("2031-05-02T15:00:00Z"), isReply: { booleanValue: false }, deleted: { booleanValue: false } });
put(`${base("thaddeus")}/comments/ca2`, { threadId: str("ta"), post_id: str("TH-0001"), body: str("Changed."), author: str("Thaddeus"), uid: str("u2"), createdAt: ts("2031-05-02T16:30:00Z"), isReply: { booleanValue: true }, deleted: { booleanValue: false } });
put(`${base("thaddeus")}/postStatus/TH-0001`, { status: str("For Revision"), by: str("Auto"), at: ts("2031-05-02T15:00:01Z"), uid: str("u1") });
put(`${base("thaddeus")}/postStatus/TH-0002`, { status: str("Approved"), by: str("Jason"), at: ts("2031-05-03T15:00:00Z"), uid: str("u1") });
put(`${base("courtney")}/postStatus/CO-0001`, { status: str("Approved"), by: str("Jason"), at: ts("2031-05-03T15:00:00Z"), uid: str("u1") });
put(`${base("courtney")}/threads/tc`, { post_id: str("CO-0001"), quote: str(""), author: str("Courtney"), uid: str("u3"), createdAt: ts("2031-05-03T10:00:00Z"), status: str("open") });
put(`${base("courtney")}/comments/cc1`, { threadId: str("tc"), post_id: str("CO-0001"), body: str("Add the photo credit."), author: str("Courtney"), uid: str("u3"), createdAt: ts("2031-05-03T10:00:00Z"), isReply: { booleanValue: false }, deleted: { booleanValue: false } });
put(`${base("magis")}/postStatus/MG-0001`, { status: str("Approved"), by: str("Thaddeus"), at: ts("2031-05-03T15:00:00Z"), uid: str("u1") });

props.FIREBASE_API_KEY = "demo-key";
props.FIREBASE_PROJECT_ID = "demo-magis-review";
props.EMULATOR_AUTH = "http://127.0.0.1:9099";
props.EMULATOR_FIRESTORE = "http://127.0.0.1:8080";
let failedWithoutSignIn = false;
sheets["Thaddeus"] = makeSheet("Thaddeus", [HEAD, row("TH-0001", "One", "2031-05-04"), row("TH-0002", "Two", "2031-05-05", "Published"), row("TH-0003", "Three", "2031-05-06")]);
sheets["Courtney"] = makeSheet("Courtney", [HEAD, row("CO-0001", "Courtney one", "2031-05-04", "Draft", "old text"), row("CO-0002", "Courtney two", "2031-05-07")]);
sheets["Magis"] = makeSheet("Magis", [HEAD, row("MG-0001", "Magis one", "2031-05-08")]);
try { code.syncCommentsFromApp(); } catch (e) { failedWithoutSignIn = /Set Up Sync Sign In/.test(e.message); }
t("the sync asks for the sign in setup first", failedWithoutSignIn);
// sign in as the unique test address through the same function the menu uses
const realSignIn = code.signInForSync_;
const cfg = code.getConfig_();
const si = JSON.parse(curl(["-X", "POST", "-H", "Content-Type: application/json", "--data", JSON.stringify({ email: `geri${run}@portal.example.com`, password: SYNCPW, returnSecureToken: true }), cfg.signIn]));
props.REFRESH_TOKEN = si.refreshToken;
let wrongPw = false;
try { realSignIn("Nobody", "wrong"); } catch (e) { wrongPw = true; }
t("a wrong name or password does not sign the sync in", wrongPw);

const r1 = code.syncCommentsFromApp();
const th = sheets["Thaddeus"]._grid;
const cou = sheets["Courtney"]._grid;
const mg = sheets["Magis"]._grid;
t("the sync reports what it copied", r1.posts === 6 && r1.threads === 2, JSON.stringify(r1));
t("comments land in the Comments cell with dates", th[1][8].startsWith('[Open] On "opening line":') && th[1][8].includes("Jason: Soften the opening.") && th[1][8].includes("Thaddeus: Changed."), th[1][8].replace(/\n/g, " / "));
t("times are Central Time", /May 2, 2031, 10:00 AM CDT/.test(th[1][8]));
t("the app status reaches the sheet", th[1][9] === "For Revision");
t("a Published post keeps its status even if the app says Approved", th[2][9] === "Published");
t("a post with no app data stays Draft with no comments", th[3][9] === "Draft" && th[3][8] === "");
t("each tab reads its own data", cou[1][9] === "Approved" && cou[1][8].includes("Courtney: Add the photo credit.") && mg[1][9] === "Approved" && mg[1][8] === "");
t("old text in the Comments cell is replaced by the app's data", cou[1][8] !== "old text");
t("columns outside Comments and Status are untouched", th[1][0] === "TH-0001" && th[1][1] === "One" && th[1][4] === "Some text");
t("one tab's comments never land on another tab's rows", !th[1][8].includes("photo credit") && !mg[1][8].includes("photo credit"));
const r2 = code.syncCommentsFromApp();
t("a second sync works and gives the same result", r2.posts === r1.posts && th[1][8].includes("Thaddeus: Changed."));

console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
