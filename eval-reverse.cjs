#!/usr/bin/env node
// eval-reverse.cjs — 歴史的 → 現代(src/engine/reverse.js)の精度を測る。
//   node eval-reverse.cjs [works] [back] [modern] [kana] [--engine DIR] [--every N] [--show N] [--json FILE] [--jobs N]
//     works  : 並行版 aozora/pairs/dev の旧仮名版を直し、新仮名版とくらべる(--pairs DIR で別の組)
//     back   : 新仮名の文を「標準」で旧仮名にし、直して元に戻るか(作品の新仮名版と luna/talk.txt。--style prewar で「戦前の本」)
//     modern : 新仮名の文をそのまま直す。変わった所は、まず誤り
//     kana   : 仮名だけで書いた語 3 万語(data/kana-words.jsonl.gz)
//   種類を書かなければ全部。--every N は N 行に 1 行だけ、--show N は誤りを多い順に N 件、--json は誤りを全部書き出す。
// 単位: 両方の版で語の境目が合う、一番小さい語の並び。仮名遣いの直しでは有り得ない違い(言葉・漢字・送り仮名の違い)と、新仮名版にもくの字点が残っている所は採点しない。
//   直 … 新仮名版と同じに直した / 余 … 直さなくてよい所を変えた / 違 … 直したが別の字 / 残 … 直さなかった / 保 … 変えなくてよい所を変えなかった
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), zlib = require("zlib");
const args = process.argv.slice(2), KINDS = ["works", "back", "modern", "kana"];
const take = (name, d) => { const i = args.indexOf(name); if (i < 0) return d; const [, v] = args.splice(i, 2); return v; };
const engine = path.resolve(take("--engine", path.join(__dirname, "src/engine"))), every = +take("--every", 1), show = +take("--show", 0), json = take("--json", null), part = take("--part", null), styleName = take("--style", "standard");
const jobs = +take("--jobs", Math.min(6, os.cpus().length)), PAIRS = path.resolve(take("--pairs", path.join(__dirname, "aozora/pairs/dev")));
const kinds = args.filter((a) => KINDS.includes(a)).length ? KINDS.filter((k) => args.includes(k)) : KINDS;
const pct = (a, b) => (100 * a / Math.max(1, b)).toFixed(2) + "%";
const works = fs.readdirSync(PAIRS).sort();

if (part === null) parent(); else child();

// ---- 分けて走らせ、足し合わせる ------------------------------------------------------------------
function parent() {
  const { spawn } = require("child_process"), n = Math.max(1, Math.ceil(jobs / kinds.length * 1.5)), list = kinds.flatMap((k) => Array.from({ length: n }, (_, i) => [k, i + "/" + n]));
  const sum = {}, errs = {}, t0 = Date.now();
  let failed = 0;
  const run = ([k, p]) => new Promise((done) => {
    const c = spawn(process.execPath, [__filename, k, "--part", p, "--engine", engine, "--every", every, "--style", styleName, "--pairs", PAIRS], { stdio: ["ignore", "pipe", "inherit"] }); let out = "";
    c.stdout.on("data", (d) => { out += d; });
    c.on("close", (code) => {
      if (code) { failed = 1; console.error("失敗:", k, p); return done(); }
      const r = JSON.parse(out), s = sum[k] = sum[k] || {}, e = errs[k] = errs[k] || new Map();
      for (const x in r.n) s[x] = (s[x] || 0) + r.n[x];
      for (const [key, g] of r.err) { const h = e.get(key) || { n: 0, ctx: [] }; h.n += g.n; h.ctx.push(...g.ctx); e.set(key, h); }
      done();
    });
  });
  (async () => {
    await Promise.all(Array.from({ length: jobs }, async () => { while (list.length) await run(list.shift()); }));
    for (const k of kinds) {
      const s = sum[k]; if (!s) continue;
      if (k === "works") {
        console.log(`旧仮名の作品   直 ${s.直}  余 ${s.余}  違 ${s.違}  残 ${s.残}  保 ${s.保}  適合率 ${pct(s.直, s.直 + s.余 + s.違)}  再現率 ${pct(s.直, s.直 + s.違 + s.残)}`);
        console.log(`  小さい仮名   直 ${s.小直}  余 ${s.小余}  残 ${s.小残}  保 ${s.小保}  適合率 ${pct(s.小直, s.小直 + s.小余)}  再現率 ${pct(s.小直, s.小直 + s.小残)}`);
        console.log(`  全部合う行   ${s.行直} / ${s.行}(${pct(s.行直, s.行)})  40 字以上の行 ${s.長直} / ${s.長}(${pct(s.長直, s.長)})  採点しない字 ${s.外}`);
      } else if (k === "kana") console.log(`仮名書きの語   違う綴り ${s.綴直} / ${s.綴}(${pct(s.綴直, s.綴)})  長さの変わる綴り ${s.長直} / ${s.長}(${pct(s.長直, s.長)})  同じ綴り ${s.同直} / ${s.同}(${pct(s.同直, s.同)})`);
      else console.log(`${k === "back" ? `旧仮名にして戻す(${styleName})` : "今の文       "}  元のままの行 ${s.行直} / ${s.行}(${pct(s.行直, s.行)})  違う所 ${s.所}(1 万字に ${(1e4 * s.所 / s.字).toFixed(1)}。片仮名 ${s.片}・小さい仮名 ${s.小}・漢字 ${s.漢}・ほか ${s.所 - s.片 - s.小 - s.漢})`);
      if (show) for (const [key, g] of [...errs[k]].sort((a, b) => b[1].n - a[1].n).slice(0, show)) console.log(`${String(g.n).padStart(6)} ${key}  ${g.ctx.slice(0, 3).join(" | ")}`);
    }
    if (json) fs.writeFileSync(json, JSON.stringify(Object.fromEntries(Object.entries(errs).map(([k, e]) => [k, [...e]]))));
    console.log(`(${Math.round((Date.now() - t0) / 1000)} 秒)`);
    process.exitCode = failed;
  })();
}

