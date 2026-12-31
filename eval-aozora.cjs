#!/usr/bin/env node
// eval-aozora.cjs — 並行版(新仮名 modern.txt / 旧仮名 hist.txt)で「誤変換」と「変換漏れ」を分けて測る。
//
//   node eval-aozora.cjs [--engine DIR] [--no-fallback] [--model [しきい値]] [--model-js FILE] [--over しきい値] [--top N] [--json FILE] <corpusDir>...
//
//   corpusDir には modern.txt と hist.txt を置く(compare-aozora.py が作る aozora/<名前>/)。
//   --engine DIR : kana.js/lexicon.js/dict.js/convert.js を DIR から読む(旧版との A/B 比較用)。
//
// compare-aozora.py の「文字一致率」は底本間の漢字差に埋もれるので、こちらは
// 新仮名↔旧仮名を文字単位で整列し、仮名どうしが対応する位置だけを採点する:
//   TP    … 底本が変えた仮名を、同じ仮名に変えた
//   FP    … 底本が変えていない仮名を変えた(誤変換の疑い; 底本が緩い場合は正当なこともある)
//   WRONG … 底本も変えたが別の仮名(誤変換)
//   FN    … 底本が変えた仮名を変えなかった(変換漏れ)
// 小書き仮名(っゃゅょ)の大書き化と踊り字は方針の問題なので、両側を正規化して採点から外す。
"use strict";
const fs = require("fs");
const path = require("path");
const loadTokenizer = require("./tokenizer.cjs");

const args = process.argv.slice(2);
const opt = { engine: path.join(__dirname, "src/engine"), fallback: true, model: false, modelJs: null, over: undefined, unc: undefined, back: undefined, top: 40, json: null, dump: null, lines: null, dirs: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--engine") opt.engine = path.resolve(args[++i]);
  else if (a === "--no-fallback") opt.fallback = false;
  else if (a === "--model") opt.model = /^[0-9.]+$/.test(args[i + 1] || "") ? Number(args[++i]) : true; // 文脈モデルも使う(しきい値は省略可)
  else if (a === "--model-js") opt.modelJs = path.resolve(args[++i]);   // 別の重みファイルで試す
  else if (a === "--sense") opt.sense = true;                           // 仮名で書いた語の見分け(sense.js)
  else if (a === "--sense-js") opt.senseJs = path.resolve(args[++i]);   // 別の重みファイルで試す
  else if (a === "--sense-tau") opt.senseTau = Number(args[++i]);
  else if (a === "--sense-keep") opt.senseKeep = Number(args[++i]);
  else if (a === "--sense-opt") opt.senseOpt = JSON.parse(args[++i]);      // sense.js の opts をそのまま渡す(試し用)
  else if (a === "--sense-nolen") opt.senseNoLen = true;                // 長さの変わる綴りは使わない(字ごとの採点のため)
  else if (a === "--common") opt.common = true;                         // 辞書より昔の本に合はせる設定(common-table.js)
  else if (a === "--names") opt.names = true;                           // 名前も変える設定(names.js。拡張機能では既定でオン)
  else if (a === "--over") opt.over = Number(args[++i]);                // 上書きのしきい値(0 = 上書きしない)
  else if (a === "--unc") opt.unc = Number(args[++i]);                  // 「迷っている」と見る下限(0 = 使わない)
  else if (a === "--back") opt.back = Number(args[++i]);                // エンジンの変換を取り消すしきい値
  else if (a === "--gap") opt.gap = Number(args[++i]);
  else if (a === "--top") opt.top = +args[++i];
  else if (a === "--json") opt.json = args[++i];
  else if (a === "--dump") opt.dump = fs.openSync(args[++i], "w"); // 全トークンを JSONL で書き出す(規則設計の分析用)
  else if (a === "--lines") opt.lines = fs.openSync(args[++i], "w"); // 行ごとの文字単位の対応を JSONL で書き出す(モデルの学習用)
  else opt.dirs.push(a);
}
if (!opt.dirs.length) { console.error("usage: eval-aozora.cjs [--engine DIR] [--no-fallback] [--model [しきい値]] [--top N] [--json FILE] <corpusDir>..."); process.exit(1); }

