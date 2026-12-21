// worker.js — ウェブ版の変換ワーカー。拡張機能と同じエンジン・辞書を読み込む。
//   受信: { id, text, odoriji, fallback, model, kata, kyuji, oldwords, ligature, hentaigana }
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
  "../src/engine/kyuji.js",
  "../src/engine/ruby-table.js",
  "../src/engine/ruby.js",
  "../src/engine/kata-table.js",
  "../src/engine/kata.js",
  "../src/engine/oldwords-table.js",
  "../src/engine/oldwords.js"
);

// 青空文庫の書き方のルビ(漢字《かんじ》・｜親文字《おやもじ》)は、読みを親文字と突き合わせて変換する(ruby.js)。
// 本文はルビを外してつなげて解析し(1 語がルビで割れても読める)、結果を元の位置へ戻す。
const RUBY_RE = /(?:｜([^《》｜\n]+)|([一-鿿㐀-䶿々〆ヶ]+))《([^》\n]*)》/g;
function convertLine(line, tokenizer, od, fb, style) {
  if (!line.includes("《")) return SK.convert(line, tokenizer, od, fb, style);
  const parts = [], rubies = [];
  let pos = 0, m;
  RUBY_RE.lastIndex = 0;
  while ((m = RUBY_RE.exec(line))) {
    parts.push(line.slice(pos, m.index), m[1] || m[2]);
    rubies.push({ bar: !!m[1], base: m[1] || m[2], rt: m[3] });
    pos = m.index + m[0].length;
  }
  parts.push(line.slice(pos));
  const outs = SK.convertRun(parts, tokenizer, od, fb, style);
  let out = outs[0];
  rubies.forEach((r, i) => {
    out += (r.bar ? "｜" : "") + outs[2 * i + 1] + "《" + SK.convertRuby(r.base, r.rt, tokenizer, od, fb, { kyuji: style.kyuji, kata: style.kata }) + "》" + outs[2 * i + 2];
  });
  return out;
}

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
    const style = { ligature: !!m.ligature, hentaigana: !!m.hentaigana, model: !!m.model, kyuji: !!m.kyuji, kata: !!m.kata, oldwords: !!m.oldwords };
    // convert-file.cjs と同じく行単位で変換する(改行・空行はそのまま)
    const out = m.text.split("\n")
      .map((line) => convertLine(line, tokenizer, !!m.odoriji, !!m.fallback, style))
      .join("\n");
    postMessage({ id: m.id, out });
  });
};
