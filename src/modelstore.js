// modelstore.js — 取り込んだモデル(語の見分け用の大きなモデル)の置き場。IndexedDB に 1 つだけ置く。
//   取り込みの画面(models.js)と background.js の両方から使ふ。{ blob, name, license, note, size, date }
"use strict";
globalThis.seikanaStore = (() => {
  const open = () => new Promise((ok, ng) => {
    const r = indexedDB.open("seikanakun", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("models");
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
  });
  const run = (mode, f) => open().then((db) => new Promise((ok, ng) => {
    const t = db.transaction("models", mode), q = f(t.objectStore("models"));
    t.oncomplete = () => { db.close(); ok(q.result); };
    t.onabort = () => { db.close(); ng(t.error); };      // 失敗すれば必ず abort が来る。error の時はまだ t.error が空
  }));
  return { get: () => run("readonly", (s) => s.get("big")), put: (m) => run("readwrite", (s) => s.put(m, "big")), remove: () => run("readwrite", (s) => s.delete("big")) };
})();