globalThis.SK = {};
for (const f of ["kana.js", "lexicon.js", "dict.js", "convert.js"]) require(path.join(opt.engine, f));
for (const f of ["ruby-table.js", "ruby.js", "common-table.js", "names-table.js", "names.js", "lone-table.js", "lone.js", "stretch.js"]) if (fs.existsSync(path.join(opt.engine, f))) require(path.join(opt.engine, f));   // 括弧の中の読みと、昔の本に多い綴り
if (opt.model) { require(opt.modelJs || path.join(opt.engine, "context-model.js")); require(path.join(opt.engine, "context.js")); }
if (opt.sense) {
  // 重みは engine/sense-model.json・.bin。--sense-js に .js のファイル(export OUT.js)か、.json・.bin の頭の名前を渡せば別の重みで試せる
  require(path.join(opt.engine, "sense.js"));
  if (opt.senseJs && opt.senseJs.endsWith(".js")) require(opt.senseJs); else SK.senseLoadFiles(opt.senseJs || path.join(opt.engine, "sense-model"));
  opt.sense = Object.assign({ noLen: !!opt.senseNoLen }, opt.senseOpt || {});
  if (opt.senseTau !== undefined) opt.sense.tau = opt.senseTau;
  if (opt.senseKeep !== undefined) opt.sense.keep = opt.senseKeep;
}
{
  const co = {};
  for (const k of ["over", "back", "unc", "gap"]) if (opt[k] !== undefined) co[k] = opt[k];
  if (Object.keys(co).length) SK.CONTEXT_OPTS = co;
}

