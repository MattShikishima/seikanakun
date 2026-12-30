// convert-line.cjs — ゲームから届いた 1 つの文(改行や制御記号を含むことがある)を歴史的仮名遣いにする。
//
//   1. 文を、本文・制御記号・ルビ・改行・名札に分ける(parse)
//   2. 制御記号と折り返しの改行を外してつなげ、SK.convertRun で変換して元の位置へ戻す
//      (思\C[1]い出・思<b>い</b>出 のように、語の途中に記号があっても読める)
//   3. Shift-JIS のゲームで表示できない字を新字体に戻す(charset が "unicode" でない時)
//
//   LunaTranslator は、元の文と結果とで [...] と {...} の中身が少しでも違うと、その文の埋め込みをやめる
//   (texthook.py の __safechecktransresult)。だから {漢字/かんじ} のルビや [ruby text="かんじ"] の読みは変えられない。
//   親文字は解析の手がかりにだけ使う。
"use strict";
const { openNames } = require("./names.cjs");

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
  // \N と \P はいつも人の名前なので、人として読む(\N[1]がいる → がゐる)
  [/[\\\x1b][NP]\[\d+\]/iy, (m) => [{ type: "context", raw: m[0], base: PERSON }]],
  [/[\\\x1b]V\[\d+\]/iy, (m) => [{ type: "text", raw: m[0] }]],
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
  + `(?:[${KANJI}]+[ 　・]?)?[${KANA}・＆&？?]+(?=${CODES}(?:\\r\\n?|\\n|\\\\n|\\[r\\])?[「『][^]*[」』](?:\\s|\\[[a-z]+\\]|</?[A-Za-z#][^<>]*>|\\\\n|[\\\\\\x1b](?:[A-Za-z]+(?:\\[[^\\]]*\\])?|[.|!<>^$]))*$)`, "y");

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
  return items;
}

// ---- 改行の前後は 1 つの文か ----------------------------------------------------------
//   折り返しなら、つなげて読まないと 笑ってい|る を いる と読めない。調整用の作品を 20〜27 字で折り返して測ると、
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
//   opts.nameList: このゲームの名前 [{ name, always }](names.cjs)。見つけた所は、解析の時だけ PERSON と読み、書いてあるとおりに残す。
//   ただし、ふつうに変換しても名前が変わらず、切れ目も合っているなら、その結果を使う(そらの…はいり の そら を人と読むと、離れた語の判定まで変わる)
//   why: 配列を渡すと、変えた所の訳を入れる({ at, len, from, to, rules, p, base, word })。結果は同じ。
//   制御記号で割れた語は、同じ word の訳が 2 つ以上になる
const PERSON = "山田";
let names = null;
function nameFinder(engine) {
  if (!names || names.engine !== engine) names = { engine, ...openNames(engine) };
  return names;
}

