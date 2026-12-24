// 語の見分けのモデルを学び直すための、今のウェブの文での候補を集める。エンジンの歯止めを通つて、小さいモデルが採点した所だけ。
//   node train/sensespots.cjs spots MODEL 文.txt OUT.jsonl     綴りの割れる読みで、語らしい所(大きいモデルに尋ねるのと同じ条件)
//   node train/sensespots.cjs all   MODEL 文.txt OUT.tsv       どの読みも、読みごとに 400 か所まで(sensetune.py prior が割合を見積もるのに使ふ)。出現数は OUT.tot.json
// MODEL は sense-model のやうな頭(.json と .bin)。文.txt は 1 行 1 文。
"use strict";
const fs = require("fs"), path = require("path"), kuromoji = require("kuromoji"), ROOT = path.join(__dirname, "..");
globalThis.SK = {};
for (const f of JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"))).background.scripts) if (f.startsWith("src/engine/") && !/bert/.test(f)) require(path.join(ROOT, f));
const SK = globalThis.SK, [mode, model, inp, out] = process.argv.slice(2);
if (!out) { console.error(fs.readFileSync(__filename, "utf8").split("\n").slice(0, 4).join("\n")); process.exit(1); }
SK.senseLoadFiles(path.resolve(model));
kuromoji.builder({ dicPath: path.join(ROOT, "node_modules/kuromoji/dict/") }).build((e, tok) => {
  const w = fs.createWriteStream(out), got = new Map(), tot = {}, READ = new Set(SK.SENSE_MODEL.readings.split("\n").map((l) => l.split("\t")[1])), MAX = Math.max(...[...READ].map((r) => r.length));
  let n = 0, cur = "";
  SK.SENSE_HOOK = (text, i, len, p, sp) => {
    const r = text.substr(i, len);
    if (mode === "all") { const g = got.get(r) || 0; if (g < 400) { got.set(r, g + 1); n++; w.write(r + "\t" + Array.from(p, (x) => x.toFixed(4)).join(" ") + "\n"); } return; }
    if (text === cur && sp.length >= 2 && p[0] <= 0.8) { n++; w.write(JSON.stringify({ s: text, a: i, n: len, r, p: Array.from(p, (x) => +x.toFixed(4)), sp }) + "\n"); }
  };
  for (const s of fs.readFileSync(inp, "utf8").split("\n")) {
    if (s.length < 8 || s.length > 1500 || !/[ぁ-ゖ]{2}/.test(s)) continue;
    if (mode === "all") for (const m of s.matchAll(/[ぁ-ゖ]{2,}/g)) for (let i = 0; i < m[0].length - 1; i++) for (let k = 2; k <= Math.min(MAX, m[0].length - i); k++) { const r = m[0].substr(i, k); if (READ.has(r)) tot[r] = (tot[r] || 0) + 1; }
    cur = s;
    try { SK.convertRun([s], tok, false, true, { model: true, names: true, sense: { tau: 0.85, keep: 0.85 } }); } catch (x) { continue; }
  }
  w.end(() => { if (mode === "all") fs.writeFileSync(out + ".tot.json", JSON.stringify(tot)); console.log(out, "箇所", n); });
});