const { align, expandOdoriji, norm, isHira } = require("./align.cjs");
function evalCorpus(dir, tok) {
  const M = fs.readFileSync(path.join(dir, "modern.txt"), "utf8");
  const H0 = fs.readFileSync(path.join(dir, "hist.txt"), "utf8");
  // 新仮名版にも踊り字がある(いたゞく・こゝ)。両側とも展開してから比べる(変換器には元の行を渡す)。
  const Mn = norm(expandOdoriji(M));
  const Hn = norm(expandOdoriji(H0));
  // 出力に残った踊り字(入力のまま=変えなかった字)は、展開した新仮名の同じ位置の字とみなす
  const normConv = (p, s) => {
    const c = norm(p.conv);
    if (c.length !== p.L || !/[ゝゞヽヾ々]/.test(c)) return c;
    return c.replace(/[ゝゞヽヾ々]/g, (x, k) => Mn[s + k]);
  };
  const hidx = align(Mn, Hn);

  const st = { chars: 0, scored: 0, TP: 0, FP: 0, WRONG: 0, FN: 0, goldChanged: 0, LTP: 0, LFP: 0, LWRONG: 0, LFN: 0, LUNK: 0 };
  const groups = { FP: new Map(), WRONG: new Map(), FN: new Map(), TP: new Map(), LTP: new Map(), LFP: new Map(), LWRONG: new Map(), LFN: new Map(), LUNK: new Map() };
  const add = (kind, key, ctx) => {
    let g = groups[kind].get(key);
    if (!g) groups[kind].set(key, (g = { n: 0, ctx, more: [] }));
    g.n++;
    if (g.n > 1 && g.more.length < 7) g.more.push(ctx);
  };

  // 長さの変わる所(きょう→けふ・かじ→くわじ・がっこう→がくかう)。字ごとには比べられないので、
  // 前後を整列できた字に挟まれた仮名の範囲ごとに、底本・エンジンの出力・新仮名の 3 つを比べる。
  //   LTP 底本と同じ綴りにした / LFN 底本は長さの違う綴りだが変えなかった / LFP 底本は新仮名と同じなのに変えた /
  //   LWRONG 底本と違う綴りにした / LUNK 底本が仮名でない(漢字で書いている)所を、長さを変えて書き換えた
  const HIRA = /^[ぁ-ゖ]+$/;
  const lengthSites = (line, pieces, lineStart) => {
    const n = line.length, oc = new Array(n).fill(null), unit = new Int32Array(n).fill(-1), units = [], mark = new Uint8Array(n);
    for (const p of pieces) {
      const conv = norm(p.conv);
      if (!p.span && conv.length === p.L) { const c = normConv(p, lineStart + p.start); for (let k = 0; k < p.L; k++) oc[p.start + k] = c[k]; continue; }
      const head = p.span ? p.head || 0 : 0, tail = p.span ? p.tail || 0 : 0;
      for (let k = 0; k < head; k++) oc[p.start + k] = conv[k];
      for (let k = 0; k < tail; k++) oc[p.start + p.L - tail + k] = conv[conv.length - tail + k];
      const a = p.start + head, b = p.start + p.L - tail, mid = conv.slice(head, conv.length - tail);
      if (b <= a) continue;
      const last = units[units.length - 1];
      if (last && last.e === a && p.span && last.span) { last.e = b; last.out += mid; } else units.push({ s: a, e: b, out: mid, span: !!p.span });
      for (let k = a; k < b; k++) { unit[k] = units.length - 1; mark[k] = 1; }
    }
    for (let k = 0; k < n; k++) if (hidx[lineStart + k] < 0 && isHira(Mn[lineStart + k])) mark[k] = 1;
    for (let s = 0; s < n;) {
      if (!mark[s]) { s++; continue; }
      let e = s;
      while (e < n && mark[e]) e++;
      const S = lineStart + s, E = lineStart + e, s0 = s;
      s = e;
      const gl = S === 0 ? 0 : hidx[S - 1] + 1, gr = E >= Mn.length ? Hn.length : hidx[E];
      if ((S > 0 && hidx[S - 1] < 0) || gr < 0 || gr < gl) continue;
      const modern = Mn.slice(S, E), gold = Hn.slice(gl, gr);
      let ours = "", changedLen = false;
      for (let k = s0; k < e; k++) { if (oc[k] !== null) ours += oc[k]; else if (k === units[unit[k]].s) { ours += units[unit[k]].out; if (units[unit[k]].out.length !== units[unit[k]].e - units[unit[k]].s) changedLen = true; } }
      if (!HIRA.test(modern)) continue;
      if (ours.length === modern.length && gold.length === modern.length) continue;      // 字ごとの採点の範囲
      if (gold.length > modern.length * 2 + 4) continue;
      const ctx = Mn.slice(Math.max(lineStart, S - 8), S) + "【" + modern + "】" + Mn.slice(E, Math.min(lineStart + n, E + 8)) + " ║底本 " + Hn.slice(Math.max(0, gl - 6), gr + 6).replace(/\n/g, "⏎");
      let kind;
      if (!HIRA.test(gold)) { if (!changedLen) continue; kind = "LUNK"; }
      else if (ours === gold) kind = "LTP";
      else if (ours === modern) kind = "LFN";
      else if (gold === modern) kind = "LFP";
      else kind = "LWRONG";
      st[kind]++;
      add(kind, kind === "LFN" ? `${modern} ⇒ 底本 ${gold}` : `${modern}→${ours}` + (kind === "LTP" ? "" : ` ⇒ 底本 ${gold}`), ctx);
    }
  };

  let lineStart = 0;
  for (const line of M.split("\n")) {
    const pieces = line ? SK.analyze(line, tok, opt.fallback, opt.model, opt.sense, opt.common, opt.names) : [];
    if (opt.lines !== null && line) {
      // r: 新仮名の行(そのまま) / m: 同(正規化) / g: 底本の対応する文字(整列できない位置は \u0001) /
      // c: エンジンの出力(長さの変わるトークンは \u0001) / t: [[開始, 品詞, 活用形, 基本形], …]
      const NA = "\u0001";
      let g = "", c = "";
      const t = [];
      for (const p of pieces) {
        const s = lineStart + p.start, e = s + p.L;
        let ok = true;
        for (let i = s; i < e; i++) if (hidx[i] < 0) { ok = false; break; }
        if (ok && hidx[e - 1] - hidx[s] !== p.L - 1) ok = false;
        if (ok) for (let i = s; i < e; i++) g += Hn[hidx[i]]; else g += NA.repeat(p.L);
        const conv = normConv(p, s);
        c += conv.length === p.L ? conv : NA.repeat(p.L);
        t.push([p.start, p.t.pos + (p.t.pos_detail_1 && p.t.pos_detail_1 !== "*" ? "-" + p.t.pos_detail_1 : ""), p.t.conjugated_form || "*", p.t.basic_form && p.t.basic_form !== "*" ? p.t.basic_form : p.t.surface_form]);
      }
      const m = Mn.slice(lineStart, lineStart + line.length);
      if (g.length === m.length && c.length === m.length) fs.writeSync(opt.lines, JSON.stringify({ w: path.basename(dir), r: line, m, g, c, t }) + "\n");
    }
    if (line) lengthSites(line, pieces, lineStart);
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      const s = lineStart + p.start, e = s + p.L;
      const surf = Mn.slice(s, e);
      const conv = normConv(p, s);
      st.chars += p.L;
      // トークン全体が整列できたか
      let ok = true;
      for (let i = s; i < e; i++) if (hidx[i] < 0) { ok = false; break; }
      let gold = null;
      if (ok) { gold = ""; for (let i = s; i < e; i++) gold += Hn[hidx[i]]; if (hidx[e - 1] - hidx[s] !== p.L - 1) { ok = false; gold = null; } }
      const t = p.t;
      const tag = `${t.pos}${t.pos_detail_1 && t.pos_detail_1 !== "*" ? "-" + t.pos_detail_1 : ""}`;
      let ctx = Mn.slice(Math.max(lineStart, s - 8), s) + "【" + surf + "】" + Mn.slice(e, Math.min(lineStart + line.length, e + 8));
      if (hidx[s] >= 0) ctx += " ║底本 " + Hn.slice(Math.max(0, hidx[s] - 6), hidx[s] + p.L + 6).replace(/\n/g, "⏎");
      if (opt.dump !== null && /[ぁ-ゖ]/.test(surf)) {
        const pv = pieces[pi - 1], nx = pieces[pi + 1];
        fs.writeSync(opt.dump, JSON.stringify({ w: path.basename(dir), s: surf, c: conv, g: gold, p: tag, ct: t.conjugated_type, cf: t.conjugated_form, b: t.basic_form,
          pv: pv ? [pv.t.surface_form, pv.t.pos + "-" + pv.t.pos_detail_1, pv.t.conjugated_form] : null,
          nx: nx ? [nx.t.surface_form, nx.t.pos + "-" + nx.t.pos_detail_1] : null, r: p.rule || "", why: p.why, x: ctx }) + "\n");
      }
      if (p.span) continue;                         // 長さの変わる置き換え(lengthSites で数える)
      if (!ok) {
        // 長さが変わる変換(きょう→けふ 等)や漢字差の位置。変換した場合だけ記録(採点外)
        if (conv !== surf) add("TP", `?  ${surf}→${conv} [${tag}] (底本と整列できず)`, ctx);
        continue;
      }
      st.scored += p.L;
      if (gold !== surf) st.goldChanged++;
      if (conv === surf) {
        if (gold !== surf) { st.FN++; add("FN", `${surf} ⇒ 底本 ${gold} [${tag}${t.conjugated_type && t.conjugated_type !== "*" ? " " + t.conjugated_type : ""}]`, ctx); }
      } else if (conv === gold) {
        st.TP++; add("TP", `${surf}→${conv} [${tag}]`, ctx);
      } else if (gold === surf) {
        st.FP++; add("FP", `${surf}→${conv} [${tag}]${p.rule ? " <" + p.rule + ">" : ""}`, ctx);
      } else {
        st.WRONG++; add("WRONG", `${surf}→${conv} ⇒ 底本 ${gold} [${tag}]${p.rule ? " <" + p.rule + ">" : ""}`, ctx);
      }
    }
    lineStart += line.length + 1;
  }
  return { st, groups };
}

