#!/usr/bin/env node
// addengine.cjs — synth.py の出力(m=新仮名, g=旧仮名)に、規則エンジンの出力 c と kuromoji のトークン t を付ける。
//   node train/addengine.cjs IN.jsonl OUT.jsonl
// 出力の形は eval-aozora.cjs --lines と同じ(m・g・c は正規化=小書き仮名を大書きにした同じ長さの文字列)。
"use strict";
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const kuromoji = require("kuromoji");

const argv = process.argv.slice(2), ei = argv.indexOf("--engine");
const engine = ei >= 0 ? path.resolve(argv.splice(ei, 2)[1]) : path.join(__dirname, "../src/engine");
const [inPath, outPath] = argv;
if (!inPath || !outPath) { console.error("usage: addengine.cjs IN.jsonl OUT.jsonl [--engine DIR]"); process.exit(1); }
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js"]) require(path.join(engine, f));
const NA = "\u0001";
const norm = (s) => SK.fullSizeKana(s);

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build(async (err, tok) => {
  if (err) throw err;
  const out = fs.openSync(outPath, "w");
  const rl = readline.createInterface({ input: fs.createReadStream(inPath), crlfDelay: Infinity });
  let n = 0, skipped = 0;
  for await (const line of rl) {
    if (!line) continue;
    const d = JSON.parse(line);
    const pieces = SK.analyze(d.m, tok, true);
    let c = "";
    const t = [];
    for (const p of pieces) {
      const conv = norm(p.conv);
      c += conv.length === p.L ? conv : NA.repeat(p.L);
      t.push([p.start, p.t.pos + (p.t.pos_detail_1 && p.t.pos_detail_1 !== "*" ? "-" + p.t.pos_detail_1 : ""), p.t.conjugated_form || "*", p.t.basic_form && p.t.basic_form !== "*" ? p.t.basic_form : p.t.surface_form]);
    }
    const m = norm(d.m), g = norm(d.g);
    if (c.length !== m.length || g.length !== m.length) { skipped++; continue; } // kuromoji が落とした文字がある行
    fs.writeSync(out, JSON.stringify({ w: d.w, r: d.m, m, g, c, t, h: d.h }) + "\n");
    if (++n % 20000 === 0) console.log(n, "lines");
  }
  console.log("done:", n, "lines,", skipped, "skipped");
});
