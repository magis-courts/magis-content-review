// Firebase backend. Everything the app saves or reads from Firebase goes through this file.
//
// Sign in: Firebase Auth email and password. The login page asks for a name, and the name maps to an internal address.
// Documents:
//   users/{uid}                                    name, role, tabs. Written only in the Firebase console.
//   tabKeys/{tab}                                  the AES key for one tab. The rules release it only to people on that tab.
//   tabs/{tab}/batches/{batch}/threads/{threadId}
//   tabs/{tab}/batches/{batch}/comments/{commentId}
//   tabs/{tab}/batches/{batch}/postStatus/{postId}
//   reads/{uid}/items/{commentId}                  the notification bell (Geri only): comments marked as read
// Nothing is ever hard deleted. A delete sets deleted: true.

import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword, signOut as fbSignOut, onAuthStateChanged, connectAuthEmulator } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  onSnapshot,
  updateDoc,
  writeBatch,
  setDoc,
  serverTimestamp,
  terminate,
  clearIndexedDbPersistence,
} from "firebase/firestore";

export const EMAIL_DOMAIN = "portal.example.com";
export const emailFor = (name) => String(name || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "") + "@" + EMAIL_DOMAIN;

const toMs = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : null);

function shape(snap) {
  const d = snap.data({ serverTimestamps: "estimate" });
  const out = { id: snap.id, ...d, _pending: snap.metadata.hasPendingWrites };
  for (const k of ["createdAt", "editedAt", "deletedAt", "resolvedAt", "reopenedAt", "at"]) {
    if (k in out) out[k] = toMs(out[k]);
  }
  return out;
}

export function open({ config, emulator }) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  // Pending sends are kept in the browser (IndexedDB), so a comment sent just before a reload or a lost
  // connection still reaches the server later. Browsers that block IndexedDB use memory instead.
  const settings = { experimentalAutoDetectLongPolling: true };
  let db;
  try {
    db = initializeFirestore(app, { ...settings, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, { ...settings, localCache: memoryLocalCache() });
  }
  if (emulator) {
    connectAuthEmulator(auth, `http://${emulator.host}:${emulator.authPort}`, { disableWarnings: true });
    connectFirestoreEmulator(db, emulator.host, emulator.firestorePort);
  }
  const col = (tab, batch, name) => collection(db, "tabs", tab, "batches", batch, name);
  const ref = (tab, batch, name, id) => doc(db, "tabs", tab, "batches", batch, name, id);

  const api = {
    // Resolves with the signed in user, or null. Waits for the first answer from Firebase Auth.
    restore() {
      return new Promise((resolve) => {
        const off = onAuthStateChanged(auth, (u) => {
          off();
          resolve(u);
        });
      });
    },

    async signIn(name, password) {
      const cred = await signInWithEmailAndPassword(auth, emailFor(name), password);
      return cred.user;
    },

    // Signs out only. Used when an account has nothing to show.
    logout() {
      return fbSignOut(auth);
    },

    // Clears this device's saved copy of the data before the page reloads, so the next person starts clean.
    async signOut() {
      await fbSignOut(auth);
      try {
        await terminate(db);
        await clearIndexedDbPersistence(db);
      } catch (e) {
        /* the copy stays only if the browser refuses; the rules still protect the server */
      }
    },

    async profile(uid) {
      const snap = await getDoc(doc(db, "users", uid));
      if (!snap.exists()) return null;
      const d = snap.data();
      return { name: d.name, role: d.role, tabs: Array.isArray(d.tabs) ? d.tabs : [] };
    },

    // The key for one tab, as base64 text. The rules refuse it when the person is not on that tab.
    async tabKey(tab) {
      const snap = await getDoc(doc(db, "tabKeys", tab));
      return snap.exists() ? snap.data().key : null;
    },

    uid: () => (auth.currentUser ? auth.currentUser.uid : null),

    // Realtime listeners for one tab and one batch. includeMetadataChanges lets the UI tell a pending write from a saved one.
    listen(tab, batch, h) {
      const opts = { includeMetadataChanges: true };
      const watch = (name, cb) =>
        onSnapshot(
          col(tab, batch, name),
          opts,
          (snap) => cb(snap.docs.map(shape)),
          (err) => h.onError && h.onError(err)
        );
      const offs = [watch("threads", h.onThreads), watch("comments", h.onComments), watch("postStatus", h.onStatuses)];
      return () => offs.forEach((f) => f());
    },

    // Comments only, for the notification bell.
    listenComments(tab, batch, cb, onError) {
      return onSnapshot(col(tab, batch, "comments"), (snap) => cb(snap.docs.map(shape)), onError);
    },

    listenReads(uid, cb, onError) {
      return onSnapshot(collection(db, "reads", uid, "items"), (snap) => cb(snap.docs.map((d) => d.id)), onError);
    },

    async markRead(uid, ids) {
      for (let i = 0; i < ids.length; i += 400) {
        const b = writeBatch(db);
        for (const id of ids.slice(i, i + 400)) b.set(doc(db, "reads", uid, "items", id), { at: serverTimestamp() });
        await b.commit();
      }
    },

    // statusWrite moves the post to For Revision in the same save as the comment, or is null.
    createThread(tab, batch, tid, thread, cid, comment, statusWrite) {
      const uid = api.uid();
      const b = writeBatch(db);
      const t = { ...thread, uid, createdAt: serverTimestamp(), status: "open" };
      if (t.qStart == null) delete t.qStart;
      b.set(ref(tab, batch, "threads", tid), t);
      b.set(ref(tab, batch, "comments", cid), { ...comment, threadId: tid, uid, createdAt: serverTimestamp(), isReply: false, deleted: false });
      if (statusWrite) b.set(ref(tab, batch, "postStatus", thread.post_id), { status: statusWrite.status, by: statusWrite.by, at: serverTimestamp(), uid });
      return b.commit();
    },

    addComment(tab, batch, cid, comment, statusWrite) {
      const uid = api.uid();
      const b = writeBatch(db);
      b.set(ref(tab, batch, "comments", cid), { ...comment, uid, createdAt: serverTimestamp(), isReply: true, deleted: false });
      if (statusWrite) b.set(ref(tab, batch, "postStatus", comment.post_id), { status: statusWrite.status, by: statusWrite.by, at: serverTimestamp(), uid });
      return b.commit();
    },

    editComment(tab, batch, cid, body) {
      return updateDoc(ref(tab, batch, "comments", cid), { body, editedAt: serverTimestamp() });
    },

    deleteComment(tab, batch, cid) {
      return updateDoc(ref(tab, batch, "comments", cid), { deleted: true, deletedAt: serverTimestamp() });
    },

    setThreadState(tab, batch, tid, state, who) {
      const data =
        state === "resolved"
          ? { status: "resolved", resolvedBy: who, resolvedAt: serverTimestamp() }
          : { status: "open", reopenedBy: who, reopenedAt: serverTimestamp() };
      return updateDoc(ref(tab, batch, "threads", tid), data);
    },

    setStatus(tab, batch, pid, status, who) {
      return setDoc(ref(tab, batch, "postStatus", pid), { status, by: who, at: serverTimestamp(), uid: api.uid() });
    },
  };
  return api;
}
