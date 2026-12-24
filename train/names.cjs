#!/usr/bin/env node
// names.cjs — 仮名で書いた名前の綴りの表(src/engine/names-table.js)を作る。
//   node train/names.cjs src/engine/names-table.js [--show 名前 …]
//   node train/names.cjs --ipadic OUT.json          語の見分けのモデル用の、名前の読みと語の一覧
//
// IPADIC の漢字の人名・地名の一つ一つに、ルビと同じ引き方(ruby.js: 語の表 → 字音の組み立て)で歴史的な綴りを付け、読みごとに集める。
// どの漢字で書いても同じ綴りになる読み(いのうえ → ゐのうへ・かおり → かをり)だけを表に入れる。漢字によって綴りの変わる名前
// (りょう = 亮 りやう・遼 れう、ゆうき、しょうこ)は、仮名からは決まらないので入れない。
//   ・同じ読みの漢字のうち 8 割以上が同じ綴りで、綴りの付かないものが半分以下の時に「決まる」とする
//   ・表は 姓・名・地名 を分ける(こうち = 地名 高知 かうち、姓 河内 かふち もある)。* = どれでも同じ
//   ・印 1 = その読みで綴りの違うふつうの語が IPADIC に無い(やおや は 八百屋 やほや もある)。解析器が知らずに割った並び(お|が|わ)にも使ってよい
//   ・地名は、解析器が平仮名で持っているものと、都道府県・大きな市だけ(字の名まで入れると表が大きくなるだけなので)
"use strict";
const fs = require("fs"), path = require("path"), kuromoji = require("kuromoji");
const E = path.join(__dirname, "../src/engine");
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js", "ruby-table.js", "ruby.js"]) require(path.join(E, f));
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const big = SK.fullSizeKana;

// 名前によく使う字の訓: [字, 読み, 綴り]。語の表は 1 字の訓を全部は持たないので、割って当てる
const HEAD = [["大", "おお", "おほ"], ["太", "おお", "おほ"], ["水", "みず", "みづ"], ["石", "いし", "いし"], ["川", "かわ", "かは"], ["河", "かわ", "かは"], ["井", "い", "ゐ"], ["小", "お", "を"], ["岡", "おか", "をか"],
  ["藤", "ふじ", "ふぢ"], ["上", "うえ", "うへ"], ["植", "うえ", "うゑ"], ["前", "まえ", "まへ"], ["岩", "いわ", "いは"], ["桑", "くわ", "くは"], ["青", "あお", "あを"], ["梶", "かじ", "かぢ"], ["荒", "あら", "あら"], ["新", "あら", "あら"], ["鈴", "すず", "すず"],
  ["静", "しず", "しづ"], ["直", "なお", "なほ"], ["尚", "なお", "なほ"], ["貞", "さだ", "さだ"], ["瑞", "みず", "みづ"], ["沢", "さわ", "さは"], ["澤", "さわ", "さは"], ["猪", "い", "ゐ"], ["伊", "い", "い"], ["井", "いの", "ゐの"]];
const TAIL = [["夫", "お", "を"], ["男", "お", "を"], ["雄", "お", "を"], ["郎", "ろう", "らう"], ["朗", "ろう", "らう"], ["井", "い", "ゐ"], ["川", "かわ", "かは"], ["川", "がわ", "がは"], ["河", "かわ", "かは"], ["河", "がわ", "がは"], ["原", "わら", "はら"],
  ["沢", "さわ", "さは"], ["沢", "ざわ", "ざは"], ["澤", "さわ", "さは"], ["澤", "ざわ", "ざは"], ["岡", "おか", "をか"], ["尾", "お", "を"], ["恵", "え", "ゑ"], ["絵", "え", "ゑ"], ["江", "え", "え"], ["枝", "え", "え"], ["上", "うえ", "うへ"], ["藤", "とう", "とう"], ["藤", "どう", "どう"],
  ["子", "こ", "こ"], ["美", "み", "み"], ["介", "すけ", "すけ"], ["助", "すけ", "すけ"], ["輔", "すけ", "すけ"], ["祐", "すけ", "すけ"], ["太", "た", "た"], ["也", "や", "や"], ["哉", "や", "や"], ["野", "の", "の"], ["田", "た", "た"], ["田", "だ", "だ"], ["島", "しま", "しま"], ["島", "じま", "じま"],
  ["山", "やま", "やま"], ["本", "もと", "もと"], ["崎", "さき", "さき"], ["崎", "ざき", "ざき"], ["村", "むら", "むら"], ["塚", "つか", "つか"], ["塚", "づか", "づか"], ["藤", "ふじ", "ふぢ"], ["水", "みず", "みづ"], ["津", "づ", "づ"], ["穂", "ほ", "ほ"], ["香", "か", "か"], ["奈", "な", "な"], ["代", "よ", "よ"], ["之", "ゆき", "ゆき"], ["彦", "ひこ", "ひこ"], ["樹", "き", "き"], ["紀", "き", "き"], ["衣", "い", "い"]];
