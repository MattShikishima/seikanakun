#!/usr/bin/env node
// hand-kana.cjs — train/hand-kana.txt(仮名書きの同音語の確認用の文)を変換して、印を付けた語の結果を数える。
//   node train/hand-kana.cjs [--engine DIR] [--model [しきい値]] [--model-js FILE] [--over しきい値] [--file FILE] [-v]
//   正 = 期待どおりに変えた / 残 = 変えるべき語を変えなかった(見送り) / 誤 = 違う形に変えた(変えてはいけない語を変えた場合も)
//   保 = 変えない語を変えなかった
"use strict";
const fs = require("fs");
const path = require("path");
const kuromoji = require("kuromoji");
const opt = { engine: path.join(__dirname, "../src/engine"), model: false, modelJs: null, file: path.join(__dirname, "hand-kana.txt"), v: false };
const args = process.argv.slice(2);
let SK_OVER, SK_UNC, SK_BACK, SK_GAP;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--engine") opt.engine = path.resolve(args[++i]);
  else if (a === "--model") opt.model = /^[0-9.]+$/.test(args[i + 1] || "") ? Number(args[++i]) : true;
  else if (a === "--model-js") opt.modelJs = path.resolve(args[++i]);
  else if (a === "--sense") opt.sense = true;                           // 仮名で書いた語の見分け(sense.js)
  else if (a === "--sense-js") opt.senseJs = path.resolve(args[++i]);   // 別の重みファイルで試す
  else if (a === "--sense-tau") opt.senseTau = Number(args[++i]);
  else if (a === "--sense-keep") opt.senseKeep = Number(args[++i]);
  else if (a === "--sense-opt") opt.senseOpt = JSON.parse(args[++i]);      // sense.js の opts をそのまま渡す(試し用)
  else if (a === "--sense-nolen") opt.senseNoLen = true;                // 長さの変わる綴りは使わない(字ごとの採点のため)
  else if (a === "--common") opt.common = true;                         // 昔の本に多い綴りを優先する設定(common-table.js)
  else if (a === "--names") opt.names = true;                           // 名前も変える設定(names.js。拡張機能では既定でオン)
  else if (a === "--over") SK_OVER = Number(args[++i]);
  else if (a === "--unc") SK_UNC = Number(args[++i]);
  else if (a === "--back") SK_BACK = Number(args[++i]);
  else if (a === "--gap") SK_GAP = Number(args[++i]);
  else if (a === "--file") opt.file = args[++i];
  else if (a === "-v") opt.v = true;
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js"]) require(path.join(opt.engine, f));
for (const f of ["ruby-table.js", "ruby.js", "common-table.js", "names-table.js", "names.js"]) if (fs.existsSync(path.join(opt.engine, f))) require(path.join(opt.engine, f));   // 括弧の中の読みと、昔の本に多い綴り
{
  const co = { over: SK_OVER, unc: SK_UNC, back: SK_BACK, gap: SK_GAP };
  for (const k of Object.keys(co)) if (co[k] === undefined) delete co[k];
  if (Object.keys(co).length) SK.CONTEXT_OPTS = co;
}
if (opt.model) { require(opt.modelJs || path.join(opt.engine, "context-model.js")); require(path.join(opt.engine, "context.js")); }
if (opt.sense) {
  // 重みは engine/sense-model.json・.bin。--sense-js に .js のファイル(export OUT.js)か、.json・.bin の頭の名前を渡せば別の重みで試せる
  require(path.join(opt.engine, "sense.js"));
  if (opt.senseJs && opt.senseJs.endsWith(".js")) require(opt.senseJs); else SK.senseLoadFiles(opt.senseJs || path.join(opt.engine, "sense-model"));
  opt.sense = Object.assign({ noLen: !!opt.senseNoLen }, opt.senseOpt || {});
  if (opt.senseTau !== undefined) opt.sense.tau = opt.senseTau;
  if (opt.senseKeep !== undefined) opt.sense.keep = opt.senseKeep;
}
const norm = (s) => SK.fullSizeKana(s);

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build((err, tok) => {
  if (err) throw err;
  const cnt = { 正: 0, 残: 0, 誤: 0, 保: 0 };
  const rows = [];
  for (const raw of fs.readFileSync(opt.file, "utf8").split("\n")) {
    if (!raw.trim() || raw.startsWith("#")) continue;
    let text = "";
    const marks = [];
    let last = 0;
    for (const m of raw.matchAll(/【([^|】]*)\|([^|】]*)\|([^】]*)】/g)) {
      text += raw.slice(last, m.index);
      marks.push({ at: text.length, mod: m[1], exp: m[2] === "=" ? m[1] : m[2], kanji: m[3], fixed: m[2] === "=" });
      text += m[1]; last = m.index + m[0].length;
    }
    text += raw.slice(last);
    const pieces = SK.analyze(text, tok, true, opt.model, opt.sense, opt.common, opt.names);
    // 位置ごとの出力。長さの変わった断片は、変換結果をまるごと最初の字の位置に置く
    const out = new Array(text.length).fill(null);
    for (const p of pieces) {
      const c = norm(p.conv);
      if (c.length === p.L) for (let k = 0; k < p.L; k++) out[p.start + k] = c[k];
      else for (let k = 0; k < p.L; k++) out[p.start + k] = k ? "" : c;
    }
    for (const mk of marks) {
      const got = out.slice(mk.at, mk.at + mk.mod.length).map((c) => c === null ? "?" : c).join("");
      const mod = norm(mk.mod), exp = norm(mk.exp);
      const kind = got === exp ? (exp === mod ? "保" : "正") : got === mod ? "残" : "誤";
      cnt[kind]++;
      rows.push([kind, mk.kanji, mk.mod, exp, got, text]);
    }
  }
  for (const r of rows) if (opt.v || r[0] === "誤") console.log(r[0], r[1], r[2], "→", r[4], r[0] === "誤" ? "(正しくは " + r[3] + ")" : "", opt.v ? "" : " | " + r[5]);
  const changed = cnt.正 + cnt.誤;
  console.log(`語 ${rows.length}: 正 ${cnt.正} / 残 ${cnt.残} / 誤 ${cnt.誤} / 保 ${cnt.保}   変えた語の正しさ ${changed ? (100 * cnt.正 / changed).toFixed(1) : "-"}%、変えるべき語のうち変えた割合 ${(100 * cnt.正 / (cnt.正 + cnt.残 + rows.filter((r) => r[0] === "誤" && r[2] !== r[3]).length)).toFixed(1)}%`);
});
