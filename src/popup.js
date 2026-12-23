// popup.js — 設定 GUI(有効化 / サイトごとの切り替え / 踊り字 / 仮名書き和語補正 / 文脈モデル / 旧字体 / 合略仮名 / 変体仮名)。変更を storage に保存し、現在のタブを再変換。
"use strict";

const $enabled = document.getElementById("enabled");
const $odoriji = document.getElementById("odoriji");
const $fallback = document.getElementById("fallback");
const $model = document.getElementById("model");
const $ligature = document.getElementById("ligature");
const $hentaigana = document.getElementById("hentaigana");
const $kyuji = document.getElementById("kyuji");
const $sense = document.getElementById("sense");
const $kata = document.getElementById("kata");
const $oldwords = document.getElementById("oldwords");
const $common = document.getElementById("common");
const $names = document.getElementById("names");

async function load() {
  const r = await browser.storage.local.get({ enabled: true, odoriji: false, fallback: true, model: true, ligature: false, hentaigana: false, kyuji: false, kata: true, oldwords: false, sense: false, common: false, names: true });
  $enabled.checked = r.enabled;
  $odoriji.checked = r.odoriji;
  $fallback.checked = r.fallback;
  $model.checked = r.model;
  $ligature.checked = r.ligature;
  $hentaigana.checked = r.hentaigana;
  $kyuji.checked = r.kyuji;
  $sense.checked = r.sense;
  $kata.checked = r.kata;
  $oldwords.checked = r.oldwords;
  $common.checked = r.common;
  $names.checked = r.names;
}

async function save() {
  await browser.storage.local.set({
    enabled: $enabled.checked, odoriji: $odoriji.checked, fallback: $fallback.checked, model: $model.checked,
    ligature: $ligature.checked, hentaigana: $hentaigana.checked, kyuji: $kyuji.checked, kata: $kata.checked, oldwords: $oldwords.checked, sense: $sense.checked, common: $common.checked, names: $names.checked
  });
  await toTab({ type: "apply" });
}

// 現在のタブへ送る(content script の無いページでは undefined)
async function toTab(msg) {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ? browser.tabs.sendMessage(tabs[0].id, msg).catch(() => undefined) : undefined;
}

// このサイトでは変換しない: サイトの名前(ホスト名)の一覧を storage に持つ。変換できないページでは欄を出さない
const $siteoff = document.getElementById("siteoff");
async function loadSite() {
  const host = await toTab({ type: "site" });
  if (!host) return;
  const { offSites } = await browser.storage.local.get({ offSites: [] });
  $siteoff.checked = offSites.includes(host);
  document.getElementById("site").textContent = host;
  document.getElementById("siterow").hidden = false;
  $siteoff.addEventListener("change", async () => {
    const r = await browser.storage.local.get({ offSites: [] });
    const rest = r.offSites.filter((h) => h !== host);
    await browser.storage.local.set({ offSites: $siteoff.checked ? rest.concat(host) : rest });
    await toTab({ type: "apply" });
  });
}

$enabled.addEventListener("change", save);
$odoriji.addEventListener("change", save);
$fallback.addEventListener("change", save);
$model.addEventListener("change", save);
$ligature.addEventListener("change", save);
$hentaigana.addEventListener("change", save);
$kyuji.addEventListener("change", save);
$sense.addEventListener("change", save);
$kata.addEventListener("change", save);
$oldwords.addEventListener("change", save);
$common.addEventListener("change", save);
$names.addEventListener("change", save);
document.getElementById("ver").textContent = "v" + browser.runtime.getManifest().version;
load();
loadSite();
