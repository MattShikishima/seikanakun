#!/usr/bin/env node
// eval-kyuji.cjs — 旧字体への変換を、旧字旧仮名の本文から作った行(train/kyuji.py data の出力)で測る。
//   node train/eval-kyuji.cjs LINES.jsonl... [--model-js FILE] [--tau X] [--top N] [--table] [--era] [--kanji 弁予余]
//   行 {"w","m","o"}: m = 新字体・新仮名にした文、o = 底本の漢字。m を変換して、漢字ごとに o と比べる。
//   分類器を評価する時は、その著者を学習に使っていないモデルを --model-js で渡す。
//   ラベルの掃除は学習(train/kanjimodel.py)と同じ: ある字の旧字体を 2 度以上使っていない作品では、その字を数えない。
"use strict";
const fs = require("fs");
const path = require("path");
const kuromoji = require("kuromoji");
const opt = { engine: path.join(__dirname, "../src/engine"), modelJs: null, tau: undefined, top: 0, files: [], kanji: null, minOld: 2 };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--model-js") opt.modelJs = path.resolve(args[++i]);
  else if (a === "--tau") opt.tau = Number(args[++i]);
  else if (a === "--top") opt.top = +args[++i];
  else if (a === "--kanji") opt.kanji = args[++i];
  else if (a === "--no-model") opt.noModel = true;
  else if (a === "--era") opt.era = true;              // 昔の本に多い字体(設定「昔の本に多い綴りを優先する」)で測る
  else if (a === "--table") opt.table = true;          // 表の字の食い違いも一覧に出す
  else opt.files.push(a);
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js", "kyuji-table.js"]) require(path.join(opt.engine, f));
if (!opt.noModel) require(opt.modelJs || path.join(opt.engine, "kyuji-model.js"));
require(path.join(opt.engine, "kyuji.js"));
const olds = new Map(); // 新字体 → 旧字体の集合
for (let i = 0; i + 1 < SK.KYUJI.one.length; i += 2) olds.set(SK.KYUJI.one[i], new Set([SK.KYUJI.one[i + 1]]));
if (opt.era) for (let i = 0; i + 1 < SK.KYUJI.era.length; i += 2) olds.get(SK.KYUJI.era[i]).add(SK.KYUJI.era[i + 1]);
for (const [n, v] of Object.entries(SK.KYUJI.multi)) olds.set(n, new Set(v));
const special = new Set(opt.kanji ? [...opt.kanji] : [...Object.keys(SK.KYUJI.multi), ...Object.keys((SK.KYUJI_MODEL || {}).cls || {})]);

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build((err, tok) => {
  if (err) throw err;
  const lines = [];
  for (const f of opt.files) for (const l of fs.readFileSync(f, "utf8").split("\n")) if (l) lines.push(JSON.parse(l));
  // 作品ごとに、字ごとの旧字体の使用数
  const uses = new Map();
  for (const d of lines) {
    for (let i = 0; i < d.m.length; i++) {
      const c = d.m[i];
      if (olds.has(c) && d.o[i] !== c) { const k = d.w + c; uses.set(k, (uses.get(k) || 0) + 1); }
    }
  }
  const st = new Map(); // 字 → {ok, bad, kept, miss}
  const get = (c) => { if (!st.has(c)) st.set(c, { ok: 0, bad: 0, kept: 0, miss: 0 }); return st.get(c); };
  const wrong = new Map();
  for (const d of lines) {
    const m = d.m, pieces = SK.analyze(m, tok, true, false);
    const pos = new Array(m.length).fill(null);
    for (const p of pieces) p.conv = m.slice(p.start, p.start + p.L);    // 仮名は変えず、漢字だけを見る
    SK.kyujiApply(m, pieces, opt.tau || 0, opt.era);
    const out = pieces.map((p) => p.conv).join("");
    if (out.length !== m.length) continue;
    for (let i = 0; i < m.length; i++) {
      const c = m[i];
      if (!olds.has(c) || (uses.get(d.w + c) || 0) < opt.minOld) continue;
      const s = get(c), o = d.o[i], g = out[i];
      if (g === c) { if (o === c) s.kept++; else s.miss++; }
      else if (g === o) s.ok++;
      else if (!special.has(c) && o !== c) s.ok++;       // 表の字: 底本が別の異体(鬪・寳・劔)なのは誤りに数えない
      else {
        s.bad++;
        if (special.has(c) || opt.table) { const k = `${m.slice(Math.max(0, i - 6), i)}【${c}→${g} 底本 ${o}】${m.slice(i + 1, i + 7)}`; wrong.set(k, (wrong.get(k) || 0) + 1); }
      }
    }
  }
  const row = (name, s) => console.log(`${name}  変えた ${s.ok + s.bad}(正 ${s.ok} / 誤 ${s.bad}、正しさ ${(100 * s.ok / Math.max(1, s.ok + s.bad)).toFixed(2)}%)  変えなかった ${s.kept + s.miss}(うち底本は旧字体 ${s.miss})`);
  const tot = { ok: 0, bad: 0, kept: 0, miss: 0 }, rest = [];
  for (const [c, s] of st) {
    if (special.has(c)) row(c, s);
    else { for (const k in tot) tot[k] += s[k]; rest.push([c, s]); }
  }
  row(`表の字(${rest.length} 字)`, tot);
  rest.sort((a, b) => b[1].bad - a[1].bad);
  console.log("  表の字で底本と違うことの多いもの: " + rest.slice(0, 25).filter((r) => r[1].bad).map(([c, s]) => `${c} ${s.bad}/${s.ok + s.bad}`).join("  "));
  for (const [k, n] of [...wrong.entries()].sort((a, b) => b[1] - a[1]).slice(0, opt.top)) console.log("  ", n, k);
});
