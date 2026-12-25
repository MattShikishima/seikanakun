#!/usr/bin/env node
// scenes.cjs — ノベルゲーム風の場面(scenes.txt、600 行)を変換して、正しい綴りとくらべる。
//   node luna/scenes.cjs [luna/talk.txt] [--show]     talk.txt は、ふつうの会話や物語 5,733 行
// 文の片仮名はそのまま、名前の一覧には場面の名前を入れる(「いつも」は使わない)。数えるのは変わるべき所と変わった所で、行の数ではない。
"use strict";
const fs = require("fs"), path = require("path"), { load } = require("./engine.cjs"), { convertLine } = require("./convert-line.cjs");
const show = process.argv.includes("--show"), file = process.argv.slice(2).find((a) => a[0] !== "-") || path.join(__dirname, "scenes.txt");
const full = (s) => s.replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1)), kana = (c) => /[ぁ-ゖ]/.test(c);
// {ぢつと|じつと} を開いた、正しい綴りの全部
const spread = (s) => { const m = s.match(/\{([^{}]*)\}/); return m ? m[1].split("|").flatMap((v) => spread(s.slice(0, m.index) + v + s.slice(m.index + m[0].length))) : [s]; };

// a の 1 字ごとに、b のどこに当たるか(仮名は仮名とだけ組む)
function align(a, b) {
  const A = [...a], B = [...b], n = A.length, m = B.length, D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const sub = (x, y) => (x === y ? 0 : kana(x) && kana(y) ? 1 : 9), GAP = 1.4;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) if (i || j) D[i][j] = Math.min(i && j ? D[i - 1][j - 1] + sub(A[i - 1], B[j - 1]) : 1e9, i ? D[i - 1][j] + GAP : 1e9, j ? D[i][j - 1] + GAP : 1e9);
  const out = A.map(() => ""), eq = (x, y) => Math.abs(x - y) < 1e-9;
  let i = n, j = m, rest = "";
  while (i || j) {
    if (i && j && eq(D[i][j], D[i - 1][j - 1] + sub(A[i - 1], B[j - 1]))) { out[--i] = B[--j] + rest; rest = ""; }
    else if (i && eq(D[i][j], D[i - 1][j] + GAP)) { out[--i] = rest; rest = ""; }
    else rest = B[--j] + rest;
  }
  if (rest && n) out[0] = rest + out[0];
  return out;
}
// 違う所の一覧 [種類, 位置, 元, 出力, 正しい綴り]。種類: 0 正・1 変えてはいけない所を変えた・2 変えたが違う形・3 変えなかった
function compare(src, out, key) {
  const M = [...full(src)], O = align(full(src), full(out)), G = align(full(src), full(key)), res = [];
  for (let k = 0; k < M.length;) {
    if (O[k] === M[k] && G[k] === M[k]) { k++; continue; }
    let e = k;
    while (e < M.length && !(O[e] === M[e] && G[e] === M[e])) e++;
    const [m, x, y] = [M, O, G].map((v) => v.slice(k, e).join(""));
    res.push([x === y ? 0 : y === m ? 1 : x === m ? 3 : 2, k, m, x, y]);
    k = e;
  }
  return res;
}

load({ sense: true }).then((engine) => {
  const sum = [0, 0, 0, 0], KIND = ["", "誤", "違", "残"];
  let names = [], title = "", lines = 0, clean = 0;
  for (const l of fs.readFileSync(file, "utf8").trimEnd().split("\n")) {
    if (l[0] === "#") { const m = l.match(/^# (.+?): (.*)$/); if (m) { title = m[1]; names = m[2].split(" ").map((name) => ({ name, always: false })); } continue; }
    const [src, key = full(src)] = l.split("\t");
    const out = convertLine(src, engine, { odoriji: false, model: true, sense: true, names: true, kyuji: false, kata: false, oldwords: false, common: false, charset: "unicode", nameList: names });
    const found = spread(key).map((k) => compare(src, out, k)).sort((a, b) => a.filter((r) => r[0]).length - b.filter((r) => r[0]).length)[0];
    lines++;
    if (!found.some((r) => r[0])) clean++;
    for (const [c, , m, x, y] of found) { sum[c]++; if (c && show) console.log(`${KIND[c]} ${title}  ${m} → ${x}(正しくは ${y})  ${src}`); }
  }
  console.log(`合計 場面 ${lines} 行  正 ${sum[0]}  残 ${sum[3]}  誤 ${sum[1] + sum[2]}  直しの要らない行 ${clean}`);
}).catch((e) => { console.error(e); process.exit(1); });
