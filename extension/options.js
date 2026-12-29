"use strict";
const input = document.getElementById("url"), status = document.getElementById("status");
chrome.storage.local.get("url").then(({ url }) => { input.value = url ?? ""; });
document.getElementById("form").addEventListener("submit", async e => {
  e.preventDefault();
  const url = new URL(input.value);
  if (!/^https?:$/.test(url.protocol)) { status.textContent = "הכתובת צריכה להתחיל ב-http או https."; return; }
  const granted = await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
  if (!granted) { status.textContent = "בלי ההרשאה התוסף לא יכול למלא את הטופס."; return; }
  await chrome.storage.local.set({ url: url.href });
  status.textContent = "נשמר. אפשר לחזור לאתר.";
});
