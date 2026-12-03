// Seeds the emulators: clears them, creates the sign ins and the users and tabKeys documents.
// Test passwords are random per run (make_fixtures.py) and live only in the emulator.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const keys = JSON.parse(readFileSync(join(here, "..", "dist", "fixtures", "tab_keys.json"), "utf8"));
const TP = JSON.parse(readFileSync(join(here, "..", "dist", "fixtures", "test_pw.json"), "utf8"));
const P = "demo-magis-review";
const AUTH = "http://127.0.0.1:9099";
const FS = `http://127.0.0.1:8080/v1/projects/${P}/databases/(default)/documents`;

export const PEOPLE = {
  Thaddeus: { role: "reviewer", tabs: ["magis", "thaddeus"], pw: null },
  Courtney: { role: "reviewer", tabs: ["magis", "courtney"], pw: null },
  Jason: { role: "reviewer", tabs: ["magis", "thaddeus", "courtney"], pw: null },
  Geri: { role: "admin", tabs: ["magis", "thaddeus", "courtney"], pw: null },
  Nobody: { role: "reviewer", tabs: [], pw: null },
};
const str = (s) => ({ stringValue: s });
async function patch(path, fields) {
  const r = await fetch(`${FS}/${path}`, { method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(path + " " + (await r.text()));
}

export async function seed() {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${P}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`${AUTH}/emulator/v1/projects/${P}/accounts`, { method: "DELETE" });
  for (const [name, p] of Object.entries(PEOPLE)) {
    const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${name.toLowerCase()}@portal.example.com`, password: TP[name], returnSecureToken: true }) });
    const j = await r.json();
    if (!j.localId) throw new Error("signUp " + JSON.stringify(j));
    await patch(`users/${j.localId}`, { name: str(name), role: str(p.role), tabs: { arrayValue: { values: p.tabs.map(str) } } });
  }
  for (const [t, k] of Object.entries(keys)) await patch(`tabKeys/${t}`, { key: str(k) });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await seed();
  console.log("seeded");
}
