// novel.js — ブラウザで遊ぶノベルゲームのまね。セリフを一字づつの要素で出し、名前の欄・選択肢・履歴を持つ。
//   同じことを、見えている画面と、文書の外の控え(twin。拡張機能が触らない)の両方にする。twin の HTML を新しい頁で変換した字が、画面の字の期待になる。
//   画面の HTML を取っておいて入れ直す(セーブとロード。取っておくのは、変換した後の字になる)こともする。
const LINES = [
  ["かおり", "おはよう。きょうは早いんだね。"],
  ["", "そう言うと、彼女は笑って、窓のほうへ歩いて行った。"],
  ["いのうえ", "もう帰ろうと思う。ちょっと待っていてくれないか？"],
  ["かおり", "そうでしょう。だから、言ったじゃない！"],
  ["", "川の向こうで、<ruby>蝶<rt>ちょう</rt></ruby>が飛んでいるように見えた。"],
];
const PICKS = ["いっしょに帰ろう", "もう少しここにいる", "何も言わない"];
const chars = (html) => html.match(/<ruby>.*?<\/ruby>|./gu).map((c) => c.startsWith("<") ? c : "<span>" + c + "</span>");
const twin = document.getElementById("game").cloneNode(true), at = (g, i) => g.querySelector("#" + i);
// 字の出し方。all = 全部並べておいて、一つづつ見せる / one = 一つづつ要素を足す / data = 一つのテキストノードを伸ばす / read = 見えている字を読んで足す
const WAYS = {
  async all(p, html, ms) { p.innerHTML = chars(html).join(""); for (const e of [...p.children]) e.style.opacity = 0; for (const e of [...p.children]) { e.style.opacity = 1; await sleep(ms); } },
  async one(p, html, ms) { for (const c of chars(html)) { p.insertAdjacentHTML("beforeend", c); await sleep(ms); } },
  async data(p, html, ms) { const s = html.replace(/<rt>.*?<\/rt>|<.*?>/g, ""), t = document.createTextNode(""); p.append(t); for (let i = 1; i <= s.length; i++) { t.data = s.slice(0, i); await sleep(ms); } },
  async read(p, html, ms) { for (const c of html.replace(/<rt>.*?<\/rt>|<.*?>/g, "")) { p.textContent += c; await sleep(ms); } },
};
async function say(g, [who, html], way, ms) {
  at(g, "who").textContent = who; at(g, "msg").innerHTML = "<p></p>";
  await WAYS[way](at(g, "msg").firstChild, html, ms);
  at(g, "log").insertAdjacentHTML("beforeend", "<p><b>" + who + "</b>" + (who ? "：" : "") + "<span>" + html + "</span></p>");
}
const shot = (g) => ["who", "msg", "pick", "log"].map((i) => at(g, i)[g === twin ? "innerHTML" : "textContent"]);
const live = document.getElementById("game");
// 一つのセリフを出し終わって、変換が落ち着いた所の [画面の字, twin の HTML]
async function line(i, way = "all", ms = 15) {
  await Promise.all([live, twin].map((g) => say(g, LINES[i], way, ms)));
  for (const g of [live, twin]) at(g, "pick").innerHTML = i === LINES.length - 1 ? PICKS.map((s) => "<div>" + s + "</div>").join("") : "";
  return settle();
}
async function settle() {
  let v = "", n = 0;
  while (n < 8) { await sleep(60); const x = live.textContent; n = x === v ? n + 1 : 0; v = x; }
  return [shot(live), shot(twin)];
}
const saved = new Map();
function save() { for (const g of [live, twin]) saved.set(g, g.innerHTML); }
function load() { for (const g of [live, twin]) g.innerHTML = saved.get(g); return settle(); }
