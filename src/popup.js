// popup.js — 設定の画面(入り切り・サイトごとの切り替え・書き方の組み合はせ・詳しい設定・変換の訳・「違ふ」の控へ)。変更を storage に保存し、現在のタブを再変換。
// 設定の名前と組み合はせは presets.js にある。
"use strict";

const $ = (id) => document.getElementById(id);
const KEYS = [...SCOPE_KEYS, ...STYLE_KEYS, ...FREE_KEYS];
// 保存の無い時の値。content.js の DEFAULTS と同じ(「標準」ではない。理由は background.js の FIRST)
const DEFAULTS = { enabled: true, odoriji: false, model: true, ligature: false, hentaigana: "", kyuji: false, kata: true, oldwords: false, sense: true, common: false, names: true, hira: true, small: false };
const radios = [...document.querySelectorAll("input[name=preset]")];
fillHentai($("hentaigana"));
fillOptions();
const font = seikanaFont(() => browser.runtime.sendMessage({ type: "font" }));      // 変体仮名のフォント(signfont.js)
const style = () => $("hentaigana").value;      // 変体仮名の書き方

async function load() {
  $("sample").textContent = SAMPLE; // 背景が起きるまでの間は元の文を見せておく
  const r = await browser.storage.local.get(DEFAULTS);
  for (const k of ["enabled", ...KEYS]) $(k).checked = r[k];
  $("hentaigana").value = hentaiOf(r.hentaigana);
  show();
  // どの組み合はせとも違ふ時は、何が入つてゐるか分かるやうに開いておく
  $("more").open = !presetOf((k) => $(k).checked);
}

// 今の設定に合はせて、組み合はせの印・説明・例文を直す
let shown = 0;
async function show() {
  const p = presetOf((k) => $(k).checked), n = ++shown;
  for (const r of radios) r.checked = r.value === p;
  $("presethint").textContent = hintOf((k) => $(k).checked);
  $("henhint").textContent = HENTAI[style()][1];
  { const off = idle((k) => $(k).checked); for (const k of KEYS) $(k).disabled = off.includes(k); }
  document.body.classList.toggle("off", !$("enabled").checked);
  const msg = { type: "convert", runs: [[SAMPLE]], hentaigana: style() };
  for (const k of KEYS) msg[k] = $(k).checked;
  const [res] = await Promise.all([browser.runtime.sendMessage(msg).catch(() => undefined), style() ? font.ready() : null]);
  if (n !== shown) return;                           // 古い返事は捨てる
  const s = res ? res.runs[0][0] : SAMPLE;
  $("sample").textContent = font.one($("sample"), s) ? s : font.plain(s);
  font.one($("henhint"), $("henhint").textContent);
}

async function save() {
  show();
  const v = { hentaigana: style() };
  for (const k of ["enabled", ...KEYS]) v[k] = $(k).checked;
  // 小さい仮名を残した頁と、平仮名を変へない頁は、字からは変換したと分からない。設定を戻した時を覚えておく(content.js の reinjected)
  const old = await browser.storage.local.get({ hira: true, small: false });
  if (old.small || !old.hira) v.mixed = Date.now();
  await browser.storage.local.set(v);
  await toTab({ type: "apply" });
}

// 現在のタブの、全部の枠(iframe)へ送る(content script の無いページでは undefined)
async function toTab(msg, to) {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ? browser.tabs.sendMessage(tabs[0].id, msg, to).catch(() => undefined) : undefined;
}
// 尋ねる時は、一番外のページにだけ。全部の枠に尋ねると、先に答えた枠(広告など)の返事が来てしまう
const MAIN = { frameId: 0 };

// このサイトでは変換しない: サイトの名前(ホスト名)の一覧を storage に持つ。変換できないページでは欄を出さない
async function loadSite() {
  const host = await toTab({ type: "site" }, MAIN);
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

for (const x of ["enabled", ...KEYS, "hentaigana"].map($)) x.addEventListener("change", save);
for (const r of radios) r.addEventListener("change", () => {
  for (const k of STYLE_KEYS) $(k).checked = PRESETS[r.value].on.includes(k);
  save();
});
// 変換の訳を見る(explain.js)。今の頁だけの切り替へで、保存しない
async function loadExplain() {
  const on = await toTab({ type: "explaining" }, MAIN);
  if (typeof on !== "boolean") return;                    // 変換できない頁・使へないブラウザでは出さない
  const mark = (x) => { $("explain").setAttribute("aria-pressed", String(x)); $("explain").textContent = x ? "訳を見るのをやめる" : "変換の訳を見る"; };
  let now = on; mark(now); $("explain").hidden = false;
  $("explain").addEventListener("click", async () => { now = !now; await toTab({ type: "explain", on: now }); mark(now); if (now) window.close(); });
}
// 訳の札で「違ふ」を付けた所の控へ(このブラウザの中だけ)。写す = 1 行に 1 つ: 元の文 / 変へた後 / 規則 / 版
async function loadNotes() {
  const { wrong } = await browser.storage.local.get({ wrong: [] });
  $("notes").hidden = !wrong.length;
  $("notecount").textContent = "「違ふ」の控へ " + wrong.length + " 件";
}
$("notecopy").addEventListener("click", async () => {
  const { wrong } = await browser.storage.local.get({ wrong: [] });
  await navigator.clipboard.writeText(wrong.map((w) => [w.s.replace(/\s+/g, " "), "→" + w.to, w.rules, "v" + w.v].join("\t")).join("\n") + "\n");
  $("notecopy").textContent = "写しました";
});
let sure = false;
$("noteclear").addEventListener("click", async () => {
  if (!sure) { sure = true; $("noteclear").textContent = "本当に消す"; return; }
  await browser.storage.local.remove("wrong"); sure = false; $("noteclear").textContent = "消す"; loadNotes();
});

$("ver").textContent = "v" + browser.runtime.getManifest().version;
// 取り込んだモデルの名前(modelstore.js)。画面は別のタブで開く(ファイルを選ぶ窓が出ると、この窓は閉ぢてしまふ)
seikanaStore.get().then((m) => { if (m) $("models").textContent = "モデル: " + m.name; }).catch(() => {});
load();
loadSite();
loadExplain();
loadNotes();
