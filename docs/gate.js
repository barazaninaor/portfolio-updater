"use strict";
// Entry code, asked once per browser. It only keeps passers-by out: this file is public and runs in the
// visitor's browser. What protects the portfolios is the sign-in to the system itself.
const Gate = (() => {
  const KEY = "fibonacci-updater-access";
  const ROUNDS = 1500000;
  const SALT = "5fa448f43b913339e9575685501fef75";
  const HASH = "811fbce77d6ea7546b9e262c5716bf768d1e051ab3fe1bcab9b5496fc61d465a";

  const bytes = hex => Uint8Array.from(hex.match(/../g), h => parseInt(h, 16));

  async function hash(code) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(SALT), iterations: ROUNDS }, key, 256);
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
  }

  // Remembering the hash means that a new code is asked for again
  const passed = () => localStorage.getItem(KEY) === HASH;
  async function enter(code) {
    if (await hash(code.trim()) !== HASH) return false;
    localStorage.setItem(KEY, HASH);
    return true;
  }
  return { passed, enter };
})();
