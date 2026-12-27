// presets.js — 設定の一覧と「書き方」の組み合はせ。拡張機能の設定画面(popup.js)とウェブ版(web/app.js)の両方が読む。
//   組み合はせが決めるのは見た目の設定(STYLE_KEYS)だけ。どの語まで直すか(SCOPE_KEYS)には触らない。
//   合略仮名はどれにも入れない。こと → 𛄣 は Unicode 18 の新しい字で、表示できるフォントがまだほとんど無い。
//   どれを選んだかは保存せず、今の設定と同じ組み合はせを探して示す(どれとも違へば「自分で選んだ設定」)。
//   standard は、初めて入れた時に background.js(FIRST)が保存する。保存の無い時の値(content.js・popup.js の DEFAULTS)は、0.13 までの既定と同じ kana(理由は background.js)。
"use strict";
const SCOPE_KEYS = ["model", "names", "sense"];
const STYLE_KEYS = ["kata", "kyuji", "oldwords", "common", "odoriji", "ligature"];
const PRESETS = {
  kana: { on: ["kata"], hint: "仮名だけを直します。漢字は今のまま、片仮名は戦前の書き方（ラヂオ）です" },
  standard: { on: ["kata", "kyuji", "oldwords"], hint: "漢字も旧字体にし、戦後に替はつた語を戻します（颱風・綜合）。綴りと字体は国語辞典に従ひます" },
  prewar: { on: ["kata", "kyuji", "oldwords", "common", "odoriji"], hint: "さらに踊り字を使ひ、綴りと字体も、辞書より昔の本に多い方にします（ずゐぶん・並）" }
};
// 変体仮名は、どの書き方とも組み合はせられるので、別に選ぶ。設定 hentaigana は、書き方の名前(engine/hentai.js の表)か ""(使はない)
const HENTAI = {
  "": "今と形の違ふ、明治の本の平仮名です",
  meiji: "助詞の は・ば・に、語の初めの し、初めでない か・が（𛂞・𛂌・𛁈・𛀚）"
};
const hentaiOf = (v) => (v === true ? "meiji" : Object.hasOwn(HENTAI, v) ? v : "");      // true: 0.13 までの「助詞を変体仮名で書く」
const CUSTOM_HINT = "自分で選んだ設定です";
const PLAIN_HINT = "平仮名だけを直します（漢字と片仮名は今のまま）"; // 一つも入つてゐない時。0.13 までの「仮名だけ」
// 設定の効き目を見せる例文。どの設定を変へてもどこかが変はる(npm test が確かめる)
const SAMPLE = "台風の夜、こうえんの木が倒れたことをラジオで聞き、いのうえさんは約束どおり帰国し、いろいろ、ずいぶん話した。";

// get(名前) → 真偽 で今の設定を読み、同じ組み合はせの名前を返す(無ければ "")
function presetOf(get) {
  return Object.keys(PRESETS).find((p) => STYLE_KEYS.every((k) => get(k) === PRESETS[p].on.includes(k))) || "";
}
function hintOf(get) {
  const p = presetOf(get);
  return p ? PRESETS[p].hint : STYLE_KEYS.some(get) ? CUSTOM_HINT : PLAIN_HINT;
}
