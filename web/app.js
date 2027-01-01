// app.js — ウェブ版の画面。変換は worker.js(拡張機能と同じエンジン)が行う。
"use strict";
const $ = (id) => document.getElementById(id);
const input = $("input"), output = $("output"), button = $("convert"), status = $("status");
// 版の番号(index.html の ?0.16.0)を、フォント・worker・エンジンの番地にも付ける。付けないと、更新の後に、ブラウザが取っておいた前の版のファイルと混ざる
const VER = new URL(document.currentScript.src).search;
// 変体仮名のフォント(src/signfont.js)
const font = seikanaFont(() => Promise.all([["1 599", "medium", false], ["600 1000", "black"], ["1 599", "semibold", true]].map(async ([weight, name, gothic]) => {
  const r = await fetch(`src/fonts/hentaigana-${name}.woff2${VER}`);
  if (!r.ok) throw new Error(r.status);
  return [weight, await r.arrayBuffer(), gothic];
})), { MARK: "data-seikana-web" });
const OPTS = [...SCOPE_KEYS, ...STYLE_KEYS, ...FREE_KEYS]; // 設定の名前と書き方の組み合はせは src/presets.js

const worker = new Worker("web/worker.js" + VER);
// 版数は拡張機能と同じ manifest.json から取る
fetch("manifest.json").then((r) => r.json()).then((m) => { $("ver").textContent = "v" + m.version; }).catch(() => {});
let seq = 0, failed = false;
// 辞書が読めなかった時の注意書き(変換後も出しておく)
const note = () => !failed ? "" : "辞書を読み込めませんでした。" + (way() === "modern" ? "ゐ・ゑと旧字体だけを直します。" : "簡易変換（辞書の最長一致のみ）で動きます。");

worker.onmessage = (e) => {
  const m = e.data;
  if ("ready" in m) { // 辞書の読み込みが済んだ(失敗時は簡易変換で動く)
    if (!m.ready) {
      failed = true;
      console.error("[正仮名くん]", m.error);
    }
    status.textContent = note();
    button.disabled = false;
    return;
  }
  if (m.id !== seq) return; // 古い要求の結果は捨てる
  if (m.error) {
    console.error("[正仮名くん]", m.error);
    status.textContent = "変換できませんでした。ページを読み込み直してください。";
    button.disabled = false;
    return;
  }
  font.one(output, m.out);                            // 字の出るフォントが無くても、写せるやうに字はそのまま出す
  output.value = m.jibo || m.out;
  read(m.out, m.jibo);
  status.textContent = note();
  button.disabled = false;
};
worker.onerror = (e) => {
  status.textContent = "変換エンジンを起動できませんでした。";
  console.error("[正仮名くん]", e.message);
};

// もとの漢字の文に、読み仮名を添へて見せる(欄の中にはルビが書けないので、下に別に出す)。kana と kanji は一字づつ合ふ
function read(kana, kanji) {
  $("reading").hidden = !kanji;
  const lines = [];
  for (let at = 0; kanji && at <= kanji.length;) {
    const to = kanji.indexOf("\n", at), end = to < 0 ? kanji.length : to, div = document.createElement("div");
    for (let i = at, j; i < end; i = j) {
      const same = kanji[i] === kana[i];
      for (j = i; j < end && (kanji[j] === kana[j]) === same; j++);
      if (same) { div.append(kanji.slice(i, j)); continue; }
      const ruby = document.createElement("ruby");
      for (let k = i; k < j; k++) { const rt = document.createElement("rt"); rt.textContent = kana[k]; ruby.append(kanji[k], rt); }
      div.append(ruby);
    }
    lines.push(div); at = end + 1;
  }
  $("ruby").replaceChildren(...lines);
}

// 変換の向き。歴史的 → 現代 の時は、書き方の設定を隠し、漢字の欄だけを出す
const WAYS = {
  hist: { labels: ["現代仮名遣い", "歴史的仮名遣ひ"], lead: $("lead").textContent, sample: input.defaultValue },
  modern: { labels: ["歴史的仮名遣ひ", "現代仮名遣い"], lead: "歴史的仮名遣ひの文を、今の仮名遣ひに直します。踊り字（こゝろ）と変体仮名も、普通の仮名にします。言葉と文法は変へません。", sample: "けふは良い天氣だつたので、友達と一緒に近くの川へ遊びに行つた。" }
};
const ways = [...document.querySelectorAll("input[name=way]")];
const way = () => ways.find((w) => w.checked).value;

function convert() {
  const msg = way() === "modern" ? { id: ++seq, text: input.value, modern: true, kanji: $("newkanji").checked } : { id: ++seq, text: input.value, hentaigana: style() };
  if (!msg.modern) for (const k of OPTS) msg[k] = $(k).checked;
  button.disabled = true;
  status.textContent = "変換中…";
  worker.postMessage(msg);
}

button.addEventListener("click", convert);
// 今の設定に合わせて、組み合わせの印と説明を直す
const radios = [...document.querySelectorAll("input[name=preset]")];
fillHentai($("hentaigana"), { jibo: JIBO });
fillOptions();
fillOptions({ newkanji: ["漢字も今の字にする", "國會→国会", "戦後に書き換へた語も、今の形にします（颱風→台風・聯合→連合）"] });
const style = () => $("hentaigana").value;      // 変体仮名の書き方
function show() {
  const to = WAYS[way()];
  $("tohist").hidden = way() === "modern"; $("tomodern").hidden = !$("tohist").hidden;
  $("lead").textContent = to.lead;
  ["inputlabel", "outputlabel"].forEach((x, i) => { $(x).textContent = to.labels[i]; });
  if (Object.values(WAYS).some((w) => w !== to && w.sample === input.value)) input.value = to.sample;      // 例文のままなら、その向きの例文に(書いた文には触らない)
  const p = presetOf((k) => $(k).checked);
  for (const r of radios) r.checked = r.value === p;
  $("presethint").textContent = hintOf((k) => $(k).checked);
  $("henhint").textContent = (HENTAI[style()] || JIBO)[1];
  { const off = idle((k) => $(k).checked); for (const k of OPTS) $(k).disabled = off.includes(k) || (k === "small" && style() === "jibo"); }
  if (HENTAI[style()] && style()) font.ready().then(() => { font.one($("henhint"), $("henhint").textContent); if (output.value) font.one(output, output.value); });
}
// 設定を変えたら、変換済みか変換中の時だけ出力を作り直す
function changed() { show(); if (seq || output.value) convert(); }
for (const x of [...OPTS, "hentaigana", "newkanji"].map($).concat(ways)) x.addEventListener("change", changed);
for (const r of radios) r.addEventListener("change", () => {
  for (const k of STYLE_KEYS) $(k).checked = PRESETS[r.value].on.includes(k);
  changed();
});
if (location.hash === "#modern") ways[1].checked = true;      // README などから、向きを決めて開く
// 向きを変えたら # も合わせる(読み直した時に、選んだ向きのまま開く)。開いてある頁の # を変えた時も、「戻る」で # が消えた時も、向きを合わせる
for (const w of ways) w.addEventListener("change", () => history.replaceState(null, "", way() === "modern" ? "#modern" : location.pathname + location.search));
addEventListener("hashchange", () => { const to = { "#modern": "modern", "": "hist" }[location.hash]; if (to && way() !== to) ways.find((w) => w.value === to).click(); });
show();
window.addEventListener("pageshow", show);            // Chrome は、捨てたタブや「戻る」で、この後に欄の印を戻す
