// presets.js — 設定の一覧と「書き方」の組み合はせ。拡張機能の設定画面(popup.js)とウェブ版(web/app.js)の両方が読む。
//   組み合はせが決めるのは見た目の設定(STYLE_KEYS)だけ。どの語まで直すか(SCOPE_KEYS)には触らない。
//   合略仮名はどれにも入れない。こと → 𛄣 は Unicode 18 の新しい字で、表示できるフォントがまだほとんど無い。
//   どれを選んだかは保存せず、今の設定と同じ組み合はせを探して示す(どれとも違へば「自分で選んだ設定」)。
"use strict";
const SCOPE_KEYS = ["fallback", "model", "names", "sense"];
const STYLE_KEYS = ["kata", "kyuji", "oldwords", "common", "odoriji", "ligature", "hentaigana"];
const PRESETS = {
  kana: { on: [], hint: "仮名遣ひだけを直します（漢字と片仮名は今のまま）" },
  standard: { on: ["kata"], hint: "片仮名も戦前の書き方にします（漢字は今のまま）" },
  prewar: { on: ["kata", "kyuji", "oldwords", "common", "odoriji"], hint: "旧字体と踊り字を使ひ、語の書き方と綴りも戦前の本に近づけます" },
  meiji: { on: ["kata", "kyuji", "oldwords", "common", "odoriji", "hentaigana"], hint: "さらに助詞の は・に を変体仮名で書きます。対応フォント（Noto Serif Hentaigana 等）が要ります" }
};
const CUSTOM_HINT = "自分で選んだ設定です";
// 設定の効き目を見せる例文。fallback(残りは 8 語だけ)のほかは、どの設定を変へてもどこかが変はる
const SAMPLE = "台風の夜、かじで消防車が来たことをラジオで聞き、いのうえさんは約束どおり帰国し、いろいろ、ずいぶん話した。";

// get(名前) → 真偽 で今の設定を読み、同じ組み合はせの名前を返す(無ければ "")
function presetOf(get) {
  return Object.keys(PRESETS).find((p) => STYLE_KEYS.every((k) => get(k) === PRESETS[p].on.includes(k))) || "";
}
