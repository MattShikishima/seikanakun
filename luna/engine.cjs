// engine.cjs — 拡張機能と同じエンジンと辞書を Node で読み込む(npm install は要らない)。
//
//   エンジンのファイルの一覧は manifest.json の background.scripts から取る。新しいエンジンのファイルが増えても、
//   ここは直さなくてよい。kuromoji も同梱の src/vendor/kuromoji.js と dict/ を使う(拡張機能と同じ解析になる)。
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// 同梱の kuromoji はブラウザ用で、辞書を fetch で読む。Node の fetch はファイルを読めないので、読み込む間だけ置き換える。
const fetchFile = async (file) => new Response(await fs.promises.readFile(file));

// → Promise<{ SK, tokenizer, version }>。sense: 仮名で書いた語の見分けの重み(約 8 MB)も読む
function load({ sense = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const scripts = manifest.background.scripts;
  globalThis.SK = globalThis.SK || {};
  for (const f of scripts) if (f.startsWith("src/engine/")) require(path.join(ROOT, f));
  if (sense) globalThis.SK.senseLoadFiles(path.join(ROOT, "src/engine/sense-model"));
  const kuromoji = require(path.join(ROOT, scripts.find((f) => f.startsWith("src/vendor/"))));
  return new Promise((resolve, reject) => {
    const had = globalThis.fetch;
    globalThis.fetch = fetchFile;
    // dicPath + ファイル名 を単純に連結するので、末尾の / が要る(README「kuromoji 同梱のメモ」)
    kuromoji.builder({ dicPath: path.join(ROOT, "dict") + "/" }).build((err, tokenizer) => {
      globalThis.fetch = had;
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve({ SK: globalThis.SK, tokenizer, version: manifest.version });
    });
  });
}

module.exports = { load, ROOT };
