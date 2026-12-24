#!/usr/bin/env node
// server.cjs — LunaTranslator の埋め込み翻訳から使う、変換だけの小さなサーバー(試験中)。使い方は luna/README.md。
//
//   node luna/server.cjs [--port N] [--unicode] [--kyuji --sense --oldwords --common --odoriji] [--no-names --no-kata --no-model --no-fallback]
//
//   POST /convert  {"text": "…"} → {"text": "…"}
//   GET  /         動いているかの確認(版数と設定)
//
//   127.0.0.1 だけで待ち受けるので、ほかの機器からは使えない。文は保存も送信もしない。
"use strict";
const http = require("http");
const { load } = require("./engine.cjs");
const { convertLine } = require("./convert-line.cjs");

const PORT = 17871;            // selfbuild.py の URL と合わせる
const MAX_BODY = 64 * 1024;
// 同じ記号が何千字も続くと、kuromoji の時間とメモリーが字数の 2 乗で増え、1 万字ほどでサーバーごと落ちる。
// LunaTranslator が埋め込むのは 1000 バイトまでなので、これで足りる
const MAX_CHARS = 2000;

// 既定は拡張機能(src/content.js の DEFAULTS)と同じ。ずれると test.cjs が失敗する。
// 合略仮名・変体仮名は、ゲームのフォントではまず表示できないので用意しない。
const DEFAULTS = { odoriji: false, fallback: true, model: true, kyuji: false, kata: true, oldwords: false, sense: false, common: false, names: true };

function parseArgs(args) {
  const opts = { ...DEFAULTS, charset: "sjis" };
  let port = PORT;
  for (let i = 0; i < args.length; i++) {
    const a = args[i], m = /^--(no-)?([a-z]+)$/.exec(a);
    if (a === "--port") {
      port = Number(args[++i]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port には 0〜65535 の数を付けてください");
    } else if (a === "--unicode") opts.charset = "unicode";
    else if (m && m[2] in DEFAULTS) opts[m[2]] = !m[1];
    else throw new Error(`知らない引数です: ${a}`);
  }
  return { opts, port };
}

function createServer(engine, opts) {
  return http.createServer((req, res) => {
    const send = (status, body) => {
      const buf = Buffer.from(JSON.stringify(body));
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": buf.length });
      res.end(buf);
    };
    const url = req.url.split("?")[0];
    if (req.method === "GET" && url === "/") return send(200, { name: "seikanakun", version: engine.version, settings: opts });
    if (req.method !== "POST" || url !== "/convert") return send(404, { error: "not found" });
    const chunks = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on("end", () => {
      if (size > MAX_BODY) return send(413, { error: "too large" });
      let text;
      try { text = JSON.parse(Buffer.concat(chunks).toString("utf8")).text; } catch { /* 下で 400 */ }
      if (typeof text !== "string") return send(400, { error: 'expected {"text": "..."}' });
      if (text.length > MAX_CHARS) return send(413, { error: "too long" });
      try { send(200, { text: convertLine(text, engine, opts) }); }
      catch (e) { console.error("[正仮名くん] 変換に失敗しました:", e); send(500, { error: "conversion failed" }); }
    });
  });
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
  const { opts, port } = args;
  const engine = await load({ sense: opts.sense });
  convertLine("準備の変換をしている。", engine, opts);   // 表の展開を先に済ませ、最初の文を待たせない
  const server = createServer(engine, opts);
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `ポート ${port} は使われています。もう動いているか、--port で別の番号にしてください(selfbuild.py の URL も合わせる)` : String(e));
    process.exit(1);
  });
  server.listen(port, "127.0.0.1", () => {
    const on = Object.keys(DEFAULTS).filter((k) => opts[k]).join("・");
    console.log(`正仮名くん ${engine.version} http://127.0.0.1:${server.address().port}/  設定: ${on} / 文字: ${opts.charset}  (終わる時は Ctrl+C)`);
  });
}

if (require.main === module) main().catch((e) => { console.error("起動できませんでした:", e); process.exit(1); });

module.exports = { createServer, parseArgs, DEFAULTS };
