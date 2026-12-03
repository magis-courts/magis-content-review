// Firestore rules tests for the Magis portal. Run with the emulator up: node build/test/rules.test.mjs
// Four people: Thaddeus (Magis, Thaddeus), Courtney (Magis, Courtney), Jason (all three, reviewer), Geri (all three, admin).
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, collection, getDocs } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(join(here, "..", "..", "firebase", "firestore.rules"), "utf8");
const env = await initializeTestEnvironment({ projectId: "demo-magis-review", firestore: { rules, host: "127.0.0.1", port: 8080 } });
await env.clearFirestore();

let pass = 0;
let fail = 0;
async function check(name, p, expectOk) {
  try {
    await (expectOk ? assertSucceeds(p) : assertFails(p));
    pass++;
    console.log("ok   ", name);
  } catch (e) {
    fail++;
    console.log("FAIL ", name, "-", String(e.message).split("\n")[0]);
  }
}

const PEOPLE = {
  th: { name: "Thaddeus", role: "reviewer", tabs: ["magis", "thaddeus"] },
  co: { name: "Courtney", role: "reviewer", tabs: ["magis", "courtney"] },
  ja: { name: "Jason", role: "reviewer", tabs: ["magis", "thaddeus", "courtney"] },
  ge: { name: "Geri", role: "admin", tabs: ["magis", "thaddeus", "courtney"] },
};
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const [uid, p] of Object.entries(PEOPLE)) await setDoc(doc(db, "users", uid), p);
  for (const t of ["magis", "thaddeus", "courtney"]) await setDoc(doc(db, "tabKeys", t), { key: "a2V5LWZvci0" + t });
  // a stranger with a profile that has no tabs, and one with a role the rules do not know
  await setDoc(doc(db, "users", "nobody"), { name: "Nobody", role: "reviewer", tabs: [] });
  await setDoc(doc(db, "users", "odd"), { name: "Odd", role: "viewer", tabs: ["magis"] });
  // one thread on each tab, written as the server (rules off)
  for (const t of ["magis", "thaddeus", "courtney"]) {
    await setDoc(doc(db, "tabs", t, "batches", "2026-12", "threads", "seed-" + t), { post_id: "X-0001", quote: "", author: "Seed", uid: "seed", createdAt: new Date(), status: "open" });
  }
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const th = as("th");
const co = as("co");
const ja = as("ja");
const ge = as("ge");
const nobody = as("nobody");
const odd = as("odd");
const stranger = as("stranger"); // signed in but has no users document
const anon = env.unauthenticatedContext().firestore();
const B = "2026-12";
const ref = (db, tab, col, id) => doc(db, "tabs", tab, "batches", B, col, id);
const thread = (uid, author, extra = {}) => ({ post_id: "TH-0001", quote: "two different records", qStart: 20, author, uid, createdAt: serverTimestamp(), status: "open", ...extra });
const comment = (tid, uid, author, extra = {}) => ({ threadId: tid, post_id: "TH-0001", body: "Please soften this line.", author, uid, createdAt: serverTimestamp(), isReply: false, deleted: false, ...extra });
async function makeThread(db, tab, tid, cid, uid, author) {
  const b = writeBatch(db);
  b.set(ref(db, tab, "threads", tid), thread(uid, author));
  b.set(ref(db, tab, "comments", cid), comment(tid, uid, author));
  return b.commit();
}

