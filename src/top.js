// top.js — 利用者の見ている頁(枠の一番外)にだけ、読み始めに入る。中の枠(iframe)が background.js を通して尋ねる
// 「どのサイトの頁の中か」「変換の訳を見ているか」「日本語の頁か」に答える。サイトごとの切り替えは、枠の番地でなく、この頁に従う。
// content.js に入れないのは、中の枠の方がこの頁より先に読み終わることがあるため(content.js は読み終わりに入る)。
"use strict";
browser.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== "main") return;
  const page = globalThis.seikanaPage;               // content.js・explain.js(まだ入っていないこともある)
  return Promise.resolve({ host: location.hostname, explaining: !!(page && page.explaining && page.explaining()),
    ja: /^(ja|jp)(?![a-z])/i.test(document.documentElement.lang) || !!(page && page.japanese && page.japanese()) });
});
