// convert-line.cjs — ゲームから届いた 1 つの文(改行や制御記号を含むことがある)を歴史的仮名遣いにする。
//
//   1. 文を、本文・制御記号・ルビ・改行・名札に分ける(parse)
//   2. 制御記号と折り返しの改行を外してつなげ、SK.convertRun で変換して元の位置へ戻す
//      (思\C[1]い出・思<b>い</b>出 のように、語の途中に記号があっても読める)
//   3. Shift-JIS のゲームで表示できない字を新字体に戻す(charset: "sjis")
//
//   LunaTranslator は、元の文と結果とで [...] と {...} の中身が少しでも違うと、その文の埋め込みをやめる
//   (texthook.py の __safechecktransresult)。だから {漢字/かんじ} のルビや [ruby text="かんじ"] の読みは変えられない。
//   親文字は解析の手がかりにだけ使う。
"use strict";

const KANJI = "一-鿿㐀-䶿豈-﫿々〆ヶ";
const KANA = "ぁ-ゖァ-ヺー";
const JP = new RegExp(`[${KANJI}${KANA}]`);

// LunaTranslator が見くらべる 2 つの形。ここに一致した所は 1 字も変えてはいけない
const LUNA_MARKS = [/\[[^\]]+\]/g, /\{[^\}]+\}/g];
function sameMarks(a, b) {
  return LUNA_MARKS.every((re) => {
    const x = new Set(a.match(re) || []), y = new Set(b.match(re) || []);
    return x.size === y.size && [...x].every((m) => y.has(m));
  });
}

// ---- 1. 文を分ける ------------------------------------------------------------------
//   text    本文(変換する)
//   context 変えられないが、解析の手がかりになる所。base を本文とつなげて読む({思/おも}い出 → 思い出)
//   mark    制御記号。解析では無いものとして扱う
//   reading ルビの読み。base(親文字)と突き合わせて変換する
//   break   改行。前後が 1 つの文かどうかは joins で決める
//   label   名札。変えない。前後はつなげない

// Ren'Py の文字飾り・待ち({b}・{/b}・{w=0.5})。これ以外の {name} は変数と見て、本文の側に残す
const BRACE_TAG = /^\{(?:\/.*|[^=}]*=.*|b|i|u|s|w|nw|fast|plain|rb|rt|alt|noalt|done|clear)\}$/;
// KAG のタグ([font size=20]・[l]・[resetfont])。これ以外の [name] は変数と見て、本文の側に残す
const BRACKET_TAG = /^\[(?:\/.*|(?!emb\b)[A-Za-z_]+[\s=].*|l|er|nowait|endnowait|reset\w*|end\w*)\]$/;

