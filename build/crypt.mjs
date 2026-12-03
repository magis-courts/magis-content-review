// Encrypts files with AES-256-GCM, the format the page decrypts with WebCrypto: 12 byte IV, then ciphertext and tag.
// Input on stdin: JSON array of { key (base64, 32 bytes), in (path), out (path) } or { key, text, out }.
import { createCipheriv, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const jobs = JSON.parse(readFileSync(0, "utf8"));
for (const j of jobs) {
  const key = Buffer.from(j.key, "base64");
  if (key.length !== 32) throw new Error("A tab key must be 32 bytes (base64).");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = j.text != null ? Buffer.from(j.text, "utf8") : readFileSync(j.in);
  const enc = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
  mkdirSync(dirname(j.out), { recursive: true });
  writeFileSync(j.out, Buffer.concat([iv, enc]));
}
