// worker.js — ウェブ版の変換ワーカー。拡張機能と同じエンジン・辞書を読み込む。
//   受信: { id, text, odoriji, fallback, model, kyuji, ligature, hentaigana }
//   送信: { ready: true } / { ready: false, error } / { id, out }
"use strict";
importScripts(
  "../src/vendor/kuromoji.js",
  "../src/engine/kana.js",
  "../src/engine/lexicon.js",
  "../src/engine/dict.js",
  "../src/engine/convert.js",
  "../src/engine/context-model.js",
  "../src/engine/context.js",
  "../src/engine/kyuji-table.js",
  "../src/engine/kyuji-model.js",
  "../src/engine/kyuji.js"
);

let tokenizer = null;
const ready = new Promise((resolve) => {
  // kuromoji は dicPath + ファイル名 を単純連結する(README「kuromoji 同梱のメモ」)ので末尾スラッシュ必須
  kuromoji.builder({ dicPath: new URL("../dict/", self.location.href).href }).build((err, tok) => {
    if (err) {
      // 拡張機能と同じく、辞書が読めない時は辞書のみの最長一致で動かす
      postMessage({ ready: false, error: String(err && err.message || err) });
    } else {
      tokenizer = tok;
      postMessage({ ready: true });
    }
    resolve();
  });
});

onmessage = (e) => {
  const m = e.data;
  ready.then(() => {
    const style = { ligature: !!m.ligature, hentaigana: !!m.hentaigana, model: !!m.model, kyuji: !!m.kyuji };
    // convert-file.cjs と同じく行単位で変換する(改行・空行はそのまま)
    const out = m.text.split("\n")
      .map((line) => SK.convert(line, tokenizer, !!m.odoriji, !!m.fallback, style))
      .join("\n");
    postMessage({ id: m.id, out });
  });
};