loadTokenizer(opt.engine, (err, tok) => {
  if (err) { console.error(err); process.exit(1); }
  const total = { chars: 0, scored: 0, TP: 0, FP: 0, WRONG: 0, FN: 0, goldChanged: 0, LTP: 0, LFP: 0, LWRONG: 0, LFN: 0, LUNK: 0 };
  const all = { FP: new Map(), WRONG: new Map(), FN: new Map(), TP: new Map(), LTP: new Map(), LFP: new Map(), LWRONG: new Map(), LFN: new Map(), LUNK: new Map() };
  for (const dir of opt.dirs) {
    if (!fs.existsSync(path.join(dir, "modern.txt")) || !fs.existsSync(path.join(dir, "hist.txt"))) continue;
    const { st, groups } = evalCorpus(dir, tok);
    const prec = st.TP / Math.max(1, st.TP + st.FP + st.WRONG), rec = st.TP / Math.max(1, st.TP + st.FN + st.WRONG);
    console.log(`${path.basename(dir).padEnd(28)} 採点${String(st.scored).padStart(7)}字  TP ${String(st.TP).padStart(6)}  FP ${String(st.FP).padStart(4)}  WRONG ${String(st.WRONG).padStart(4)}  FN ${String(st.FN).padStart(5)}  適合率 ${(prec * 100).toFixed(2)}%  再現率 ${(rec * 100).toFixed(2)}%`);
    for (const k in total) total[k] += st[k];
    for (const kind in groups) for (const [key, g] of groups[kind]) {
      const a = all[kind].get(key);
      if (a) { a.n += g.n; a.works++; if (a.more.length < 7) a.more.push(g.ctx); }
      else all[kind].set(key, { n: g.n, ctx: g.ctx, works: 1, more: g.more.slice(0, 3) });
    }
  }
  const prec = total.TP / Math.max(1, total.TP + total.FP + total.WRONG), rec = total.TP / Math.max(1, total.TP + total.FN + total.WRONG);
  console.log(`\n合計(トークン単位)  採点 ${total.scored}字  TP ${total.TP}  FP ${total.FP}  WRONG ${total.WRONG}  FN ${total.FN}  適合率 ${(prec * 100).toFixed(2)}%  再現率 ${(rec * 100).toFixed(2)}%`);
  console.log(`長さの変わる所(範囲単位、上の合計には入れない)  底本と同じ LTP ${total.LTP}  底本は新仮名のまま LFP ${total.LFP}  底本と違う LWRONG ${total.LWRONG}  変えなかった LFN ${total.LFN}  底本が漢字 LUNK ${total.LUNK}`);
  for (const kind of opt.top ? ["FP", "WRONG", "FN", "LFP", "LWRONG", "LUNK", "LTP", "LFN"] : []) {
    const rows = [...all[kind]].sort((a, b) => b[1].n - a[1].n);
    console.log(`\n--- ${kind} 上位 ${Math.min(opt.top, rows.length)} / ${rows.length} 種 ---`);
    for (const [key, g] of rows.slice(0, opt.top)) console.log(`${String(g.n).padStart(5)}  ${key}    …${g.ctx}…`);
  }
  if (opt.json) {
    const dump = {};
    for (const kind in all) dump[kind] = [...all[kind]].sort((a, b) => b[1].n - a[1].n).map(([key, g]) => ({ key, n: g.n, works: g.works, ctx: g.ctx, more: g.more }));
    fs.writeFileSync(opt.json, JSON.stringify({ total, groups: dump }, null, 1));
  }
});
