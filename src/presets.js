// presets.js — 設定の一覧と「書き方」の組み合はせ。拡張機能の設定画面(popup.js)とウェブ版(web/app.js)の両方が読む。
//   組み合はせが決めるのは見た目の設定(STYLE_KEYS)だけ。平仮名をどこまで直すか(SCOPE_KEYS)と、どの書き方とも組み合はせられる物(FREE_KEYS。小さい仮名を使ふ)には触らない。
//   hira(平仮名を歴史的仮名遣ひにする)を切ると、SCOPE_KEYS は働かない(idle)。
//   合略仮名はどれにも入れない。こと → 𛄣 は Unicode 18 の新しい字で、表示できるフォントがまだほとんど無い。
//   どれを選んだかは保存せず、今の設定と同じ組み合はせを探して示す(どれとも違へば「自分で選んだ設定」)。
//   standard は、初めて入れた時に background.js(FIRST)が保存する。保存の無い時の値(content.js・popup.js の DEFAULTS)は、0.13 までの既定と同じ kana(理由は background.js)。
"use strict";
const SCOPE_KEYS = ["model", "names", "sense"];
const STYLE_KEYS = ["hira", "kata", "kyuji", "oldwords", "common", "odoriji", "ligature"];
const FREE_KEYS = ["small"];
const PRESETS = {
  kanji: { on: ["kyuji", "oldwords"], hint: "漢字だけを旧字体にし、戦後に書き換へた語を元に戻します（颱風・綜合）。仮名は今のままです" },
  kana: { on: ["hira", "kata"], hint: "仮名だけを直します。漢字は今のまま、片仮名は戦前の書き方（ラヂオ）です" },
  standard: { on: ["hira", "kata", "kyuji", "oldwords"], hint: "漢字も旧字体にし、戦後に書き換へた語を元に戻します（颱風・綜合）。綴りと字体は、今の国語辞典に従ひます" },
  prewar: { on: ["hira", "kata", "kyuji", "oldwords", "common", "odoriji"], hint: "さらに踊り字を使ひ、綴りと字体も、辞書より昔の本に多い方にします（ずゐぶん・並）" }
};
// 詳しい設定の欄: 名前 → [名前, 例, 説明("" なら無し)]。並びは画面の順。拡張機能・ウェブ版・LunaTranslator の頁(luna/server.cjs)が、どれもここから作る。
//   例は、その設定だけで変はる物にする(npm test が、入れた時と切つた時をくらべる)
const OPTIONS = {
  model: ["辞書に無い語も推定で直す", "生い茂る→生ひ茂る", "変換用の辞書に無い語の綴りを推し量り、確かな時だけ直します。切ると、直らない語が増えます"],
  names: ["仮名で書いた名前も直す", "いのうえ→ゐのうへ", "人名・社名を今の表記で残したい時は切ります（切つても、とうきやう・たらう などは変はります）"],
  sense: ["同じ読みの語を見分ける", "こうえん→こうゑん", "仮名の「こうえん」が公園（こうゑん）か講演（かうえん）かを、文から判断します"],
  hira: ["平仮名を歴史的仮名遣ひにする", "思う→思ふ", ""],
  small: ["小さい仮名を使ふ", "とおって→とほって", "くわいしや でなく くゎいしゃ と書きます。昔の本らしさより、読みやすさを取る時に入れます"],
  kata: ["片仮名を戦前の書き方にする", "ラジオ→ラヂオ", "小さい仮名を使はない時は ニユース と書きます"],
  kyuji: ["漢字を旧字体にする", "国会→國會", "人名・地名の漢字も変はります（渡辺→渡邊）"],
  oldwords: ["戦後に書き換へた語を元に戻す", "台風→颱風", "旧字体とは別に、同音の漢字や仮名に書き換へられた語を戻します（総合→綜合・改ざん→改竄）"],
  common: ["辞書より昔の本に合はせる", "ずいぶん→ずゐぶん", "切ると、今の国語辞典が正しいとする歴史的仮名遣ひ。入れると、戦前の本に実際に多い綴りと字体です"],
  odoriji: ["繰り返しを踊り字で書く", "いろいろ→いろ〳〵", ""],
  ligature: ["「より」「こと」を一字で書く", "今より→今ゟ", "合略仮名といふ字です。「こと」の字は、まだほとんどのフォントにありません"]
};
// 欄(<label><input type="checkbox" id="名前"></label>)に、名前・例・説明(options。ウェブ版は、歴史的 → 現代 の時の欄も)を入れる。欄そのものは画面の HTML に置く(「戻る」の時に、ブラウザが印を戻せるやうに)。
// 例と説明は samp に入れる: ウェブ版の頁を、入れてある拡張機能が変換しないやうに(content.js の SKIP_TAGS)。変換すると 国会→國會 が 國會→國會 になる
function fillOptions(options = OPTIONS) {
  const el = (tag, className, textContent) => Object.assign(document.createElement(tag), { className, textContent });
  for (const [k, [name, eg, desc]] of Object.entries(options)) {
    const box = document.getElementById(k), label = box.parentElement;
    label.append(el("span", "name", name), el("samp", "eg", eg));
    if (!desc) continue;
    const note = Object.assign(el("p", "note", ""), { id: k + "-note" });
    note.append(el("samp", "", desc));
    label.after(note);
    box.setAttribute("aria-describedby", k + "-note");
  }
}
// 変体仮名は、どの書き方とも組み合はせられるので、別に選ぶ。設定 hentaigana は、書き方の名前(engine/hentai.js の表)か ""(使はない)。並びは時代の順。
// 名前(選ぶ欄)と説明(その下)。説明には、変はる字と、読みにくさを書く
const HENTAI = {
  "": ["使はない", "今と形の違ふ、昔の平仮名を使へます"],
  tosa: ["土左日記風（935 年ごろ）", "紀貫之の日記の字。か き さ す た に を がいつも変はります（𛀚𛀦𛁁𛁍𛁠𛂌𛄗）。読みにくい書き方です"],
  heian: ["平安風（11 世紀）", "高野切や手紙の字。き す た に と、語の初めでない か（𛀦𛁏𛁠𛂌𛀚）。き と に が似て、慣れが要ります"],
  kirishitan: ["キリシタン版風（1591〜93 年）", "は が読み方で二つに分かれ（𛂞 わ・𛂦 は）、か し た に り れ なども変はります。慣れが要ります"],
  edo: ["江戸風（1790〜1838 年）", "江戸の小説の字。は が読み方で二つに分かれ（𛂞 わ・𛂦 は）、か し す た な に み も などと合はせて 13 の仮名が変はります。慣れが要ります"],
  meiji: ["明治風（1887 年ごろ）", "助詞の は・ば・に、語の初めの し、初めでない か・が（𛂞・𛂌・𛁈・𛀚）。読みやすい書き方です"],
  soseki: ["漱石風（1914 年）", "夏目漱石の「心」の原稿の字。か た な だけが、いつも変はります（𛀙𛁠𛂁）。た（𛁠）が さ に似るほかは、読みやすい書き方です"]
};
// ウェブ版だけにある書き方(web/app.js)。変体仮名ではなく、出来上がつた文の平仮名を漢字にする(engine/hentai.js の SK.jibo)
const JIBO = ["もとの漢字（字母）", "平仮名を、そのもとになつた漢字で書きます。濁点は書きません。奈良時代の万葉仮名そのものではありません"];
// 選ぶ欄(<select id="hentaigana">)を作る
function fillHentai(select, extra = {}) {
  for (const [v, [name]] of [...Object.entries(HENTAI), ...Object.entries(extra)]) select.add(new Option(name, v));
}
const hentaiOf = (v) => (v === true ? "meiji" : Object.hasOwn(HENTAI, v) ? v : "");      // true: 0.13 までの「助詞を変体仮名で書く」
const CUSTOM_HINT = "自分で選んだ設定です";
const PLAIN_HINT = "平仮名だけを直します（漢字と片仮名は今のまま）"; // hira だけが入つてゐる時。0.13 までの「仮名だけ」
const NOTHING_HINT = "仮名遣ひも漢字も変へません";
// 設定の効き目を見せる例文。どの設定を変へてもどこかが変はる(npm test が確かめる)
const SAMPLE = "台風の夜、こうえんの木が倒れたことをラジオで聞き、いのうえさんはおもわず帰国し、いろいろ、ずいぶんしゃべった。";

// get(名前) → 真偽 で今の設定を読み、同じ組み合はせの名前を返す(無ければ "")
function presetOf(get) {
  return Object.keys(PRESETS).find((p) => STYLE_KEYS.every((k) => get(k) === PRESETS[p].on.includes(k))) || "";
}
function hintOf(get) {
  const p = presetOf(get);
  if (p) return PRESETS[p].hint;
  const on = STYLE_KEYS.filter(get);
  return !on.length ? NOTHING_HINT : on.length === 1 && on[0] === "hira" ? PLAIN_HINT : CUSTOM_HINT;
}
// 今の設定では働かない欄: 平仮名を変へない時の「平仮名をどこまで直すか」と、仮名を何も変へない時の「小さい仮名を使ふ」
const idle = (get) => (get("hira") ? [] : [...SCOPE_KEYS, ...(get("kata") ? [] : FREE_KEYS)]);
