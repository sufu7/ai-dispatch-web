// 網頁和 setup.mjs 共用：用通關密語加解密 GitHub 鑰匙。
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const ITERATIONS = 1_000_000;

export const normalize = (pass) => pass.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");

async function derive(pass, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", enc.encode(normalize(pass)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(pass, data) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(pass, salt, ITERATIONS);
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(data)));
  return { v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), box: b64(new Uint8Array(box)) };
}

export async function open(pass, sealed) {
  const key = await derive(pass, unb64(sealed.salt), sealed.iterations);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.iv) }, key, unb64(sealed.box));
  return JSON.parse(dec.decode(plain));
}
