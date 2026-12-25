#!/usr/bin/env node
// eval-kana.cjs — 漢字の語を 1 つ仮名書きにした行(train/synth.py --kana-all の出力に addengine.cjs を通したもの)で、
// その語がどう変換されるかを数える。調整用の作品(aozora/pairs/dev)から作った行で使う。
//   node train/eval-kana.cjs LINES [--engine DIR] [--model [しきい値]] [--model-js FILE] [--sense] [--names] [--over X] [--unc X] [--top N] [--max N] [--part I/N]
//   LINES は、上の出力(.jsonl)か、そこから要る所だけを抜いた data/kana-words.jsonl.gz(1 行 = [文, 語の始まる位置, 1 字ずつの正解, 長さの変わる語の正解])。
//   --pack OUT.jsonl.gz は、採点せずに LINES をその小さい形にして書く
//   --part 0/3 は 3 つに分けた 1 つ目だけ(並べて走らせる時。npm run accuracy)
//   正 = 期待どおりに変えた / 残 = 変えるべき語を変えなかった / 誤 = 違う形にした / 保 = 変えない語を変えなかった
"use strict";
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const kuromoji = require("kuromoji");
const opt = { engine: path.join(__dirname, "../src/engine"), model: false, modelJs: null, top: 0, max: 0, file: null, co: {} };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--engine") opt.engine = path.resolve(args[++i]);
  else if (a === "--model") opt.model = /^[0-9.]+$/.test(args[i + 1] || "") ? Number(args[++i]) : true;
  else if (a === "--model-js") opt.modelJs = path.resolve(args[++i]);
  else if (a === "--lc-keep") opt.lcKeep = true;
  else if (a === "--sense") opt.sense = true;                           // 仮名で書いた語の見分け(sense.js)
  else if (a === "--sense-js") opt.senseJs = path.resolve(args[++i]);   // 別の重みファイルで試す
  else if (a === "--sense-tau") opt.senseTau = Number(args[++i]);
  else if (a === "--sense-keep") opt.senseKeep = Number(args[++i]);
  else if (a === "--sense-opt") opt.senseOpt = JSON.parse(args[++i]);      // sense.js の opts をそのまま渡す(試し用)
  else if (a === "--sense-nolen") opt.senseNoLen = true;                // 長さの変わる綴りは使わない(字ごとの採点のため)
  else if (a === "--common") opt.common = true;                         // 昔の本に多い綴りを優先する設定(common-table.js)
  else if (a === "--names") opt.names = true;                           // 名前も変える設定(names.js。拡張機能では既定でオン)
  else if (a === "--over") opt.co.over = Number(args[++i]);
  else if (a === "--unc") opt.co.unc = Number(args[++i]);
  else if (a === "--back") opt.co.back = Number(args[++i]);
  else if (a === "--gap") opt.co.gap = Number(args[++i]);
  else if (a === "--top") opt.top = +args[++i];
  else if (a === "--max") opt.max = +args[++i];
  else if (a === "--pack") opt.pack = args[++i];
  else if (a === "--part") opt.part = args[++i].split("/").map(Number);
  else opt.file = a;
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js"]) require(path.join(opt.engine, f));
for (const f of ["ruby-table.js", "ruby.js", "common-table.js", "names-table.js", "names.js"]) if (fs.existsSync(path.join(opt.engine, f))) require(path.join(opt.engine, f));   // 括弧の中の読みと、昔の本に多い綴り
if (opt.model) { require(opt.modelJs || path.join(opt.engine, "context-model.js")); require(path.join(opt.engine, "context.js")); }
if (opt.sense) {
  // 重みは engine/sense-model.json・.bin。--sense-js に .js のファイル(export OUT.js)か、.json・.bin の頭の名前を渡せば別の重みで試せる
  require(path.join(opt.engine, "sense.js"));
  if (opt.senseJs && opt.senseJs.endsWith(".js")) require(opt.senseJs); else SK.senseLoadFiles(opt.senseJs || path.join(opt.engine, "sense-model"));
  opt.sense = Object.assign({ noLen: !!opt.senseNoLen }, opt.senseOpt || {});
  if (opt.senseTau !== undefined) opt.sense.tau = opt.senseTau;
  if (opt.senseKeep !== undefined) opt.sense.keep = opt.senseKeep;
}
if (Object.keys(opt.co).length) SK.CONTEXT_OPTS = opt.co;
const NA = "\u0001", LC = "\u0002";
const norm = (s) => SK.fullSizeKana(s);