const SAFE = /^[^いうえおわじずぢづっゃゅょ]*$/;        // 新旧で同じ綴りにしかならない読み
function spell(base, r) {
  if (!base) return r ? null : "";
  let h = SK.rubyHist(base, r, false, true);
  if (h) return h;
  if (SAFE.test(r)) return big(r);
  for (const [c, a, b] of TAIL) if (base.length > 1 && base.endsWith(c) && r.endsWith(a) && r.length > a.length) { h = spell(base.slice(0, -1), r.slice(0, -a.length)); if (h) return h + b; }
  for (const [c, a, b] of HEAD) if (base.length > 1 && base.startsWith(c) && r.startsWith(a) && r.length > a.length) { h = spell(base.slice(1), r.slice(a.length)); if (h) return b + h; }
  return null;
}

// 手で決めた綴り(品: 姓名地*)。null = 入れない(漢字によって変わるのに、辞書の載せ方では決まって見えるもの)
const HAND = { "みずほ": ["*", "みづほ"], "しずく": ["名", "しづく"], "なにわ": ["*", "なには"], "さなえ": ["*", "さなへ"], "なお": null, "えり": null, "さいたま": null, "おだ": null, "あおい": null, "ゆう": null, "みえ": null, "えみ": null, "あい": null, "まい": null, "るい": null, "さえ": null, "すえ": null, "あわ": null, "しず": null, "りょう": null, "じろう": null, "あいこ": null, "さかい": null,
  // 誤りさがし(0.12.0): ふつうの語や、その切れ端の方が多い
  "まさい": null, "くんえん": null, "おうすけ": null, "いちか": null, "かなん": null, "たいじ": null, "なつい": null, "いつお": null, "こうご": null, "かすがい": null, "たるい": null, "あない": null, "おかい": null, "おくい": null, "おたべ": null, "おつか": null, "なおい": null, "かみあい": null, "ばくそう": null, "ひじい": null, "まえみ": null, "ますい": null, "みつい": null, "もとい": null,
  "かおり": ["*", "かをり"], "かおる": ["*", "かをる"], "しおり": ["*", "しをり"], "こずえ": ["*", "こずゑ"], "かえで": ["*", "かへで"], "いずみ": ["*", "いづみ"], "いわき": ["*", "いはき"], "いさお": ["*", "いさを"], "とおる": ["*", "とほる"],
  "おうみ": ["*", "あふみ"], "うえの": ["*", "うへの"], "しずこ": ["*", "しづこ"], "ふじわら": ["*", "ふぢはら"], "ふじた": ["*", "ふぢた"], "ふじもと": ["*", "ふぢもと"], "ふじさわ": ["*", "ふぢさは"], "ふじむら": ["*", "ふぢむら"], "かずお": ["*", "かずを"], "ごろう": ["*", "ごらう"], "たろう": ["*", "たらう"], "ゆりえ": null, "きえ": null, "とわ": null, "ちい": null, "みい": null, "ゆきえ": null };
