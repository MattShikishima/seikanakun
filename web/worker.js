// worker.js — ウェブ版の変換ワーカー。拡張機能と同じエンジン・辞書を読み込む。
//   受信: { id, text, odoriji, model, sense, kata, names, kyuji, oldwords, common, ligature, hira, small, hentaigana("" か書き方の名前 "meiji"。"jibo" は もとの漢字) }
//         歴史的 → 現代 の時は { id, text, modern: true, kanji(漢字も今の字にするか) }
//   送信: { ready: true } / { ready: false, error } / { id, out, jibo(もとの漢字の時だけ。out と同じ長さ) } / { id, error }
"use strict";
const V = self.location.search;      // 版の番号(app.js から)。読み込むファイル全部に付ける
importScripts(...[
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
  "../src/engine/common-table.js",
  "../src/engine/names-table.js",
  "../src/engine/names.js",
  "../src/engine/lone-table.js",
  "../src/engine/lone.js",
  "../src/engine/kata-table.js",
  "../src/engine/kata.js",
  "../src/engine/oldwords-table.js",
  "../src/engine/oldwords.js",
  "../src/engine/hentai.js",
  "../src/engine/stretch.js",
  "../src/engine/bert.js",
  "../src/engine/sense.js",
  "../src/engine/reverse.js"
].map((f) => f + V));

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
    out += (r.bar ? "｜" : "") + outs[2 * i + 1] + "《" + SK.convertRuby(r.base, r.rt, tokenizer, od, fb, { kyuji: style.kyuji, kata: style.kata, common: style.common, hira: style.hira, small: style.small }) + "》" + outs[2 * i + 2];
  });
  return out;
}

// もとの漢字(字母)にする。ルビの読み(漢字《かんじ》・｜親文字《おやもじ》)は仮名のまま
function jibo(s, old) {
  let r = "", at = 0;
  for (const m of s.matchAll(/(?:｜[^《》｜\n]+|[一-鿿㐀-䶿々〆ヶ])(《[^》\n]*》)/g)) { const end = m.index + m[0].length; r += SK.jibo(s.slice(at, end - m[1].length), old) + m[1]; at = end; }
  return r + SK.jibo(s.slice(at), old);
}

let tokenizer = null;
const ready = new Promise((resolve) => {
  // kuromoji は dicPath + ファイル名 を単純連結する(docs/development.md「kuromoji 同梱のメモ」)ので末尾スラッシュ必須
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

// 仮名で書いた語の見分けの重み(約 8 MB)は、その設定を使ふ時に初めて読み込む(読めなければ見分けなしで変換する)
let senseLoading = null;
function loadSense() {
  if (SK.SENSE_MODEL) return Promise.resolve();
  if (!senseLoading) {
    const get = (name) => fetch(new URL("../src/engine/" + name + V, self.location.href)).then((r) => { if (!r.ok) throw new Error(name + " " + r.status); return r; });
    senseLoading = Promise.all([get("sense-model.json").then((r) => r.json()), get("sense-model.bin").then((r) => r.arrayBuffer())])
      .then(([meta, buf]) => { SK.senseLoad(meta, buf); })
      .catch(() => { senseLoading = null; });
  }
  return senseLoading;
}

onmessage = (e) => {
  const m = e.data;
  ready.then(() => (m.sense && m.hira !== false ? loadSense() : null)).then(() => {
    const toJibo = m.hentaigana === "jibo";            // 踊り字と合略仮名は仮名の字なので、使はない
    const style = { ligature: !!m.ligature && !toJibo, hentaigana: SK.hentaiStyle(m.hentaigana), model: !!m.model, kyuji: !!m.kyuji, kata: !!m.kata, oldwords: !!m.oldwords, sense: !!m.sense, common: !!m.common, names: !!m.names, hira: m.hira !== false, small: !!m.small && !toJibo };
    // convert-file.cjs と同じく行単位で変換する(改行・空行はそのまま)
    const out = m.text.split("\n")
      .map((line) => m.modern ? SK.modern(line, tokenizer, { kanji: !!m.kanji }) : convertLine(line, tokenizer, !!m.odoriji && !toJibo, true, style))
      .join("\n");
    postMessage(toJibo ? { id: m.id, out, jibo: jibo(out, style.kyuji) } : { id: m.id, out });
  }).catch((err) => postMessage({ id: m.id, error: String(err && err.message || err) }));
};