if (opt.pack) {
  const rows = fs.readFileSync(opt.file, "utf8").split("\n").filter(Boolean).map((l) => {
    const d = JSON.parse(l), a = [...d.g].findIndex((c) => c !== NA), g = d.g.slice(a, d.g.lastIndexOf(d.g.replaceAll(NA, "").slice(-1)) + 1);
    if (a < 0 || g.includes(NA) || d.m !== SK.fullSizeKana(d.r)) throw new Error("この形にできない行: " + d.m);
    return JSON.stringify(d.h ? [d.r, a, g, d.h] : [d.r, a, g]);
  });
  fs.writeFileSync(opt.pack, require("zlib").gzipSync(rows.join("\n") + "\n", { level: 9 })); console.log(rows.length, "行 →", opt.pack); process.exit(0);
}

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build(async (err, tok) => {
  if (err) throw err;
  const cnt = { 正: 0, 残: 0, 誤: 0, 保: 0 }, wrong = new Map();
  let n = 0, no = 0;
  const raw = fs.createReadStream(opt.file), rl = readline.createInterface({ input: opt.file.endsWith(".gz") ? raw.pipe(require("zlib").createGunzip()) : raw, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || (opt.part && no++ % opt.part[1] !== opt.part[0])) continue;
    let d = JSON.parse(line);
    if (Array.isArray(d)) d = { r: d[0], m: SK.fullSizeKana(d[0]), g: NA.repeat(d[1]) + d[2] + NA.repeat(d[0].length - d[1] - d[2].length), h: d[3] };
    if (opt.max && n >= opt.max) break;
    n++;
    const pieces = SK.analyze(d.r, tok, true, opt.model, opt.sense, opt.common, opt.names);
    // 位置ごとの出力。長さの変わる置き換え(SK.spanReplace)は、置き換えた綴りをその最初の字の位置に置く
    const out = new Array(d.r.length).fill("?");
    for (const p of pieces) {
      const c = norm(p.conv);
      if (!p.span && c.length === p.L) { for (let k = 0; k < p.L; k++) out[p.start + k] = c[k]; continue; }
      const head = p.span ? p.head || 0 : 0, tail = p.span ? p.tail || 0 : 0;
      for (let k = 0; k < p.L; k++) out[p.start + k] = "";
      for (let k = 0; k < head; k++) out[p.start + k] = c[k];
      for (let k = 0; k < tail; k++) out[p.start + p.L - tail + k] = c[c.length - tail + k];
      if (head + tail < p.L) out[p.start + head] = c.slice(head, c.length - tail);
    }
    let a = -1, b = -1;
    for (let i = 0; i < d.g.length; i++) if (d.g[i] !== NA) { if (a < 0) a = i; b = i + 1; }
    if (a < 0) continue;
    let tgt = "", lc = false;
    for (let i = a; i < b; i++) { if (d.g[i] === LC) { lc = true; tgt += d.m[i]; } else tgt += d.g[i]; }
    // 長さの変わる語(がっこう → がくかう): 歴史的仮名 h があればそれが正解(0.10.0)。--lc-keep なら 0.9.0 までと同じく「そのまま」が正解
    if (lc && d.h && !opt.lcKeep) { tgt = norm(d.h); lc = false; }
    const mod = d.m.slice(a, b), got = out.slice(a, b).join("");
    const kind = got === tgt ? (tgt === mod ? "保" : "正") : got === mod ? "残" : "誤";
    cnt[kind]++;
    if (kind === "誤") { const key = mod + " → " + got + " (正しくは " + (lc ? "そのまま" : tgt) + ")"; const e = wrong.get(key) || { n: 0, ex: d.m.slice(Math.max(0, a - 8), b + 6) }; e.n++; wrong.set(key, e); }
  }
  const changed = cnt.正 + cnt.誤, should = cnt.正 + cnt.残;
  console.log(`語 ${n}: 正 ${cnt.正} / 残 ${cnt.残} / 誤 ${cnt.誤} / 保 ${cnt.保}   変えた語の正しさ ${(100 * cnt.正 / Math.max(1, changed)).toFixed(2)}%`);
  for (const [k, e] of [...wrong.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, opt.top)) console.log("  ", e.n, k, " | ", e.ex);
});
