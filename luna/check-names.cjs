#!/usr/bin/env node
// check-names.cjs — 「このゲームの名前」の決まりを確かめる: よくある名前を一度に一覧に入れても、調整用の 95 作の結果が 1 行も変わらないこと。
//
//   node luna/check-names.cjs [--always] [名前…]     names.cjs を変えたら使う(約 30 秒)。変わった行があれば、終了の符号が 1
//   --always: 「いつも残す」の時。変わってよい(選ぶ人に知らせてある)が、増えすぎないかを見る
"use strict";
const fs = require("fs");
const path = require("path");
const { Worker, isMainThread, workerData, parentPort } = require("worker_threads");
const { load, ROOT } = require("./engine.cjs");
const { convertLine } = require("./convert-line.cjs");
const { DEFAULTS } = require("./server.cjs");

const NAMES = ("しょう こう よう かほ さえ まい めい なつ ことは かな れい いお りく なお れん たお たいが あい じゅん あき まお そら しずか しいな えり けい うみ こころ じん ひかり みどり はるか りょう しゅう えみ ゆう みお かずは いつき つばさ あかり もえ はる ゆず りえ みう さやか かおり ゆき すず いおり ひかる あゆ ゆい わかな ことね すなお だいち おうか ういか まゆ ちえ ゆかり しずく とおる ちはや さほ いろは すみれ あおい のぞみ いおん ほのか かいと はやと ひより こうじ せいら かすみ もみじ ようこ かえで あやめ しほ そうた かなえ いのり かおる おとは なぎさ みほ").split(" ");
const THREADS = 3;

if (isMainThread) {
  const args = process.argv.slice(2), names = args.filter((a) => a !== "--always"), out = [];
  let left = THREADS, seen = 0, failed = false;
  for (let k = 0; k < THREADS; k++) new Worker(__filename, { workerData: { k, always: args.includes("--always"), names: names.length ? names : NAMES } })
    .on("message", (m) => { out.push(...m.changed); seen += m.seen; })
    .on("error", (e) => { console.error(e); failed = true; })
    .on("exit", () => {
      if (--left) return;
      for (const [src, plain, listed] of out) {
        let i = 0;
        while (plain[i] === listed[i]) i++;
        const cut = (s) => s.slice(Math.max(0, i - 10), i + 12);
        console.log(`  ${cut(src)} | 一覧なし ${cut(plain)} | 一覧あり ${cut(listed)}`);
      }
      console.log(`名前と同じ形のある文 ${seen}・一覧で変わった文 ${out.length}`);
      process.exitCode = failed || !seen || (out.length && !args.includes("--always")) ? 1 : 0;
    });
} else load({ sense: true }).then((engine) => {
  const { k, always, names } = workerData, opts = { ...DEFAULTS, charset: "unicode" }, listed = { ...opts, nameList: names.map((name) => ({ name, always })) };
  const dir = path.join(ROOT, "aozora/pairs/dev"), changed = [];
  let seen = 0, n = 0;
  for (const work of fs.readdirSync(dir).sort()) for (const line of fs.readFileSync(path.join(dir, work, "modern.txt"), "utf8").split("\n")) for (const s of line.match(/[^。]+。?[」』]?/g) || []) {
    if (!names.some((x) => s.includes(x)) || n++ % THREADS !== k) continue;
    seen++;
    const a = convertLine(s, engine, opts), b = convertLine(s, engine, listed);
    if (a !== b) changed.push([s, a, b]);
  }
  parentPort.postMessage({ changed, seen });
});
