#!/usr/bin/env node
// measure.cjs — 精度の数字をまとめて測る(npm run accuracy)。規則や表を変える前と後に走らせて、数を比べる。
//   node measure.cjs [--engine DIR] [--jobs N]
//   --engine DIR : 別のエンジン(前の版の src/engine の写しなど)で測る / --jobs N : 並べて走らせる数(既定は CPU の数まで、多くて 8)
// 測るもの: 調整用の 95 作品(aozora/pairs/dev)、その漢字の語を仮名書きにした 3 万語、手で作った文。検証用(aozora/pairs/test)は測らない。
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process");
const args = process.argv.slice(2), opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const engine = opt("--engine") ? ["--engine", path.resolve(opt("--engine"))] : [], jobs = +opt("--jobs") || Math.min(8, os.cpus().length);
process.chdir(__dirname);
const DEV = "aozora/pairs/dev", works = fs.readdirSync(DEV).sort().map((d) => path.join(DEV, d));
const list = [];                                       // [組, 引数]
for (const [name, sense] of [["オン", ["--sense"]], ["オフ", []]]) {
  for (let k = 0; k < 4; k++) list.push([`dev ${name}`, ["eval-aozora.cjs", "--model", "--names", ...sense, ...engine, ...works.filter((_, i) => i % 4 === k)]]);
  for (let k = 0; k < 3; k++) list.push([`kana ${name}`, ["train/eval-kana.cjs", "data/kana-words.jsonl.gz", "--model", "--names", ...sense, ...engine, "--part", `${k}/3`]]);
  list.push([`hand ${name}`, ["train/hand-kana.cjs", "--model", "--names", ...sense, ...engine]]);
}
list.push(["kyuji", ["train/hand-kyuji.cjs", ...engine]]);

const sum = {}, add = (g, k, n) => { (sum[g] = sum[g] || {})[k] = (sum[g][k] || 0) + n; };
let failed = 0;
const run = ([g, a]) => new Promise((done) => {
  const p = spawn(process.execPath, a, { stdio: ["ignore", "pipe", "inherit"] }); let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("close", (code) => {
    const lines = out.split("\n").filter((l) => /^(合計|長さの|語 \d)/.test(l));
    if (code || !lines.length) { failed++; console.error("失敗:", a.slice(0, 6).join(" ")); }
    for (const l of lines) for (const [, k, n] of l.matchAll(/(?<![A-Za-z])(L?TP|L?FP|L?WRONG|L?FN|正|残|誤|保) (\d+)/g)) add(g, k, +n);
    done();
  });
});
(async () => {
  const t0 = Date.now(), rest = [...list];
  await Promise.all(Array.from({ length: jobs }, async () => { while (rest.length) await run(rest.shift()); }));
  const pc = (a, b) => (100 * a / Math.max(1, b)).toFixed(2) + "%";
  for (const n of ["オン", "オフ"]) {
    const d = sum[`dev ${n}`] || {}, k = sum[`kana ${n}`] || {}, h = sum[`hand ${n}`] || {};
    console.log(`語の見分け ${n}${n === "オン" ? "(既定)" : ""}`);
    console.log(`  調整用の 95 作品  TP ${d.TP}  FP ${d.FP}  WRONG ${d.WRONG}  FN ${d.FN}  適合率 ${pc(d.TP, d.TP + d.FP + d.WRONG)}  再現率 ${pc(d.TP, d.TP + d.FN + d.WRONG)}`);
    console.log(`    長さの変わる所  底本と同じ ${d.LTP}  新仮名のまま ${d.LFP}  違う ${d.LWRONG}  変えなかった ${d.LFN}`);
    console.log(`  仮名書きの 3 万語  正 ${k.正}  残 ${k.残}  誤 ${k.誤}  保 ${k.保}`);
    console.log(`  手で作った 167 語  正 ${h.正}  残 ${h.残}  誤 ${h.誤}  保 ${h.保}`);
  }
  const y = sum.kyuji || {};
  console.log(`旧字体の 141 語    正 ${y.正}  残 ${y.残}  誤 ${y.誤}  保 ${y.保}\n(${Math.round((Date.now() - t0) / 1000)} 秒)`);
  process.exitCode = failed ? 1 : 0;
})();