// 名の頭の長音の字音(幸 かう・光 くわう・公 こう、裕 ゆう・優 いう・夕 ゆふ)は漢字しだいなので、名には入れない
const VARY = /^(ゆう|こう|りょう|よう|しょう|きょう|そう|とう|どう|ちょう|じょう|ひょう|みょう|ごう|りゅう|しゅう|きゅう|じゅう)/;
const PLACES = ("とうきょう きょうと おおさか ほっかいどう あおもり いわて しずおか ふくおか おかやま おきなわ かながわ かがわ ひょうご こうべ こうち おおいた おおみや かわさき かわぐち きゅうしゅう いわき おおつ いずも いず おわり おうみ").split(" ");

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build((err, tok) => {
  if (err) throw err;
  const d = tok.token_info_dictionary, T = new Map(), known = new Set(), plain = new Map();     // plain: ふつうの語の読み → その綴り("?" = 分からない)
  for (const k of Object.keys(d.target_map)) for (const id of d.target_map[k]) {
    const f = d.getFeatures(id).split(",");
    if (f.length < 9 || !f[8]) continue;
    const [s, pos, p1, p2, p3] = f, r = hira(f[8]);
    if (p1 !== "固有名詞") { if (pos !== "記号" && pos !== "フィラー") { if (!plain.has(r)) plain.set(r, new Set()); plain.get(r).add((/^[一-鿿々]+$/.test(s) && SK.rubyHist(s, r, false, true)) || "?"); } continue; }
    if (/^[ぁ-ゖ]+$/.test(s)) { known.add(s); continue; }
    if (!/^[一-鿿々]+$/.test(s) || !/^[ぁ-ゖ]{2,}$/.test(r)) continue;
    const c = p2 === "地域" ? "地" : p2 === "人名" && p3 === "姓" ? "姓" : p2 === "人名" && p3 === "名" ? "名" : "";
    if (!c) continue;
    if (!T.has(r)) T.set(r, { 姓: new Map(), 名: new Map(), 地: new Map() });
    const m = T.get(r)[c], h = spell(s, r) || "?";
    m.set(h, (m.get(h) || 0) + 1);
  }
  // --ipadic OUT.json: 語の見分けのモデル(sensemodel.py export --ipadic)が、名前と紛れる読み・名前にしか無い綴りを知るための一覧
  const ip = process.argv.indexOf("--ipadic");
  if (ip > 0) {
    const N = {}, C = new Set(), read = new Set();
    for (const k of Object.keys(d.target_map)) for (const id of d.target_map[k]) {
      const f = d.getFeatures(id).split(",");
      if (f.length < 9 || !f[8] || f[1] === "記号") continue;
      if (f[2] !== "固有名詞") { C.add(f[0]); read.add(hira(f[8])); continue; }
      const c = f[3] === "地域" ? "地" : f[3] === "人名" && f[4] === "姓" ? "姓" : f[3] === "人名" && f[4] === "名" ? "名" : "他", r = hira(f[8]);
      ((N[r] = N[r] || {})[c] = N[r][c] || []).push(f[0]);
    }
    const set = {};
    require(path.join(E, "names-table.js"));
    for (const l of SK.NAMES.split("\n")) { const p = l.split("\t"); (set[p[0]] = set[p[0]] || []).push(p[1]); }
    fs.writeFileSync(process.argv[ip + 1], JSON.stringify({ names: N, common: [...C], read: [...read], fixed: set }));
    return;
  }
  const decide = (m) => {
    let n = 0, top = null;
    for (const [h, c] of m) if (h !== "?") { n += c; if (!top || c > m.get(top)) top = h; }
    return top && m.get(top) >= 0.8 * n && (m.get("?") || 0) <= n ? top : null;
  };
  const only = (r, h) => (!plain.has(r) || [...plain.get(r)].every((x) => x === h) ? "1" : "");
  const show = process.argv.indexOf("--show"), rows = [];
  if (show > 0) for (const w of process.argv.slice(show + 1)) console.log(w, T.has(w) ? ["姓", "名", "地"].map((c) => c + "=" + decide(T.get(w)[c]) + " " + JSON.stringify([...T.get(w)[c]])).join("  ") : "-", plain.has(w) ? "(ふつうの語もある)" : "");
  for (const [r, v] of T) {
    if (r in HAND) continue;
    const cs = ["姓", "名", "地"].filter((c) => v[c].size && (c !== "地" || known.has(r) || PLACES.includes(r)));
    const got = cs.map((c) => decide(v[c])), all = cs.length && got.every((h) => h && h === got[0]) && !(v.名.size && VARY.test(r));
    const by = new Map();
    cs.forEach((c, i) => { if (got[i] && got[i] !== big(r) && !(c === "名" && VARY.test(r))) by.set(got[i], (by.get(got[i]) || "") + c); });
    for (const [h, c] of by) rows.push([r, h, all ? "*" : c, only(r, h)]);
  }
  for (const [r, e] of Object.entries(HAND)) if (e) rows.push([r, e[1], e[0], only(r, e[1])]);
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (process.argv.includes("--known")) console.log(rows.filter((r) => known.has(r[0])).map((r) => r[0] + "→" + r[1] + (r[2] === "*" ? "" : r[2])).join(" "));
  const out = process.argv[2];
  if (out && !out.startsWith("--")) fs.writeFileSync(out,
    "// 自動生成 (train/names.cjs) — 手で編集しない。仮名で書いた名前の、どの漢字で書いても同じになる綴り: 読み TAB 綴り TAB 品(姓・名・地、* = どれでも) TAB 印\n" +
    "// 読みは IPADIC、綴りは語の表(CC BY-SA 4.0、NOTICE の 7)から。\nglobalThis.SK = globalThis.SK || {};\nglobalThis.SK.NAMES = " + JSON.stringify(rows.map((r) => r.join("\t")).join("\n")) + ";\n");
  console.log(`綴りの決まる名前 ${rows.length}(どの品でも同じ ${rows.filter((r) => r[2] === "*").length}、綴りの違うふつうの語が無い ${rows.filter((r) => r[3]).length})`);
});
