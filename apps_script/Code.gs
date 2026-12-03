/**
 * Content Review helpers for the Magis Content Calendar sheet.
 *
 * 1. Post IDs: fills the Post ID when you add a post (MG-0001 on the Magis tab, TH-0001 on the Thaddeus tab,
 *    CO-0001 on the Courtney tab). An ID is never reused, even after its row is deleted.
 * 2. Sync Comments From App: copies the review comments and the status from the app into the Comments and Status
 *    columns of each tab. The app is the source of truth for Draft, For Revision and Approved. Scheduled and
 *    Published are set by hand in the sheet and are never overwritten.
 *
 * The sync signs in as Geri. Set Up Sync Sign In asks for the password once, keeps only the refresh token and
 * forgets the password.
 *
 * Setup is in SOP-Set-Up-The-Sheet-Script.md. Script properties needed for the sync:
 *   FIREBASE_API_KEY     a key restricted to Identity Toolkit API and Cloud Firestore API (not the website key)
 *   FIREBASE_PROJECT_ID  the Firebase project id
 */

var TABS = { "Magis": { prefix: "MG", id: "magis" }, "Thaddeus": { prefix: "TH", id: "thaddeus" }, "Courtney": { prefix: "CO", id: "courtney" } };
var EMAIL_DOMAIN = "portal.example.com";
var COLS = { id: "Post ID", title: "Post Title", date: "Publish Date", text: "Post Text", comments: "Comments", status: "Status" };
var APP_STATUSES = ["Draft", "For Revision", "Approved"];
var KEEP_STATUSES = ["Scheduled", "Published"];
var TZ = "America/Chicago";
var CELL_LIMIT = 45000;

// ---------- menu and setup ----------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Content Review")
    .addItem("Sync Comments From App", "syncCommentsFromApp")
    .addItem("Fill Missing Post IDs", "fillMissingIds")
    .addSeparator()
    .addItem("Set Up (Run Once)", "setup")
    .addItem("Set Up Sync Sign In", "setUpSyncSignIn")
    .addItem("Turn On Automatic Sync (Every 30 Minutes)", "turnOnAutoSync")
    .addItem("Turn Off Automatic Sync", "turnOffAutoSync")
    .addToUi();
}

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var has = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === "assignIdsOnEdit";
  });
  if (!has) ScriptApp.newTrigger("assignIdsOnEdit").forSpreadsheet(ss).onEdit().create();
  Object.keys(TABS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) return;
    var col = headerMap_(sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0])[COLS.id];
    if (col !== undefined) sheet.getRange(1, col + 1, sheet.getMaxRows(), 1).protect().setWarningOnly(true).setDescription("Post IDs are permanent. Do not edit.");
  });
  fillMissingIds();
  ss.toast("Set up is done. New posts get a Post ID automatically.", "Content Review", 8);
}

function turnOnAutoSync() {
  turnOffAutoSync();
  ScriptApp.newTrigger("syncCommentsFromApp").timeBased().everyMinutes(30).create();
  SpreadsheetApp.getActiveSpreadsheet().toast("Comments now sync every 30 minutes.", "Content Review", 6);
}

function turnOffAutoSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "syncCommentsFromApp" && t.getEventType() === ScriptApp.EventType.CLOCK) ScriptApp.deleteTrigger(t);
  });
}

// ---------- shared helpers ----------

function headerMap_(headerRow) {
  var map = {};
  headerRow.forEach(function (h, i) {
    map[String(h).trim()] = i;
  });
  return map;
}

function isoDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, "yyyy-MM-dd");
  return String(v || "").trim();
}

// ---------- Post IDs ----------

function pad4_(n) {
  return ("0000" + n).slice(-4);
}

/**
 * Pure planning step, easy to test. rows: array of row arrays (no header). Returns the IDs to write and the new last number.
 * A row needs an ID when its Post ID is empty and it has a title, text or date.
 */
