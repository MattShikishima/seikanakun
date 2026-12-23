// popup.js — 設定 GUI(有効化 / 踊り字 / 仮名書き和語補正 / 文脈モデル / 旧字体 / 合略仮名 / 変体仮名)。変更を storage に保存し、現在のタブを再変換。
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

async function load() {
  const r = await browser.storage.local.get({ enabled: true, odoriji: false, fallback: true, model: true, ligature: false, hentaigana: false, kyuji: false, kata: true, oldwords: false, sense: false, common: false });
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
}

async function save() {
  await browser.storage.local.set({
    enabled: $enabled.checked, odoriji: $odoriji.checked, fallback: $fallback.checked, model: $model.checked,
    ligature: $ligature.checked, hentaigana: $hentaigana.checked, kyuji: $kyuji.checked, kata: $kata.checked, oldwords: $oldwords.checked, sense: $sense.checked, common: $common.checked
  });
  // 現在のタブに再変換を依頼(content script の無いページは無視)
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) browser.tabs.sendMessage(tabs[0].id, { type: "apply" }).catch(() => {});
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
document.getElementById("ver").textContent = "v" + browser.runtime.getManifest().version;
load();
