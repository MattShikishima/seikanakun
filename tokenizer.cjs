// tokenizer.cjs — 拡張機能と同じ kuromoji(同梱の src/vendor/kuromoji.js と dict/)を Node で読み込む。テスト・採点・表の作成・luna/ が共用する。
//   require("./tokenizer.cjs")(engine, (err, tokenizer) => …)
//   engine: 使うエンジンの置き場(…/src/engine)。隣に vendor/kuromoji.js があればそれを使うので、--engine で前の版を測る時は、
//   解析器もその版になる。無い時(エンジンだけの写し)と null の時は、この版の kuromoji。
//
//   npm の kuromoji をそのまま使うと、同梱の方に掛けたパッチ(docs/development.md「kuromoji 同梱のメモ」)の分だけ、拡張機能と違う解析になる。
"use strict";
const fs = require("fs");
const path = require("path");

const OWN = path.join(__dirname, "src/engine");
const vendor = (engine) => path.join(engine, "../vendor/kuromoji.js");
// 同梱の kuromoji はブラウザ用で、辞書を fetch で読む。Node の fetch はファイルを読めないので、読み込む間だけ置き換える。
const fetchFile = async (file) => new Response(await fs.promises.readFile(file));

module.exports = (engine, done) => {
  const kuromoji = require([engine || OWN, OWN].map(vendor).find((f) => fs.existsSync(f)));
  const had = globalThis.fetch;
  globalThis.fetch = fetchFile;
  // dicPath + ファイル名 を単純に連結するので、末尾の / が要る
  kuromoji.builder({ dicPath: path.join(__dirname, "dict") + "/" }).build((err, tokenizer) => {
    globalThis.fetch = had;
    setImmediate(done, err, tokenizer);      // 読み込みの Promise の外で呼ぶ(done の中の例外を、ふつうの例外として出す)
  });
};
