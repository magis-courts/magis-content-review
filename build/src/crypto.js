// Decrypts the per-tab data and images the build wrote. Format: 12 byte IV, then AES-256-GCM ciphertext and tag.

const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function importKey(base64) {
  const raw = b64ToBytes(base64);
  if (raw.length !== 32) throw new Error("bad key");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
}

export async function decryptBytes(key, buf) {
  const bytes = new Uint8Array(buf);
  const iv = bytes.slice(0, 12);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.slice(12));
}

export async function fetchDecrypted(key, url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error("fetch " + res.status);
  return decryptBytes(key, await res.arrayBuffer());
}

export async function fetchJson(key, url) {
  const buf = await fetchDecrypted(key, url);
  return JSON.parse(new TextDecoder().decode(buf));
}
