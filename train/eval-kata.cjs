// eval-kata.cjs — 片仮名の変換(kata.js)を、新仮名版と旧仮名版のある作品の片仮名の語で採点する。
//   node train/eval-kata.cjs PAIRS.tsv [--engine DIR] [-v N]      (PAIRS.tsv は train/katapairs.py の出力)
//   正 = 変えて底本と同じ / 残 = 変えなかったが底本は違う / 誤 = 変えたが底本は現代と同じ綴り /
//   違 = 変えたが底本は別の綴り / 保 = 変えず底本も同じ。「小書きだけ」は小書きを大書きにするだけの場合。
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
let engine = path.join(__dirname, "../src/engine"), verbose = 0, file = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--engine") engine = path.resolve(args[++i]);
  else if (args[i] === "-v") verbose = +args[++i];
  else file = args[i];
}
globalThis.SK = {};
for (const f of ["kata-table.js", "kata.js"]) require(path.join(engine, f));
const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));
const modes = { "何もしない": (w) => w, "小書きだけ": (w) => SK.fullSizeKatakana(w), "表も使う": (w) => SK.kataWord(w) };
for (const [name, f] of Object.entries(modes)) {
  const st = { 正: 0, 残: 0, 誤: 0, 違: 0, 保: 0 }, ex = [];
  for (const [m, h, n0] of rows) {
    const n = +n0, got = f(m);
    const k = got === m ? (h === m ? "保" : "残") : got === h ? "正" : h === m ? "誤" : "違";
    st[k] += n;
    if (k !== "保" && k !== "正") ex.push([n, `${k} ${m} → ${got}(底本 ${h})`]);
  }
  const ch = st.正 + st.誤 + st.違, need = st.正 + st.残 + st.違;
  console.log(`${name}: 正 ${st.正} / 残 ${st.残} / 誤 ${st.誤} / 違 ${st.違} / 保 ${st.保}   変えた語の正しさ ${(100 * st.正 / Math.max(1, ch)).toFixed(1)}%、底本と同じになった語 ${(100 * (st.正 + st.保) / Math.max(1, ch + st.残 + st.保)).toFixed(1)}%`);
  if (verbose && name === "表も使う") for (const [n, s] of ex.sort((a, b) => b[0] - a[0]).slice(0, verbose)) console.log(`  ${String(n).padStart(4)} ${s}`);
}