function convertItems(items, engine, opts, why) {
  const { SK, tokenizer } = engine;
  const out = items.map((it) => it.raw);
  // segs: { item, raw, plain, keep(変えられない), at(その item の中の位置) }
  const run = (segs) => {   // true: 仮名書き和語の補正。拡張機能と同じくいつも使う
    const strings = segs.map((s) => s.plain);
    if (!why) return { res: SK.convertRun(strings, tokenizer, opts.odoriji, true, opts), marks: [] };
    const { out: res, marks } = SK.explainRun(strings, tokenizer, opts.odoriji, true, opts);
    return { res, marks };
  };
  // person: 名前を PERSON と読むか(読まない時は、書いてある字のまま読む。変えないのは同じ)
  const cut = (group, found, person) => {
    const segs = group.map((i) => ({ item: i, raw: items[i].raw, plain: plain(items[i]), keep: items[i].type === "context" }));
    if (!found.length) return segs;
    const res = [];
    let pos = 0;
    for (const s of segs) {
      const start = pos, end = pos + s.plain.length;
      pos = end;
      if (s.keep) { res.push(s); continue; }
      let p = start;
      for (const f of found) {
        const a = Math.max(start, f.at), b = Math.min(end, f.at + f.len);
        if (a >= b) continue;
        if (a > p) res.push({ item: s.item, raw: s.raw.slice(p - start, a - start), plain: s.plain.slice(p - start, a - start), keep: false });
        // 記号で割れた名前(か\C[1]おり)は、初めの切れ端だけを人の名と読む
        res.push({ item: s.item, raw: s.raw.slice(a - start, b - start), plain: !person || f.as ? s.plain.slice(a - start, b - start) : a === f.at ? PERSON : "", keep: true });
        p = b;
      }
      if (p < end) res.push({ item: s.item, raw: s.raw.slice(p - start), plain: s.plain.slice(p - start), keep: false });
    }
    return res;
  };
  let group = [];
  const flush = () => {
    if (group.some((i) => items[i].type === "text")) {
      const list = opts.nameList && opts.nameList.length, text = list ? group.map((i) => plain(items[i])).join("") : "";
      const found = list ? nameFinder(engine).find(text, opts.nameList, !items.slice(0, group[0]).some((it) => plain(it).trim())) : [];
      let segs = null, all = null;
      // ひよりいないの？・ひよりは……いる: 居る か 要る かは、その語が人だと分からないと決まらないので、PERSON と読む
      const living = (f) => /^(?:[はがも]?[…‥、 　]*)(?:い[なるたまねて]|お[らるっり])/.test(text.slice(f.at + f.len));
      if (found.length && found.every((f) => f.cut && !living(f))) {
        segs = cut(group, found, false); all = run(segs);
        if (segs.some((s, k) => s.keep && all.res[k] !== s.plain)) segs = null;
      }
      if (!segs) {
        // PERSON と読むと、同じ文にあって名前とは決められなかった名前まで形が変わることがある(ゆうきがひまりに → ゆふきが)。
        // 一覧が無くても変わらない所なら、そのまま残す(小さい仮名は必ず変わる。訳には出ない)
        const over = (a, n, f) => a < f.at + f.len && f.at < a + n, more = [];
        for (const { name } of found.length ? opts.nameList : []) if (opts.small || !/[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ]/.test(name)) for (let a = text.indexOf(name); a >= 0; a = text.indexOf(name, a + 1)) if (![...found, ...more].some((f) => over(a, name.length, f))) more.push({ at: a, name, len: name.length, as: true });
        if (more.length) {
          const { marks } = SK.explainRun([text], tokenizer, opts.odoriji, true, opts);
          found.push(...more.filter((f) => !marks.some((m) => over(m.start, m.from.length, f))));
          found.sort((a, b) => a.at - b.at);
        }
        segs = cut(group, found, true); all = run(segs);
      }
      const done = segs.map((s) => s.raw), notes = [];
      const take = (part, first, { res, marks }) => {
        part.forEach((s, k) => { if (!s.keep) done[first + k] = res[k]; });
        for (const m of marks) if (!part[m.seg].keep) notes.push({ ...m, seg: first + m.seg, word: group[0] + ":" + first + ":" + m.start });
      };
      const { res } = all;
      // 語が変えられない所にまたがって長さが変わると、そちらへ字が移って消える。その時は、そこで切って変換し直す
      const resized = (k) => k >= 0 && k < res.length && res[k].length !== segs[k].plain.length;
      const lost = segs.some((s, k) => s.keep && res[k] !== s.plain && (resized(k - 1) || resized(k) || resized(k + 1)));
      if (!lost) take(segs, 0, all);
      else for (let a = 0; a < segs.length;) {
        if (segs[a].keep) { a++; continue; }
        let b = a;
        while (b < segs.length && !segs[b].keep) b++;
        take(segs.slice(a, b), a, run(segs.slice(a, b)));
        a = b;
      }
      const at = [], size = new Map();
      segs.forEach((s, k) => {
        if (!size.has(s.item)) { size.set(s.item, 0); out[s.item] = ""; }
        at[k] = size.get(s.item);
        out[s.item] += done[k];
        size.set(s.item, at[k] + done[k].length);
      });
      if (why) for (const m of notes) why.push({ ...m, item: segs[m.seg].item, at: at[m.seg] + m.at });
    }
    group = [];
  };
  items.forEach((it, i) => {
    if (it.type === "text" || it.type === "context") group.push(i);
    else if (it.type === "reading") {
      if (opts.nameList && !/[ぁ-ゖ]$/.test(it.base) && opts.nameList.some((n) => n.name === it.raw)) return;   // 香織《かおり》。送り仮名のある 静か《しずか》 は名前ではない
      out[i] = SK.convertRuby(it.base, it.raw, tokenizer, opts.odoriji, true, { kyuji: opts.kyuji, kata: opts.kata, common: opts.common, hira: opts.hira, small: opts.small });
      if (why && out[i] !== it.raw) why.push({ item: i, at: 0, len: out[i].length, from: it.raw, to: out[i], rules: ["reading"], word: "r" + i });
    }
    else if (it.type === "label" || (it.type === "break" && !joins(items, i))) flush();
  });
  flush();
  // もとの漢字(字母)。本文だけを変え、名札・制御記号・ルビの読みは仮名のまま。残す名前も、綴りだけを残して漢字にする。1 字は 1 字のままなので、訳の位置もずれない
  if (opts.jibo) items.forEach((it, i) => { if (it.type === "text") out[i] = SK.jibo(out[i], opts.kyuji); });
  if (why) {
    const start = [];
    out.reduce((n, s, i) => { start[i] = n; return n + s.length; }, 0);
    for (const m of why) m.at += start[m.item];
    why.sort((a, b) => a.at - b.at);
  }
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
    toNew.set("辦", "弁");                             // 合辦・買辦(戦前の表記の語の表だけにある字)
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

// engine: engine.cjs の load() の結果 / opts: SK.convertRun の style と odoriji・charset("sjis" か "unicode")
// why: 配列を渡すと、変えた所の訳を入れる(サーバーの頁で見せる)。at は結果の文の中の位置
// 設定の組み合わせで、使えない物を外す。頁の名前の候補(server.cjs)も、同じ設定で調べる
function fitOpts(opts) {
  if (opts.jibo) opts = { ...opts, odoriji: false, small: false };      // 踊り字は仮名の字。小さい仮名も漢字になる
  if (opts.charset !== "unicode" && opts.odoriji) opts = { ...opts, odoriji: "short" };      // くの字点 〳〵 は Shift-JIS に無いので書き下す。ゝ・ゞ・々・ヽ はある
  return opts;
}

function convertLine(src, engine, opts, why) {
  if (!JP.test(src)) return src;
  const items = parse(src);
  opts = fitOpts(opts);
  const tries = [opts];
  if (opts.charset !== "unicode" && opts.oldwords) tries.push({ ...opts, oldwords: false });      // 新字体に戻せない字が出たら、その設定を外してやり直す(せん馬 → 騸馬)
  for (const o of tries) {
    if (why) why.length = 0;
    const all = convertItems(items, engine, o, why), out = opts.charset !== "unicode" ? fitSjis(engine.SK, src, all) : all;
    if (out === null) continue;
    if (why && out.length !== all.length) why.length = 0;   // 字の数が変わると位置が合わない(面の外の旧字体)
    else if (why && out !== all) {                           // 新字体に戻した所は、変わっていない(晩)。to は、制御記号で割れた語では語の全体
      const kept = why.map((m) => ({ ...m, to: fitSjis(engine.SK, src, m.to) || m.to })).filter((m) => m.to !== m.from);
      why.length = 0; why.push(...kept);
    }
    if (sameMarks(src, out)) return out;
    break;
  }
  if (why) why.length = 0;
  return src;
}

module.exports = { convertLine, fitOpts, nameFinder, parse, sameMarks, sjisChars, LUNA_MARKS };