console.log("-- Users and keys");
await check("a person reads their own users document", getDoc(doc(th, "users", "th")), true);
await check("a person cannot read another users document", getDoc(doc(th, "users", "co")), false);
await check("a person cannot write their own users document", setDoc(doc(th, "users", "th"), { name: "Thaddeus", role: "admin", tabs: ["courtney"] }), false);
await check("a person cannot add a tab to their own access", updateDoc(doc(th, "users", "th"), { tabs: ["magis", "thaddeus", "courtney"] }), false);
await check("signed out cannot read users", getDoc(doc(anon, "users", "th")), false);
await check("Thaddeus reads the Magis key", getDoc(doc(th, "tabKeys", "magis")), true);
await check("Thaddeus reads the Thaddeus key", getDoc(doc(th, "tabKeys", "thaddeus")), true);
await check("Thaddeus cannot read the Courtney key", getDoc(doc(th, "tabKeys", "courtney")), false);
await check("Courtney reads the Courtney key", getDoc(doc(co, "tabKeys", "courtney")), true);
await check("Courtney cannot read the Thaddeus key", getDoc(doc(co, "tabKeys", "thaddeus")), false);
await check("Jason reads all three keys", Promise.all(["magis", "thaddeus", "courtney"].map((t) => getDoc(doc(ja, "tabKeys", t)))), true);
await check("Geri reads all three keys", Promise.all(["magis", "thaddeus", "courtney"].map((t) => getDoc(doc(ge, "tabKeys", t)))), true);
await check("a person with no tabs reads no key", getDoc(doc(nobody, "tabKeys", "magis")), false);
await check("a person with an unknown role reads no key", getDoc(doc(odd, "tabKeys", "magis")), false);
await check("a signed in stranger reads no key", getDoc(doc(stranger, "tabKeys", "magis")), false);
await check("signed out reads no key", getDoc(doc(anon, "tabKeys", "magis")), false);
await check("nobody writes a key", setDoc(doc(ge, "tabKeys", "magis"), { key: "x" }), false);
await check("nobody lists the keys", getDocs(collection(ja, "tabKeys")), false);

console.log("-- Reading threads");
await check("signed out read is denied", getDocs(collection(anon, "tabs", "magis", "batches", B, "threads")), false);
await check("Thaddeus reads Magis threads", getDocs(collection(th, "tabs", "magis", "batches", B, "threads")), true);
await check("Thaddeus reads Thaddeus threads", getDocs(collection(th, "tabs", "thaddeus", "batches", B, "threads")), true);
await check("Thaddeus cannot read Courtney threads", getDocs(collection(th, "tabs", "courtney", "batches", B, "threads")), false);
await check("Courtney cannot read Thaddeus threads", getDocs(collection(co, "tabs", "thaddeus", "batches", B, "threads")), false);
await check("Courtney reads Courtney threads", getDocs(collection(co, "tabs", "courtney", "batches", B, "threads")), true);
await check("Jason reads all three tabs", Promise.all(["magis", "thaddeus", "courtney"].map((t) => getDocs(collection(ja, "tabs", t, "batches", B, "comments")))), true);
await check("a stranger reads no tab", getDocs(collection(stranger, "tabs", "magis", "batches", B, "threads")), false);
await check("a person with no tabs reads no tab", getDocs(collection(nobody, "tabs", "magis", "batches", B, "threads")), false);
await check("a person with an unknown role reads no tab", getDocs(collection(odd, "tabs", "magis", "batches", B, "threads")), false);
await check("Thaddeus cannot read Courtney postStatus", getDocs(collection(th, "tabs", "courtney", "batches", B, "postStatus")), false);

