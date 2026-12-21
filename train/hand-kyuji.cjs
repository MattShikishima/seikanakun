#!/usr/bin/env node
// hand-kyuji.cjs — 旧字体への変換を、手で作った現代文(train/hand-kyuji.txt)で確かめる。
//   node train/hand-kyuji.cjs [--engine DIR] [--model-js FILE] [--tau X] [--file FILE] [-v]
//   正 = 期待どおりに変えた / 残 = 変えるべき字を変えなかった / 誤 = 違う字にした・変えてはいけない語を変えた / 保 = 変えない語を変えなかった
"use strict";
const fs = require("fs");
const path = require("path");
const kuromoji = require("kuromoji");
const opt = { engine: path.join(__dirname, "../src/engine"), modelJs: null, file: path.join(__dirname, "hand-kyuji.txt"), v: false, tau: undefined };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--engine") opt.engine = path.resolve(args[++i]);
  else if (a === "--model-js") opt.modelJs = path.resolve(args[++i]);
  else if (a === "--tau") opt.tau = Number(args[++i]);
  else if (a === "--file") opt.file = path.resolve(args[++i]);
  else if (a === "-v") opt.v = true;
}
globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js", "context-model.js", "context.js", "kyuji-table.js"]) require(path.join(opt.engine, f));
require(opt.modelJs || path.join(opt.engine, "kyuji-model.js"));
require(path.join(opt.engine, "kyuji.js"));
if (opt.tau !== undefined) { SK.KYUJI_MODEL.tau = opt.tau; SK.KYUJI_MODEL.tauOf = {}; }
const KANJI = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆]|[\ud840-\ud87f][\udc00-\udfff]/g;
const kan = (s) => s.match(KANJI) || [];

kuromoji.builder({ dicPath: path.join(__dirname, "../node_modules/kuromoji/dict") }).build((err, tok) => {
  if (err) throw err;
  const cnt = { 正: 0, 残: 0, 誤: 0, 保: 0 }, bad = [];
  let group = "";
  const per = new Map();
  for (const raw of fs.readFileSync(opt.file, "utf8").split("\n")) {
    if (raw.startsWith("# ----")) { group = raw.replace(/^# -+\s*/, ""); continue; }
    if (!raw.trim() || raw.startsWith("#")) continue;
    let plain = "", nk = 0;
    const marks = [];
    for (const part of raw.split(/(【[^】]*】)/)) {
      const m = /^【([^|]*)\|([^】]*)】$/.exec(part);
      if (m) { const k = kan(m[1]).length; marks.push({ at: nk, n: k, src: m[1], exp: m[2] }); plain += m[1]; nk += k; }
      else { plain += part; nk += kan(part).length; }
    }
    const out = SK.convert(plain, tok, false, true, { model: true, kyuji: true });
    const ok = kan(out);
    if (ok.length !== nk) { bad.push(`漢字の数が合わない: ${plain} → ${out}`); continue; }
    for (const mk of marks) {
      const src = kan(mk.src).join(""), got = ok.slice(mk.at, mk.at + mk.n).join("");
      const exps = mk.exp === "=" ? [src] : mk.exp.split("/").map((e) => kan(e).join(""));
      // 字ごとに比べる: 期待のどれかと、変えた字がすべて一致していれば(変え残しがあっても)誤りではない
      const gk = kan(got), sk = kan(src);
      const partial = exps.some((e) => { const ek = kan(e); return gk.every((c, j) => c === sk[j] || c === ek[j]); });
      const kind = exps.includes(got) ? (got === src ? "保" : "正") : partial ? "残" : "誤";
      cnt[kind]++;
      const g = per.get(group) || { 正: 0, 残: 0, 誤: 0, 保: 0 }; g[kind]++; per.set(group, g);
      if (opt.v || kind === "誤") bad.push(`${kind}  ${mk.src} → ${got}${kind === "正" || kind === "保" ? "" : "   期待 " + (mk.exp === "=" ? "そのまま" : exps.join("/"))}   | ${out}`);
    }
  }
  for (const b of bad) console.log(b);
  for (const [g, c] of per) console.log(`  ${g}: 正 ${c.正} / 残 ${c.残} / 誤 ${c.誤} / 保 ${c.保}`);
  const changed = cnt.正 + cnt.誤;
  console.log(`語 ${cnt.正 + cnt.残 + cnt.誤 + cnt.保}: 正 ${cnt.正} / 残 ${cnt.残} / 誤 ${cnt.誤} / 保 ${cnt.保}   変えた語の正しさ ${(100 * cnt.正 / Math.max(1, changed)).toFixed(1)}%`);
});