// ---- 1 つ分 --------------------------------------------------------------------------------------
function child() {
  globalThis.SK = {};
  for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js", "context-model.js", "context.js", "kyuji-table.js", "kyuji-model.js", "kyuji.js", "ruby-table.js", "ruby.js", "common-table.js", "names-table.js", "names.js", "lone-table.js", "lone.js", "kata-table.js", "kata.js",
    "oldwords-table.js", "oldwords.js", "hentai.js", "stretch.js", "bert.js", "sense.js", "reverse.js"]) require(path.join(engine, f));
  const { align, expandOdoriji } = require("./align.cjs");
  const [k, of] = part.split("/").map(Number), kind = kinds[0], n = {}, err = new Map(), big = (s) => SK.fullSizeKana(s), H = /[ぁ-ゖ]/, KUNOJI = /[〱〲〵]|／[″゛゙〃]?＼/, SM = /[っゃゅょぁぃぅぇぉゎ]/;
  const count = (x, v = 1) => { n[x] = (n[x] || 0) + v; };
  const bad = (key, ctx) => { const g = err.get(key) || { n: 0, ctx: [] }; g.n++; if (g.ctx.length < 6) g.ctx.push(ctx); err.set(key, g); };
  const run = { works: evalWorks, back: evalBack, modern: evalModern, kana: evalKana }[kind];
  for (const x of { works: "直余違残保外行長", back: "行所字片小漢", modern: "行所字片小漢", kana: "綴長同" }[kind]) n[x] = 0;
  for (const x of ["小直", "小余", "小残", "小保", "行直", "長直", "綴直", "同直"]) n[x] = 0;
  const loadTokenizer = require("./tokenizer.cjs");
  if (kind === "back") SK.senseLoadFiles(path.join(engine, "sense-model"));
  loadTokenizer(engine, (e, tok) => { if (e) throw e; run(tok); process.stdout.write(JSON.stringify({ n, err: [...err] })); });

  // a を仮名遣いの直しだけで b に出来るか(出来なければ、二つの版の言葉が違う)
  function reachable(a, b, from, to) {
    const seen = new Set();
    const f = (i, j) => {
      if (i >= to) return i === to && j === b.length;
      const key = i * 1000 + j; if (seen.has(key)) return false;
      seen.add(key);
      return SK.modernEdges(a, i, -1).concat(a[i] === "む" ? [[1, "ん"]] : []).some(([d, t]) => b.startsWith(big(t), j) && f(i + d, j + t.length));
    };
    return f(from, 0);
  }

  function evalWorks(tok) {
    works.forEach((w, wi) => {
      if (wi % of !== k) return;
      const read = (f) => expandOdoriji(fs.readFileSync(path.join(PAIRS, w, f), "utf8")), M = read("modern.txt"), O = read("hist.txt"), idx = align(big(O), big(M));
      let ls = 0, ln = -1;
      for (const line of O.split("\n")) {
        const L0 = ls; ls += line.length + 1; ln++;
        if (!H.test(line) || ln % every) continue;
        const pcs = SK.modernPieces(line, tok), end = L0 + line.length;
        let p = L0, us = L0, hs = "", ms = "", wrong = 0, scored = 0;
        pcs.forEach((q, i) => {
          hs += q.h; ms += q.m; p += q.h.length;
          const lc = us === 0 ? 0 : idx[us - 1] >= 0 ? idx[us - 1] + 1 : -1, clean = p >= O.length || (idx[p] >= 0 && (idx[p - 1] < 0 || idx[p] === idx[p - 1] + 1));
          if (!clean && i < pcs.length - 1) return;                                    // 語の境目が新仮名版の境目と合う所まで足す
          const re = p >= O.length ? M.length : idx[p], gold = lc >= 0 && re >= lc ? M.slice(lc, re) : null;
          if (H.test(hs)) {
            const hb = big(hs), mb = big(ms), gb = gold === null ? "" : big(gold);
            if (gold === null || gold.length > hs.length * 2 + 4 || KUNOJI.test(gold) || (gb !== hb && !reachable(O, gb, us, p))) count("外", hs.length);
            else {
              const what = mb === gb ? (gb === hb ? "保" : "直") : gb === hb ? "余" : mb === hb ? "残" : "違", ctx = () => O.slice(Math.max(L0, us - 10), us) + "【" + hs + "→" + ms + "】" + O.slice(p, Math.min(end, p + 8));
              count(what); scored++;
              if ("余違残".includes(what)) { wrong++; bad(what + " " + hs + "→" + ms + " ⇒ " + gold, ctx()); }
              else for (let c = 0; c < gold.length; c++) {
                const a = ms[c], b = gold[c];
                if (a === b) { if (SM.test(b)) count("小直"); else if (/[つやゆよ]/.test(b)) count("小保"); continue; }
                if (SM.test(b) && !SM.test(a)) count("小残"); else if (SM.test(a) && !SM.test(b)) count("小余");
                wrong++; bad("小 " + hs + "→" + ms + " ⇒ " + gold, ctx()); break;
              }
            }
          }
          us = p; hs = ms = "";
        });
        if (scored) { count("行"); if (!wrong) count("行直"); if (line.length >= 40) { count("長"); if (!wrong) count("長直"); } }
      }
    });
  }

  // 二つの行の違う所を数える
  function compare(want, got) {
    count("行"); count("字", want.length);
    if (want === got) return count("行直");
    const A = [...want], B = [...got], spans = [];
    if (A.length === B.length) { for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) { let j = i; while (j < A.length && A[j] !== B[j]) j++; spans.push([i, j, j]); i = j; } }
    else { let i = 0, z = 0; while (A[i] === B[i]) i++; while (z < Math.min(A.length, B.length) - i && A[A.length - 1 - z] === B[B.length - 1 - z]) z++; spans.push([i, A.length - z, B.length - z]); }
    for (const [i, a, b] of spans) {
      const x = A.slice(i, a).join(""), y = B.slice(i, b).join("");
      count("所"); if (/[ァ-ヺー]/.test(x + y)) count("片"); else if (big(x) === big(y)) count("小"); else if (/[一-鿿々]/.test(x + y)) count("漢");
      bad(x + " ⇒ " + y, A.slice(Math.max(0, i - 6), i).join("") + "【" + x + "→" + y + "】" + A.slice(a, a + 6).join(""));
    }
  }
  function* modernLines() {
    let i = 0;
    for (const w of works) for (const l of fs.readFileSync(path.join(PAIRS, w, "modern.txt"), "utf8").split("\n")) if (H.test(l) && !/[ゝゞヽヾ〳〴〱〲]|[／＼]/.test(l) && i++ % (every * 3) === 0) yield l;      // 3 行に 1 行
    for (const l of fs.readFileSync(path.join(__dirname, "luna/talk.txt"), "utf8").split("\n")) if (H.test(l) && !l.startsWith("#") && i++ % every === 0) yield l.split("\t")[0];
  }
  function evalBack(tok) {
    const st = { model: true, sense: true, names: true, kata: true, kyuji: true, oldwords: true, common: styleName === "prewar" };
    let i = 0;
    for (const l of modernLines()) if (i++ % of === k) compare(l, SK.modern(SK.convert(l, tok, styleName === "prewar", true, st), tok, { kanji: true }));
  }
  function evalModern(tok) { let i = 0; for (const l of modernLines()) if (i++ % of === k) compare(l, SK.modern(l, tok)); }      // 漢字は変えない設定で(変える設定なら、燈台 → 灯台 は正しい)

  function evalKana(tok) {
    const rows = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "data/kana-words.jsonl.gz"))).toString().split("\n").filter(Boolean);
    rows.forEach((x, i) => {
      if (i % (every * 2) || (i / (every * 2)) % of !== k) return;                                   // 2 語に 1 語
      const [m, at, g, h] = JSON.parse(x), word = m.substr(at, g.length), left = m.slice(0, at), right = m.slice(at + g.length), gold = big(h || g).replace(/[\u0001\u0002]/g, "");
      if (!gold) return;
      const c = SK.convertRun([left, word, right], tok, false, true, { model: true, names: true }), o = SK.modern(c[0] + gold + c[2], tok, { kanji: true }), key = left.slice(-2) + word + right.slice(0, 1);
      const what = gold.length !== word.length ? "長" : big(word) === gold ? "同" : "綴";
      count(what);
      if (o.includes(key)) count(what + "直"); else bad(gold + " ⇒ " + word, o.substr(Math.max(0, left.length - 3), word.length + 6));
    });
  }
}