console.log("-- Writing threads and comments");
await check("Thaddeus creates a thread on his tab", makeThread(th, "thaddeus", "t1", "c1", "th", "Thaddeus"), true);
await check("Courtney creates a thread on the Magis tab", makeThread(co, "magis", "t2", "c2", "co", "Courtney"), true);
await check("Thaddeus cannot create a thread on Courtney's tab", makeThread(th, "courtney", "t3", "c3", "th", "Thaddeus"), false);
await check("Courtney cannot create a thread on Thaddeus's tab", makeThread(co, "thaddeus", "t4", "c4", "co", "Courtney"), false);
await check("a thread signed with another person's name is denied", makeThread(th, "thaddeus", "t5", "c5", "th", "Courtney"), false);
await check("a thread with another person's uid is denied", makeThread(th, "thaddeus", "t6", "c6", "co", "Thaddeus"), false);
await check("Geri creates a thread on any tab", makeThread(ge, "courtney", "t7", "c7", "ge", "Geri"), true);
await check("a signed out write is denied", makeThread(anon, "magis", "t8", "c8", "x", "Geri"), false);
await check("a stranger cannot write", makeThread(stranger, "magis", "t9", "c9", "stranger", "Geri"), false);
await check("quote over 600 characters is denied", (() => { const b = writeBatch(th); b.set(ref(th, "thaddeus", "threads", "t10"), thread("th", "Thaddeus", { quote: "x".repeat(601) })); b.set(ref(th, "thaddeus", "comments", "c10"), comment("t10", "th", "Thaddeus")); return b.commit(); })(), false);
await check("a thread with an extra field is denied", (() => { const b = writeBatch(th); b.set(ref(th, "thaddeus", "threads", "t11"), thread("th", "Thaddeus", { admin: true })); b.set(ref(th, "thaddeus", "comments", "c11"), comment("t11", "th", "Thaddeus")); return b.commit(); })(), false);
await check("comment body over 4000 characters is denied", setDoc(ref(th, "thaddeus", "comments", "c12"), comment("t1", "th", "Thaddeus", { body: "x".repeat(4001), isReply: true })), false);
await check("an empty comment body is denied", setDoc(ref(th, "thaddeus", "comments", "c13"), comment("t1", "th", "Thaddeus", { body: "", isReply: true })), false);
await check("a comment on a thread that does not exist is denied", setDoc(ref(th, "thaddeus", "comments", "c14"), comment("nope", "th", "Thaddeus", { isReply: true })), false);
await check("Jason replies on Thaddeus's tab", setDoc(ref(ja, "thaddeus", "comments", "c15"), comment("t1", "ja", "Jason", { isReply: true })), true);
await check("a comment with a client side timestamp is denied", setDoc(ref(th, "thaddeus", "comments", "c16"), comment("t1", "th", "Thaddeus", { isReply: true, createdAt: new Date(2020, 1, 1) })), false);
await check("a comment with a made up uid is denied", setDoc(ref(th, "thaddeus", "comments", "c17"), comment("t1", "ja", "Thaddeus", { isReply: true })), false);
await check("a reply cannot be pinned to a thread on another tab", setDoc(ref(co, "courtney", "comments", "c18"), comment("t1", "co", "Courtney", { isReply: true })), false);

console.log("-- Editing, deleting and resolving");
await check("hard delete of a comment is denied", deleteDoc(ref(th, "thaddeus", "comments", "c1")), false);
await check("hard delete of a thread is denied", deleteDoc(ref(th, "thaddeus", "threads", "t1")), false);
await check("Geri cannot hard delete either", deleteDoc(ref(ge, "thaddeus", "comments", "c1")), false);
await check("the author edits their own comment", updateDoc(ref(th, "thaddeus", "comments", "c1"), { body: "Edited text.", editedAt: serverTimestamp() }), true);
await check("another reviewer cannot edit that comment", updateDoc(ref(ja, "thaddeus", "comments", "c1"), { body: "Hijack.", editedAt: serverTimestamp() }), false);
await check("Geri cannot edit someone else's comment", updateDoc(ref(ge, "thaddeus", "comments", "c1"), { body: "Hijack.", editedAt: serverTimestamp() }), false);
await check("the author cannot change the author name", updateDoc(ref(th, "thaddeus", "comments", "c1"), { author: "Someone Else" }), false);
await check("the author soft deletes their own comment", updateDoc(ref(th, "thaddeus", "comments", "c1"), { deleted: true, deletedAt: serverTimestamp() }), true);
await check("another reviewer cannot soft delete it", updateDoc(ref(ja, "thaddeus", "comments", "c15"), { deleted: true, deletedAt: serverTimestamp() }).then(() => updateDoc(ref(th, "thaddeus", "comments", "c15"), { deleted: true, deletedAt: serverTimestamp() })), false);
await check("a person on the tab resolves a thread", updateDoc(ref(ja, "thaddeus", "threads", "t1"), { status: "resolved", resolvedBy: "Jason", resolvedAt: serverTimestamp() }), true);
await check("resolving in another person's name is denied", updateDoc(ref(ja, "thaddeus", "threads", "t1"), { status: "resolved", resolvedBy: "Geri", resolvedAt: serverTimestamp() }), false);
await check("a person on the tab reopens a thread", updateDoc(ref(th, "thaddeus", "threads", "t1"), { status: "open", reopenedBy: "Thaddeus", reopenedAt: serverTimestamp() }), true);
await check("Courtney cannot resolve a thread on Thaddeus's tab", updateDoc(ref(co, "thaddeus", "threads", "t1"), { status: "resolved", resolvedBy: "Courtney", resolvedAt: serverTimestamp() }), false);
await check("changing a thread quote is denied", updateDoc(ref(th, "thaddeus", "threads", "t1"), { quote: "rewritten" }), false);