function planIds(rows, cols, prefix, lastIssued) {
  var max = lastIssued || 0;
  var re = new RegExp("^" + prefix + "-(\\d+)$");
  rows.forEach(function (r) {
    var m = re.exec(String(r[cols.id] || "").trim());
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  var out = [];
  rows.forEach(function (r, i) {
    var empty = !String(r[cols.id] || "").trim();
    var active = [cols.title, cols.text, cols.date].some(function (c) {
      return c !== undefined && String(r[c] || "").trim() !== "";
    });
    if (empty && active) {
      max += 1;
      out.push({ index: i, id: prefix + "-" + pad4_(max) });
    }
  });
  return { assignments: out, last: max };
}

function fillIdsInSheet_(sheet, prefix) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return 0;
    var cols = headerMap_(values[0]);
    var idCol = cols[COLS.id];
    if (idCol === undefined) return 0;
    var props = PropertiesService.getScriptProperties();
    var plan = planIds(
      values.slice(1),
      { id: idCol, title: cols[COLS.title], text: cols[COLS.text], date: cols[COLS.date] },
      prefix,
      parseInt(props.getProperty("LAST_" + prefix) || "0", 10)
    );
    plan.assignments.forEach(function (a) {
      sheet.getRange(a.index + 2, idCol + 1).setValue(a.id);
    });
    if (plan.assignments.length) props.setProperty("LAST_" + prefix, String(plan.last));
    return plan.assignments.length;
  } finally {
    lock.releaseLock();
  }
}

function assignIdsOnEdit(e) {
  var sheet = e.range.getSheet();
  var tab = TABS[sheet.getName()];
  if (tab) fillIdsInSheet_(sheet, tab.prefix);
}

function fillMissingIds() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var n = 0;
  Object.keys(TABS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (sheet) n += fillIdsInSheet_(sheet, TABS[name].prefix);
  });
  ss.toast(n + " Post ID" + (n === 1 ? "" : "s") + " filled.", "Content Review", 5);
}

// ---------- reading the app's data ----------

function getConfig_() {
  var p = PropertiesService.getScriptProperties();
  var key = p.getProperty("FIREBASE_API_KEY");
  var project = p.getProperty("FIREBASE_PROJECT_ID");
  if (!key || !project) throw new Error("Add the script properties FIREBASE_API_KEY and FIREBASE_PROJECT_ID first.");
  // EMULATOR_AUTH and EMULATOR_FIRESTORE are for tests only.
  var emu = p.getProperty("EMULATOR_AUTH");
  var emuFs = p.getProperty("EMULATOR_FIRESTORE");
  var host = emu ? emu + "/" : "https://";
  return {
    key: key,
    project: project,
    signIn: host + "identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(key),
    refresh: host + "securetoken.googleapis.com/v1/token?key=" + encodeURIComponent(key),
    docs: (emuFs ? emuFs : "https://firestore.googleapis.com") + "/v1/projects/" + encodeURIComponent(project) + "/databases/(default)/documents",
  };
}

function fetchJson_(url, options) {
  var res = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, options));
  var code = res.getResponseCode();
  var body = res.getContentText();
  if (code < 200 || code >= 300) throw new Error("Request failed (" + code + "): " + body.slice(0, 200));
  return body ? JSON.parse(body) : {};
}

function emailFor_(name) {
  return String(name || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "") + "@" + EMAIL_DOMAIN;
}

/**
 * Signs in once with a name and password and keeps only the refresh token. The password is never stored.
 * The account must be Geri's, or any account that has all three tabs.
 */
function signInForSync_(name, password) {
  var cfg = getConfig_();
  var s = fetchJson_(cfg.signIn, { method: "post", contentType: "application/json", payload: JSON.stringify({ email: emailFor_(name), password: password, returnSecureToken: true }) });
  if (!s.refreshToken) throw new Error("The sign in gave no refresh token.");
  PropertiesService.getScriptProperties().setProperty("REFRESH_TOKEN", s.refreshToken);
  return true;
}

