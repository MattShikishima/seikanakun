#!/usr/bin/env node
// eval-kana.cjs — 漢字の語を 1 つ仮名書きにした行(train/synth.py --kana-all の出力に addengine.cjs を通したもの)で、
// その語がどう変換されるかを数える。調整用の作品(aozora/pairs/dev)から作った行で使う。
//   node train/eval-kana.cjs LINES.jsonl [--model [しきい値]] [--model-js FILE] [--over X] [--unc X] [--top N] [--max N]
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
  else if (a === "--over") opt.co.over = Number(args[++i]);
  else if (a === "--unc") opt.co.unc = Number(args[++i]);
  else if (a === "--back") opt.co.back = Number(args[++i]);
  else if (a === "--gap") opt.co.gap = Number(args[++i]);
  else if (a === "--top") opt.top = +args[++i];
  else if (a === "--max") opt.max = +args[++i];
  else opt.file = a;
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js"]) require(path.join(opt.engine, f));
if (opt.model) { require(opt.modelJs || path.join(opt.engine, "context-model.js")); require(path.join(opt.engine, "context.js")); }
if (Object.keys(opt.co).length) SK.CONTEXT_OPTS = opt.co;
const NA = "\u0001", LC = "\u0002";
const norm = (s) => SK.fullSizeKana(s);

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build(async (err, tok) => {
  if (err) throw err;
  const cnt = { 正: 0, 残: 0, 誤: 0, 保: 0 }, wrong = new Map();
  let n = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(opt.file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const d = JSON.parse(line);
    if (opt.max && n >= opt.max) break;
    n++;
    const pieces = SK.analyze(d.r, tok, true, opt.model);
    const out = new Array(d.r.length).fill("?");
    for (const p of pieces) { const c = norm(p.conv); if (c.length === p.L) for (let k = 0; k < p.L; k++) out[p.start + k] = c[k]; }
    let a = -1, b = -1;
    for (let i = 0; i < d.g.length; i++) if (d.g[i] !== NA) { if (a < 0) a = i; b = i + 1; }
    if (a < 0) continue;
    let tgt = "", lc = false;
    for (let i = a; i < b; i++) { if (d.g[i] === LC) { lc = true; tgt += d.m[i]; } else tgt += d.g[i]; }
    const mod = d.m.slice(a, b), got = out.slice(a, b).join("");
    const kind = got === tgt ? (tgt === mod ? "保" : "正") : got === mod ? "残" : "誤";
    cnt[kind]++;
    if (kind === "誤") { const key = mod + " → " + got + " (正しくは " + (lc ? "そのまま" : tgt) + ")"; const e = wrong.get(key) || { n: 0, ex: d.m.slice(Math.max(0, a - 8), b + 6) }; e.n++; wrong.set(key, e); }
  }
  const changed = cnt.正 + cnt.誤, should = cnt.正 + cnt.残;
  console.log(`語 ${n}: 正 ${cnt.正} / 残 ${cnt.残} / 誤 ${cnt.誤} / 保 ${cnt.保}   変えた語の正しさ ${(100 * cnt.正 / Math.max(1, changed)).toFixed(2)}%`);
  for (const [k, e] of [...wrong.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, opt.top)) console.log("  ", e.n, k, " | ", e.ex);
});