console.log("-- Post status");
const st = (uid, by, status = "Approved") => ({ status, by, at: serverTimestamp(), uid });
await check("a reviewer approves a post on their tab", setDoc(ref(th, "thaddeus", "postStatus", "TH-0001"), st("th", "Thaddeus")), true);
await check("Courtney approves a Magis post", setDoc(ref(co, "magis", "postStatus", "MG-0001"), st("co", "Courtney")), true);
await check("Courtney cannot approve on Thaddeus's tab", setDoc(ref(co, "thaddeus", "postStatus", "TH-0002"), st("co", "Courtney")), false);
await check("approving in another person's name is denied", setDoc(ref(th, "thaddeus", "postStatus", "TH-0003"), st("th", "Jason")), false);
await check("an automatic For Revision status is allowed", setDoc(ref(th, "thaddeus", "postStatus", "TH-0004"), st("th", "Auto", "For Revision")), true);
await check("Draft is a valid post status", setDoc(ref(th, "thaddeus", "postStatus", "TH-0005"), st("th", "Thaddeus", "Draft")), true);
await check("Scheduled cannot be set from the app", setDoc(ref(ja, "thaddeus", "postStatus", "TH-0006"), st("ja", "Jason", "Scheduled")), false);
await check("Published cannot be set from the app", setDoc(ref(ja, "thaddeus", "postStatus", "TH-0007"), st("ja", "Jason", "Published")), false);
await check("an invalid status is denied", setDoc(ref(ja, "thaddeus", "postStatus", "TH-0008"), st("ja", "Jason", "Done")), false);
await check("a comment and its automatic status save together", (() => { const b = writeBatch(ja); b.set(ref(ja, "courtney", "threads", "t20"), thread("ja", "Jason", { post_id: "CO-0001" })); b.set(ref(ja, "courtney", "comments", "c20"), comment("t20", "ja", "Jason", { post_id: "CO-0001" })); b.set(ref(ja, "courtney", "postStatus", "CO-0001"), st("ja", "Auto", "For Revision")); return b.commit(); })(), true);
await check("hard delete of a post status is denied", deleteDoc(ref(th, "thaddeus", "postStatus", "TH-0001")), false);

console.log("-- Notification bell");
await check("Geri marks a comment as read", setDoc(doc(ge, "reads", "ge", "items", "c1"), { at: serverTimestamp() }), true);
await check("Geri reads her own read list", getDocs(collection(ge, "reads", "ge", "items")), true);
await check("Geri marks the same comment again", setDoc(doc(ge, "reads", "ge", "items", "c1"), { at: serverTimestamp() }), true);
await check("a read mark with extra fields is denied", setDoc(doc(ge, "reads", "ge", "items", "c2x"), { at: serverTimestamp(), x: 1 }), false);
await check("a read mark with a client timestamp is denied", setDoc(doc(ge, "reads", "ge", "items", "c3x"), { at: new Date() }), false);
await check("a reviewer has no bell", setDoc(doc(ja, "reads", "ja", "items", "c1"), { at: serverTimestamp() }), false);
await check("a reviewer cannot read Geri's read list", getDocs(collection(ja, "reads", "ge", "items")), false);
await check("a reviewer cannot write Geri's read list", setDoc(doc(ja, "reads", "ge", "items", "c9x"), { at: serverTimestamp() }), false);
await check("Geri cannot write another person's read list", setDoc(doc(ge, "reads", "ja", "items", "c1"), { at: serverTimestamp() }), false);
await check("deleting a read mark is denied", deleteDoc(doc(ge, "reads", "ge", "items", "c1")), false);

console.log("-- Everything else is closed");
await check("write to an unknown collection under a tab is denied", setDoc(doc(ge, "tabs", "magis", "batches", B, "other", "x"), { a: 1 }), false);
await check("write outside the known paths is denied", setDoc(doc(ge, "notes", "x"), { a: 1 }), false);
await check("write to an unknown tab name is denied", makeThread(ge, "sales", "t30", "c30", "ge", "Geri"), false);

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
