// engine.cjs — 拡張機能と同じエンジンと辞書を Node で読み込む(npm install は要らない)。
//
//   エンジンのファイルの一覧は manifest.json の background.scripts から取る。新しいエンジンのファイルが増えても、
//   ここは直さなくてよい。kuromoji と辞書は、テストや採点と同じ tokenizer.cjs で読む(同梱のもの。拡張機能と同じ解析になる)。
"use strict";
const fs = require("fs");
const path = require("path");
const loadTokenizer = require("../tokenizer.cjs");

const ROOT = path.join(__dirname, "..");

// → Promise<{ SK, tokenizer, version }>。sense: 仮名で書いた語の見分けの重み(約 8 MB)も読む
function load({ sense = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  globalThis.SK = globalThis.SK || {};
  for (const f of manifest.background.scripts) if (f.startsWith("src/engine/")) require(path.join(ROOT, f));
  if (sense) globalThis.SK.senseLoadFiles(path.join(ROOT, "src/engine/sense-model"));
  return new Promise((resolve, reject) => {
    loadTokenizer(null, (err, tokenizer) => {
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve({ SK: globalThis.SK, tokenizer, version: manifest.version });
    });
  });
}

module.exports = { load, ROOT };
