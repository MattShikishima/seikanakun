#!/usr/bin/env node
// eval-ruby.cjs — ルビの読みの変換を採点する。入力は train/rubypairs.py の表(親文字・新仮名の読み・旧仮名の読み・件数)。
//   node train/eval-ruby.cjs PAIRS.tsv [--engine DIR] [-v N]
//   「読みだけ」= 0.9.0 までの動作(読みを単独で変換)、「親文字つき」= SK.convertRuby。
//   正 = 底本どおりに変えた / 残 = 変えるべき読みを変えなかった / 誤 = 底本と違う形にした(変えない読みを変えた場合も) / 保 = 変えない読みを変えなかった
"use strict";
const fs = require("fs"), path = require("path"), kuromoji = require("kuromoji");
const args = process.argv.slice(2);
let engine = path.join(__dirname, "../src/engine"), show = 0, file = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--engine") engine = path.resolve(args[++i]);
  else if (args[i] === "-v") show = Number(args[++i]);
  else file = args[i];
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js", "ruby-table.js", "ruby.js", "common-table.js"]) { const p = path.join(engine, f); if (fs.existsSync(p)) require(p); }
kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build((err, tokenizer) => {
  if (err) throw err;
  const big = (s) => SK.fullSizeKana(s);
  const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));
  // 設定「昔の本に多い綴りを優先する」
  const old = SK.COMMON ? { "親文字つき・昔の本に多い綴り": (b, r) => SK.convertRuby(b, r, tokenizer, false, true, { common: true }) } : {};
  const modes = { "読みだけ": (b, r) => SK.convert(r, tokenizer, false, true, {}), "親文字つき": (b, r) => SK.convertRuby ? SK.convertRuby(b, r, tokenizer, false, true, {}) : r, ...old };
  if (process.env.RUBY_TABLE_ONLY) modes["表だけ(決まらなければ変えない)"] = (b, r) => { const h = SK.rubyHist(b, r); return h === null ? r : h; };
  for (const [name, fn] of Object.entries(modes)) {
    const c = { 正: 0, 残: 0, 誤: 0, 保: 0 }, bad = new Map();
    for (const [base, rn, ro, n] of rows) {
      const gold = big(ro), src = big(rn), got = big(fn(base, rn));
      const k = gold !== src ? (got === gold ? "正" : got === src ? "残" : "誤") : (got === src ? "保" : "誤");
      c[k] += Number(n);
      if (k === "誤" || k === "残") bad.set(`${k} ${base}《${rn}》→ ${got}(底本 ${gold})`, Number(n));
    }
    const ch = c.正 + c.誤;
    console.log(`${name}: 正 ${c.正} / 残 ${c.残} / 誤 ${c.誤} / 保 ${c.保}   変えた読みの正しさ ${ch ? (100 * c.正 / ch).toFixed(1) : "-"}%、変えるべき読みのうち変えた割合 ${(100 * c.正 / Math.max(1, c.正 + c.残 + c.誤)).toFixed(1)}%`);
    if (show) for (const [k, n] of [...bad.entries()].sort((a, b) => b[1] - a[1]).slice(0, show)) console.log("   ", n, k);
  }
});