function setUpSyncSignIn() {
  var ui = SpreadsheetApp.getUi();
  var who = ui.prompt("Set Up Sync Sign In", "Type the name of the login the sync uses (Geri).", ui.ButtonSet.OK_CANCEL);
  if (who.getSelectedButton() !== ui.Button.OK) return;
  var pw = ui.prompt("Set Up Sync Sign In", "Type that login's password. The script keeps a sign in token and forgets the password.", ui.ButtonSet.OK_CANCEL);
  if (pw.getSelectedButton() !== ui.Button.OK) return;
  try {
    signInForSync_(who.getResponseText(), pw.getResponseText());
    SpreadsheetApp.getActiveSpreadsheet().toast("The sync is signed in.", "Content Review", 6);
  } catch (e) {
    ui.alert("The sign in did not work. Check the name and the password, then try again.");
  }
}

// The sync uses the saved refresh token. When it stops working (the password changed), run Set Up Sync Sign In again.
function getToken_(cfg) {
  var refresh = PropertiesService.getScriptProperties().getProperty("REFRESH_TOKEN");
  if (!refresh) throw new Error("Run Content Review, Set Up Sync Sign In first.");
  var r = fetchJson_(cfg.refresh, { method: "post", payload: { grant_type: "refresh_token", refresh_token: refresh } });
  if (!r.id_token) throw new Error("The sync sign in expired. Run Content Review, Set Up Sync Sign In again.");
  return r.id_token;
}

function fromValue_(v) {
  if (v === undefined || v === null) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return new Date(v.timestampValue);
  if ("nullValue" in v) return null;
  return undefined;
}

function listDocs_(cfg, token, path) {
  var docs = [];
  var pageToken = "";
  do {
    var url = cfg.docs + "/" + path + "?pageSize=300" + (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : "");
    var r = fetchJson_(url, { method: "get", headers: { Authorization: "Bearer " + token } });
    (r.documents || []).forEach(function (d) {
      var f = {};
      Object.keys(d.fields || {}).forEach(function (k) {
        f[k] = fromValue_(d.fields[k]);
      });
      f.id = d.name.split("/").pop();
      docs.push(f);
    });
    pageToken = r.nextPageToken || "";
  } while (pageToken);
  return docs;
}

function fetchBatch_(cfg, token, tab, batch) {
  var base = "tabs/" + tab + "/batches/" + batch;
  return {
    threads: listDocs_(cfg, token, base + "/threads"),
    comments: listDocs_(cfg, token, base + "/comments"),
    statuses: listDocs_(cfg, token, base + "/postStatus"),
  };
}

// ---------- turning the data into sheet text ----------

function stamp_(d) {
  return Utilities.formatDate(d instanceof Date ? d : new Date(d), TZ, "MMM d, yyyy, h:mm a z");
}

/** One block per thread, oldest first. Returns the text for one post, or an empty string. */
function formatThreads(threads, comments) {
  var byThread = {};
  comments.forEach(function (c) {
    if (c.deleted) return;
    (byThread[c.threadId] = byThread[c.threadId] || []).push(c);
  });
  var blocks = [];
  threads
    .filter(function (t) {
      return byThread[t.id] && byThread[t.id].length;
    })
    .sort(function (a, b) {
      return a.createdAt - b.createdAt;
    })
    .forEach(function (t) {
      var list = byThread[t.id].sort(function (a, b) {
        return a.createdAt - b.createdAt;
      });
      var lines = [];
      var head = t.status === "resolved" ? "Resolved" : "Open";
      lines.push("[" + head + "]" + (t.quote ? ' On "' + t.quote.replace(/\s+/g, " ").trim() + '":' : ""));
      list.forEach(function (c) {
        lines.push(stamp_(c.createdAt) + ", " + c.author + ": " + c.body + (c.editedAt ? " (edited)" : ""));
      });
      if (t.status === "resolved") lines.push("Resolved by " + (t.resolvedBy || "a reviewer") + (t.resolvedAt ? ", " + stamp_(t.resolvedAt) : ""));
      blocks.push(lines.join("\n"));
    });
  var text = blocks.join("\n\n");
  if (text.length > CELL_LIMIT) text = text.slice(0, CELL_LIMIT) + "\n[Shortened. Use Export Comments in the app for the full thread.]";
  return text;
}

