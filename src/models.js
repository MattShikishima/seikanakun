// models.js — モデルの取り込みの画面。ファイルを検めて(SK.modelCheck)、試しに 1 か所計算してから IndexedDB に置く
"use strict";
const $ = (id) => document.getElementById(id), mb = (n) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB";
function say(s, bad) { $("state").textContent = s; $("state").className = bad ? "bad" : ""; }
async function show() {
  const m = await seikanaStore.get();
  $("name").textContent = m ? m.name : "追加したモデルはありません（同梱の小さいモデルを使ひます）";
  $("about").textContent = m ? [mb(m.size), m.license, m.note].filter(Boolean).join("・") : "";
  $("remove").hidden = !m;
}
// 取り替へたら background に読み直させ、見分けの設定も入れる
async function changed(on) {
  if (on) await browser.storage.local.set({ sense: true });
  await browser.runtime.sendMessage({ type: "model-changed" }).catch(() => {});
}
$("file").addEventListener("change", async () => {
  const f = $("file").files[0];
  if (!f) return;
  $("file").disabled = true; say("検めてゐます…");
  try {
    const F = await SK.modelCheck(await f.arrayBuffer());
    await SK.bertWasm(await (await fetch("engine/bert.wasm")).arrayBuffer());
    const M = SK.bertModel(F), rd = M.readings.keys().next().value, t = performance.now(), n = 5;
    for (let i = 0; i < n; i++) { const p = M.probs("これは試しの文で、", rd, "が出て来る所を見る。"); if (!p.every((x) => x >= 0 && x <= 1)) throw new Error("計算の結果が正しくありません"); }
    const ms = (performance.now() - t) / n, H = F.head;
    await seikanaStore.put({ blob: new Blob([f]), name: String(H.name || f.name).slice(0, 80), license: String(H.license || "").slice(0, 120), note: String(H.note || "").slice(0, 200), size: f.size });
    await changed(true); await show();
    say("取り込みました（1 か所 約 " + Math.max(1, Math.round(ms)) + " ミリ秒）。開いてゐる頁は、読み直すと新しいモデルで変換します。");
  } catch (e) { say(e && e.name === "QuotaExceededError" ? "ブラウザの保存の場所が足りません" : (e && e.message) || String(e), true); }
  $("file").disabled = false; $("file").value = "";
});
$("remove").addEventListener("click", async () => { await seikanaStore.remove(); await changed(false); await show(); say("外しました"); });
show().catch((e) => say("保存の場所を開けません: " + e, true));
