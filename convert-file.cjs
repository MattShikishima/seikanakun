#!/usr/bin/env node
// convert-file.cjs — プレーンテキストを現代仮名→歴史的仮名に変換(Aozora 等の評価用)
//   node convert-file.cjs [--odoriji] [--no-fallback] [--model] [--model-js FILE] [--kyuji] [--kata] [--oldwords] [--sense] [--common] [--names] [--ligature] [--no-hira] [--small] [--hentai=meiji|edo|kirishitan|heian|tosa|soseki] input.txt > out.txt   /   cat input.txt | node convert-file.cjs
//   node convert-file.cjs --modern [--keep-kanji] input.txt      # 逆に、歴史的仮名遣い → 現代仮名遣い(reverse.js)。--keep-kanji: 旧字体と戦前の表記の語を残す
const fs = require("fs");
const loadTokenizer = require("./tokenizer.cjs");
globalThis.SK = {};
require("./src/engine/kana.js");
require("./src/engine/lexicon.js");
require("./src/engine/dict.js");
require("./src/engine/convert.js");
const args = process.argv.slice(2);
// --model-js FILE: 文脈モデルの重みを別のファイルから読む(版どうしの比較用)
let modelJs = "./src/engine/context-model.js";
{ const k = args.indexOf("--model-js"); if (k >= 0) { modelJs = require("path").resolve(args[k + 1]); args.splice(k, 2); } }
require(modelJs);
for (const f of ["context.js", "kyuji-table.js", "kyuji-model.js", "kyuji.js", "ruby-table.js", "ruby.js", "common-table.js", "names-table.js", "names.js", "lone-table.js", "lone.js", "kata-table.js", "kata.js", "oldwords-table.js", "oldwords.js", "hentai.js", "stretch.js", "bert.js", "sense.js", "reverse.js"]) require("./src/engine/" + f);
if (args.includes("--sense")) SK.senseLoadFiles(require("path").join(__dirname, "src/engine/sense-model"));   // 語の見分けの重み(使う時だけ読む)
const useOdoriji = args.includes("--odoriji");
const useFallback = !args.includes("--no-fallback"); // 仮名書き和語の補正。拡張機能と同じくいつも使う(切るのは比べる時だけ。前の --fallback は付けても同じ)
const style = { model: args.includes("--model"), kyuji: args.includes("--kyuji"), kata: args.includes("--kata"), oldwords: args.includes("--oldwords"), sense: args.includes("--sense"), common: args.includes("--common"), names: args.includes("--names"), ligature: args.includes("--ligature"), hira: !args.includes("--no-hira"), small: args.includes("--small"), hentaigana: SK.hentaiStyle((args.find((a) => a.startsWith("--hentai=")) || "").slice(9)) }; // 文脈モデル・旧字体(拡張機能の設定と同じ)
const file = args.find((a) => !a.startsWith("--"));
const input = file ? fs.readFileSync(file, "utf8") : fs.readFileSync(0, "utf8");
loadTokenizer(null, (err, tok) => {
  if (err) { console.error(err); process.exit(1); }
  // 行単位で変換(改行・空行は保持)
  const one = args.includes("--modern") ? (line) => SK.modern(line, tok, { kanji: !args.includes("--keep-kanji") }) : (line) => SK.convert(line, tok, useOdoriji, useFallback, style);
  const out = input.split("\n").map(one).join("\n");
  process.stdout.write(out);
});