/** Decide the Status cell. App statuses win. Scheduled and Published are never overwritten. */
function nextStatus(current, appStatus) {
  var cur = String(current || "").trim();
  if (KEEP_STATUSES.indexOf(cur) >= 0) return cur;
  if (appStatus && APP_STATUSES.indexOf(appStatus) >= 0) return appStatus;
  return cur || "Draft";
}

/** Pure step for one tab, easy to test. Returns new Comments and Status columns. */
function planSync(values, dataByMonth) {
  var cols = headerMap_(values[0]);
  ["id", "date", "comments", "status"].forEach(function (k) {
    if (cols[COLS[k]] === undefined) throw new Error("The column " + COLS[k] + " is missing.");
  });
  var newComments = [];
  var newStatus = [];
  var stats = { posts: 0, threads: 0 };
  values.slice(1).forEach(function (r) {
    var pid = String(r[cols[COLS.id]] || "").trim();
    var month = isoDate_(r[cols[COLS.date]]).slice(0, 7);
    var data = dataByMonth[month];
    var curComments = r[cols[COLS.comments]];
    var curStatus = r[cols[COLS.status]];
    if (!pid || !data) {
      newComments.push([curComments]);
      newStatus.push([curStatus]);
      return;
    }
    var threads = data.threads.filter(function (t) {
      return t.post_id === pid;
    });
    var ids = {};
    threads.forEach(function (t) {
      ids[t.id] = true;
    });
    var comments = data.comments.filter(function (c) {
      return ids[c.threadId];
    });
    var text = formatThreads(threads, comments);
    var rec = data.statuses.filter(function (s) {
      return s.id === pid;
    })[0];
    newComments.push([text]);
    newStatus.push([nextStatus(curStatus, rec && rec.status)]);
    stats.posts += 1;
    stats.threads += text ? text.split("\n\n").length : 0;
  });
  return { comments: newComments, status: newStatus, cols: cols, stats: stats };
}

// ---------- the sync ----------

function syncCommentsFromApp() {
  var cfg = getConfig_();
  var token = getToken_(cfg);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var total = { posts: 0, threads: 0 };
  Object.keys(TABS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    var values = sheet.getDataRange().getValues();
    var cols = headerMap_(values[0]);
    var months = {};
    values.slice(1).forEach(function (r) {
      var m = isoDate_(r[cols[COLS.date]]).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) months[m] = true;
    });
    var cache = {};
    Object.keys(months).forEach(function (m) {
      cache[m] = fetchBatch_(cfg, token, TABS[name].id, m);
    });
    var plan = planSync(values, cache);
    var n = plan.comments.length;
    sheet.getRange(2, plan.cols[COLS.comments] + 1, n, 1).setValues(plan.comments);
    sheet.getRange(2, plan.cols[COLS.status] + 1, n, 1).setValues(plan.status);
    total.posts += plan.stats.posts;
    total.threads += plan.stats.threads;
  });
  ss.toast("Synced " + total.posts + " posts and " + total.threads + " comment threads from the app.", "Content Review", 8);
  return total;
}

if (typeof module !== "undefined") {
  module.exports = { planIds: planIds, formatThreads: formatThreads, nextStatus: nextStatus, planSync: planSync, fillIdsInSheet_: fillIdsInSheet_, syncCommentsFromApp: syncCommentsFromApp, headerMap_: headerMap_, getToken_: getToken_, getConfig_: getConfig_, signInForSync_: signInForSync_, emailFor_: emailFor_ };
}
