#!/usr/bin/env node
// convert-file.cjs — プレーンテキストを現代仮名→歴史的仮名に変換(Aozora 等の評価用)
//   node convert-file.cjs [--odoriji] [--fallback] input.txt > out.txt   /   cat input.txt | node convert-file.cjs
const fs = require("fs");
const kuromoji = require("kuromoji");
globalThis.SK = {};
require("./src/engine/kana.js");
require("./src/engine/lexicon.js");
require("./src/engine/dict.js");
require("./src/engine/convert.js");
const args = process.argv.slice(2);
const useOdoriji = args.includes("--odoriji");
const useFallback = args.includes("--fallback"); // 拡張機能の既定(仮名書き和語も補正=オン)に合わせる時に付ける
const file = args.find((a) => !a.startsWith("--"));
const input = file ? fs.readFileSync(file, "utf8") : fs.readFileSync(0, "utf8");
kuromoji.builder({ dicPath: "node_modules/kuromoji/dict" }).build((err, tok) => {
  if (err) { console.error(err); process.exit(1); }
  // 行単位で変換(改行・空行は保持)
  const out = input.split("\n").map((line) => SK.convert(line, tok, useOdoriji, useFallback)).join("\n");
  process.stdout.write(out);
});
