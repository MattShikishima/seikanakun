// check-docs.cjs — 文書どうしのリンクと、コードの注釈にある 文書「節の名」 が、本当にある所を指しているかを確かめる(npm test)。
//   節を動かしたり名前を変えたりすると、ここで分かる。よそのサイトへのリンクは見ない。
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = __dirname, SKIP = new Set(["node_modules", ".git", "web-ext-artifacts", "aozora", "dict", "vendor"]);
const docs = [], sources = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (e.name.endsWith(".md")) docs.push(f);
    else if ((/\.(c?js|mjs|py|c|sh|html|css)$/.test(e.name) || e.name === "NOTICE") && fs.statSync(f).size < 1e6) sources.push(f);
  }
})(ROOT);

// GitHub が見出しに付ける番地: 小文字にし、記号を除き、空白を - にする。同じ見出しの 2 つ目からは -1, -2
const slug = (t) => t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-");
const text = (f) => fs.readFileSync(f, "utf8").replace(/^```[^]*?^```/gm, (m) => m.replace(/[^\n]/g, ""));   // 囲みの中は見ない(行の数は保つ)
const heads = new Map(), anchors = new Map();
for (const f of docs) {
  const names = [...text(f).matchAll(/^#{1,6} (.*)$/gm)].map((m) => m[1].trim()), seen = new Map(), ids = new Set();
  for (const s of names.map(slug)) { const n = seen.get(s) || 0; seen.set(s, n + 1); ids.add(n ? `${s}-${n}` : s); }
  heads.set(f, new Set(names)); anchors.set(f, ids);
}
const bad = [];
let links = 0, notes = 0;
const line = (s, i) => s.slice(0, i).split("\n").length, rel = (f) => path.relative(ROOT, f);
for (const f of docs) {
  const s = text(f);
  for (const m of s.replace(/`[^`\n]*`/g, (c) => " ".repeat(c.length)).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    const [file, id] = m[1].split("#"), to = file ? path.resolve(path.dirname(f), decodeURIComponent(file)) : f;
    links++;
    if (!fs.existsSync(to)) bad.push(`${rel(f)}:${line(s, m.index)} ${m[1]}: ファイルが無い`);
    else if (id !== undefined && !(anchors.get(to) || new Set()).has(decodeURIComponent(id))) bad.push(`${rel(f)}:${line(s, m.index)} ${m[1]}: 節が無い`);
  }
}
for (const f of [...docs, ...sources]) {
  if (f === __filename || rel(f) === "CHANGELOG.md") continue;                      // 変更履歴は、その時の文書の話
  const s = fs.readFileSync(f, "utf8");
  for (const m of s.matchAll(/((?:[\w-]+\/)*[\w-]+\.md|README)「([^」\n]+)」/g)) {
    const name = m[1] === "README" ? "README.md" : m[1], to = [path.resolve(ROOT, name), path.resolve(path.dirname(f), name)].find((x) => heads.has(x));
    notes++;
    if (!to) bad.push(`${rel(f)}:${line(s, m.index)} ${m[0]}: 文書が無い`);
    else if (!heads.get(to).has(m[2])) bad.push(`${rel(f)}:${line(s, m.index)} ${m[0]}: 節が無い`);
  }
}
if (bad.length) { console.log(`✗ 文書の ${bad.length} か所が、無い所を指している:\n  ${bad.join("\n  ")}`); process.exit(1); }
console.log(`✓ 文書 ${docs.length} 件のリンク ${links} か所と、節を指す注釈 ${notes} か所に、切れた所は無い`);