const RULES = [
  // 改行。続く行の字下げも一緒に取る。\n は文字どおりの円記号と n(\n[1] は RPG ツクールの名前の変数)
  [/(?:\r\n?|\n|\\n(?![A-Za-z[])|<br\s*\/?>|\[(?:r|lr|br|n)\]|\{p\})([ 　\t]*)/iy, (m) => [{ type: "break", raw: m[0], indent: m[1] !== "" }]],
  [/\[(?:p|cm|ct)\]/iy, (m) => [{ type: "label", raw: m[0] }]],
  // ルビ: {rb}漢字{/rb}{rt}かんじ{/rt}
  [/(\{rb\})([^{}]+)(\{\/rb\}\{rt\})([^{}]+)(\{\/rt\})/y, (m) => ruby(m[1], m[2], m[3], m[4], m[5])],
  // ルビ: {漢字/かんじ}・{漢字:かんじ}
  [new RegExp(`\\{([^{}/:]*[${KANJI}][^{}/:]*)[/:][^{}]*\\}`, "y"), (m) => [{ type: "context", raw: m[0], base: m[1] }]],
  // ルビ: \r[漢字,かんじ]・\rb[漢字,かんじ](RPG ツクールのプラグイン)。[] の中なので読みは変えられない
  [new RegExp(`[\\\\\\x1b](?:r|rb|ruby)\\[([^\\],]*[${KANJI}][^\\],]*),[^\\]]*\\]`, "iy"), (m) => [{ type: "context", raw: m[0], base: m[1] }]],
  // ルビ: [かんじ]漢字(読みだけが括弧の中)
  [new RegExp(`\\[[${KANA}]+(?:,\\d+)?\\](?=[${KANJI}])`, "y"), (m) => [{ type: "mark", raw: m[0] }]],
  [/\{[^}]+\}|\[[^\]]+\]/y, (m) => {
    if (BRACE_TAG.test(m[0]) || BRACKET_TAG.test(m[0])) return [{ type: "mark", raw: m[0] }];
    if (JP.test(m[0])) return [{ type: "context", raw: m[0], base: m[0].slice(1, -1).split(/[|'/:,]/)[0] }];
    return [{ type: "text", raw: m[0] }];
  }],
  // ルビ: <ruby="かんじ">漢字</ruby>・<r=かんじ>漢字</r>
  [/(<(ruby|r)=("?))([^"<>]+)(\3>)([^<>]+)(<\/\2>)/iy, (m) => [
    { type: "mark", raw: m[1] }, { type: "reading", raw: m[4], base: m[6] }, { type: "mark", raw: m[5] },
    { type: "text", raw: m[6] }, { type: "mark", raw: m[7] }]],
  // ルビ: <ruby>漢字<rt>かんじ</rt></ruby>
  [new RegExp(`(<ruby>(?:<rb>)?|<rb>|(?=[${KANJI}]+(?:</rb>)?(?:<rp>|<rt>)))([^<>]+)((?:</rb>)?(?:<rp>[^<>]*</rp>)?<rt>)([^<>]+)(</rt>(?:<rp>[^<>]*</rp>)?)`, "iy"),
    (m) => ruby(m[1], m[2], m[3], m[4], m[5])],
  // ルビ: ｜漢字《かんじ》・漢字《かんじ》。《》は強調や心の声にも使うので、中が仮名だけの時に限る
  [new RegExp(`([｜|])([^《》｜|\\n]+)(《)([${KANA}・]+)(》)`, "y"), (m) => ruby(m[1], m[2], m[3], m[4], m[5])],
  [new RegExp(`()([${KANJI}]+)(《)([${KANA}・]+)(》)`, "y"), (m) => ruby(m[1], m[2], m[3], m[4], m[5])],
  // 文字飾り: <b>・</color>・<size=20>・<#ff0000>。<3 や <俺の>・<HPが低い> は本文
  [/<\/?[A-Za-z][A-Za-z0-9_-]*(?:[\s=/][^<>]*)?>|<#[0-9A-Fa-f]+>/y, (m) => [{ type: "mark", raw: m[0] }]],
  // RPG ツクールなど: \C[1]・\FS[20]・\w500・\!。\N[1](名前)・\V[1](変数)・\P[1] は語の代わりなので本文の側に残す
  [/[\\\x1b][NVP]\[\d+\]/iy, (m) => [{ type: "text", raw: m[0] }]],
  [/[\\\x1b](?:[A-Za-z]+(?:\[[^\]]*\]|\d*)|[.|!<>^$])/y, (m) => [{ type: "mark", raw: m[0] }]],
];
function ruby(open, base, mid, reading, close) {
  return [{ type: "mark", raw: open }, { type: "text", raw: base }, { type: "mark", raw: mid }, { type: "reading", raw: reading, base }, { type: "mark", raw: close }];
}

// 名札。名前は、立ち絵や名前の欄を選ぶ鍵としてゲームが読むことがあるので変えない。行の頭(前に制御記号があってもよい)の
//   ・【かおり】、[かおり]・{かおり}(後ろが仮名の時。[おも]思い出 はルビ)、\n<かおり>(RPG ツクールの名前の欄)
//   ・文の全体が かおり「……」 の形の時の、仮名で終わる 10 字までの名前。待っている「…」・たとえば「…」 は地の文と見る
const LABELS = [
  /【[^】\n]{1,20}】/y,
  new RegExp(`(?:\\[[${KANJI}${KANA}・ 　]+\\]|\\{[${KANJI}${KANA}・ 　]+\\})(?![${KANJI}])`, "y"),
  new RegExp(`[\\\\\\x1b]n[a-z]*<[^<>\\n]*[${KANJI}${KANA}][^<>\\n]*>`, "iy")
];
const CODES = "(?:[\\\\\\x1b][A-Za-z]+\\[[^\\]]*\\]|</?[A-Za-z#][^<>]*>)*";   // 名前と括弧の間の \C[0]・</color>
const SPEAKER = new RegExp(`(?!たとえば|いわゆる|[^「『\\n]*(?:てい|って|った|んで|んだ))(?=[^「『\\n<\\\\\\x1b\\[]{1,10}${CODES}(?:\\r\\n?|\\n|\\\\n|\\[r\\])?[「『])`
  + `(?:[${KANJI}]+[ 　・]?)?[${KANA}・＆&？?]+(?=${CODES}(?:\\r\\n?|\\n|\\\\n|\\[r\\])?[「『][^]*[」』]\\s*$)`, "y");

function parse(src) {
  const items = [];
  let pos = 0, buf = "";
  const flush = () => { if (buf) { items.push({ type: "text", raw: buf }); buf = ""; } };
  const label = (re) => { re.lastIndex = pos; return re.exec(src); };
  while (pos < src.length) {
    let hit = null, make = null;
    let before = items.length - 1;
    while (before >= 0 && items[before].type === "mark") before--;
    if (!buf && (before < 0 || items[before].type === "break" || items[before].type === "label")) {
      hit = LABELS.map(label).find(Boolean) || (before < 0 && label(SPEAKER)) || null;
      make = (m) => [{ type: "label", raw: m[0] }];
    }
    for (let i = 0; i < RULES.length && !hit; i++) { const re = RULES[i][0]; re.lastIndex = pos; hit = re.exec(src); make = RULES[i][1]; }
    if (hit) { flush(); for (const it of make(hit)) if (it.raw) items.push(it); pos += hit[0].length; }
    else buf += src[pos++];
  }
  flush();
  return items.flatMap(hideSurrogates);
}

// 絵文字や 𠮷 などのサロゲート対は解析器に渡さず、句点に見せる。続けて並ぶと、kuromoji が語の長さを数え違えて
// 後ろの字を落とすため(やった😀😀！！ → やつた😀😀)
const SURROGATES = /[\ud800-\udfff]+/;
function hideSurrogates(it) {
  if (it.type === "reading") return SURROGATES.test(it.raw + it.base) ? { type: "mark", raw: it.raw } : it;
  if (it.type === "context") return { ...it, base: it.base.replace(/[\ud800-\udfff]+/g, "。") };
  if (it.type !== "text" || !SURROGATES.test(it.raw)) return it;
  return it.raw.split(/([\ud800-\udfff]+)/).filter(Boolean).map((s) => (SURROGATES.test(s) ? { type: "context", raw: s, base: "。" } : { type: "text", raw: s }));
}

// ---- 改行の前後は 1 つの文か ----------------------------------------------------------
//   折り返しなら、つなげて読まないと 笑ってい|る を いる と読めない。検証用の作品を 20〜27 字で折り返して測ると、
//   切ったままでは改行 100 か所につき 5.5 字が違ってしまう。別々の文を誤ってつなげた時に結果が変わるのは 1.4% だけなので、
//   迷ったらつなげる(句点や括弧があれば、つなげても解析器がそこで切る)。短い行(選択肢・題)の後と、新しい段落の前ではつなげない。
const SHORT_LINE = 10;
// 解析に使う字
const plain = (it) => (it.type === "text" ? it.raw : it.type === "context" ? it.base : "");
function joins(items, i) {
  let left = 0;
  for (let k = i - 1; k >= 0 && items[k].type !== "break" && items[k].type !== "label"; k--) left += plain(items[k]).length;
  if (left < SHORT_LINE) return false;
  if (!items[i].indent) return true;
  // 字下げのある行は新しい段落。括弧の中(「…⏎　…」)なら続き
  let depth = 0;
  for (let k = 0; k < i; k++) for (const c of plain(items[k])) { if ("「『（(".includes(c)) depth++; else if ("」』）)".includes(c)) depth = Math.max(0, depth - 1); }
  return depth > 0;
}

// ---- 2. 変換 --------------------------------------------------------------------------
function convertItems(items, engine, opts) {
  const { SK, tokenizer } = engine;
  const run = (strings) => SK.convertRun(strings, tokenizer, opts.odoriji, opts.fallback, opts);
  const out = items.map((it) => it.raw);
  let group = [];
  const flush = () => {
    if (group.some((i) => items[i].type === "text")) {
      const src = group.map((i) => plain(items[i]));
      const res = run(src);
      // 語が context にまたがって長さが変わると、変えられない側へ字が移って消える。その時は context で切って変換し直す
      const resized = (k) => k >= 0 && k < res.length && res[k].length !== src[k].length;
      const lost = group.some((i, k) => items[i].type === "context" && res[k] !== src[k] && (resized(k - 1) || resized(k) || resized(k + 1)));
      if (!lost) group.forEach((i, k) => { if (items[i].type === "text") out[i] = res[k]; });
      else {
        for (let a = 0; a < group.length;) {
          if (items[group[a]].type === "context") { a++; continue; }
          let b = a;
          while (b < group.length && items[group[b]].type === "text") b++;
          run(src.slice(a, b)).forEach((s, k) => { out[group[a + k]] = s; });
          a = b;
        }
      }
    }
    group = [];
  };
  items.forEach((it, i) => {
    if (it.type === "text" || it.type === "context") group.push(i);
    else if (it.type === "reading") out[i] = SK.convertRuby(it.base, it.raw, tokenizer, opts.odoriji, opts.fallback, { kyuji: opts.kyuji, kata: opts.kata, common: opts.common });
    else if (it.type === "label" || (it.type === "break" && !joins(items, i))) flush();
  });
  flush();
  return out.join("");
}

// ---- 3. Shift-JIS(Windows の cp932)で表せる字 --------------------------------------------
let sjis = null;
function sjisChars() {
  if (sjis) return sjis;
  const dec = new TextDecoder("shift_jis");
  sjis = new Set();
  for (let b = 0; b < 0x80; b++) sjis.add(String.fromCharCode(b));
  for (let b = 0xa1; b <= 0xdf; b++) sjis.add(dec.decode(Uint8Array.of(b)));
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    if (hi > 0x9f && hi < 0xe0) continue;
    for (let lo = 0x40; lo <= 0xfc; lo++) { const s = dec.decode(Uint8Array.of(hi, lo)); if (s.length === 1 && s !== "\ufffd") sjis.add(s); }
  }
  return sjis;
}
let toNew = null;   // 旧字体 → 新字体
function newForm(SK, c) {
  if (!toNew) {
    toNew = new Map();
    const { one, multi } = SK.KYUJI;
    for (let i = 0; i + 1 < one.length; i += 2) toNew.set(one[i + 1], one[i]);
    for (const n of Object.keys(multi || {})) for (const o of multi[n]) toNew.set(o, n);
  }
  return toNew.get(c);
}
// 変換で新しく入った字のうち、表せない字を新字体に戻す。元の文にあった字はゲームが表示できるので触らない。
// 戻しても表せない字が残るなら null
function fitSjis(SK, src, out) {
  const ok = sjisChars(), had = new Set(src);
  let s = "";
  for (const c of out) {
    if (ok.has(c) || had.has(c)) { s += c; continue; }
    const n = newForm(SK, c);
    if (n === undefined || !ok.has(n)) return null;
    s += n;
  }
  return s;
}

// engine: engine.cjs の load() の結果 / opts: SK.convertRun の style と odoriji・fallback・charset("sjis" か "unicode")
function convertLine(src, engine, opts) {
  if (!JP.test(src)) return src;
  const items = parse(src);
  const tries = [opts];
  if (opts.charset !== "unicode") {   // 新字体に戻せない字が出たら、その設定を外してやり直す(くの字点 〳〵、せん馬 → 騸馬)
    if (opts.odoriji) tries.push({ ...opts, odoriji: false });
    if (opts.oldwords) tries.push({ ...opts, odoriji: false, oldwords: false });
  }
  for (const o of tries) {
    let out = convertItems(items, engine, o);
    if (opts.charset !== "unicode") out = fitSjis(engine.SK, src, out);
    if (out !== null) return sameMarks(src, out) ? out : src;
  }
  return src;
}

module.exports = { convertLine, parse, sameMarks, sjisChars };
