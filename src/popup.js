// popup.js — 設定の画面(入り切り・サイトごとの切り替え・書き方の組み合はせ・詳しい設定)。変更を storage に保存し、現在のタブを再変換。
// 設定の名前と組み合はせは presets.js にある。
"use strict";

const $ = (id) => document.getElementById(id);
const KEYS = [...SCOPE_KEYS, ...STYLE_KEYS];
const DEFAULTS = { enabled: true, odoriji: false, fallback: true, model: true, ligature: false, hentaigana: false, kyuji: false, kata: true, oldwords: false, sense: false, common: false, names: true };
const radios = [...document.querySelectorAll("input[name=preset]")];

async function load() {
  $("sample").textContent = SAMPLE; // 背景が起きるまでの間は元の文を見せておく
  const r = await browser.storage.local.get(DEFAULTS);
  for (const k of ["enabled", ...KEYS]) $(k).checked = r[k];
  show();
  // どの組み合はせとも違ふ時は、何が入つてゐるか分かるやうに開いておく
  $("more").open = !presetOf((k) => $(k).checked);
}

// 今の設定に合はせて、組み合はせの印・説明・例文を直す
let shown = 0;
async function show() {
  const p = presetOf((k) => $(k).checked), n = ++shown;
  for (const r of radios) r.checked = r.value === p;
  $("presethint").textContent = p ? PRESETS[p].hint : CUSTOM_HINT;
  document.body.classList.toggle("off", !$("enabled").checked);
  const msg = { type: "convert", runs: [[SAMPLE]] };
  for (const k of KEYS) msg[k] = $(k).checked;
  const res = await browser.runtime.sendMessage(msg).catch(() => undefined);
  if (n === shown) $("sample").textContent = res ? res.runs[0][0] : SAMPLE; // 古い返事は捨てる
}

async function save() {
  show();
  const v = {};
  for (const k of ["enabled", ...KEYS]) v[k] = $(k).checked;
  await browser.storage.local.set(v);
  await toTab({ type: "apply" });
}

// 現在のタブへ送る(content script の無いページでは undefined)
async function toTab(msg) {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ? browser.tabs.sendMessage(tabs[0].id, msg).catch(() => undefined) : undefined;
}

// このサイトでは変換しない: サイトの名前(ホスト名)の一覧を storage に持つ。変換できないページでは欄を出さない
async function loadSite() {
  const host = await toTab({ type: "site" });
  if (!host) return;
  const { offSites } = await browser.storage.local.get({ offSites: [] });
  $("siteoff").checked = offSites.includes(host);
  $("site").textContent = host;
  $("siterow").hidden = false;
  $("siteoff").addEventListener("change", async () => {
    const r = await browser.storage.local.get({ offSites: [] });
    const rest = r.offSites.filter((h) => h !== host);
    await browser.storage.local.set({ offSites: $("siteoff").checked ? rest.concat(host) : rest });
    await toTab({ type: "apply" });
  });
}

for (const k of ["enabled", ...KEYS]) $(k).addEventListener("change", save);
for (const r of radios) r.addEventListener("change", () => {
  for (const k of STYLE_KEYS) $(k).checked = PRESETS[r.value].on.includes(k);
  save();
});
$("ver").textContent = "v" + browser.runtime.getManifest().version;
load();
loadSite();
