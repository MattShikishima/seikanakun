#!/usr/bin/env node
// shake.cjs — せりふを少しだけ揺らして、変換が崩れる所を探す。
//   node luna/shake.cjs [揺らし方 …] [--file 文のファイル]
// 「待っています。」と「待っていますっ！」、「入口にいた」と「入口に……いた」、「先生がいるの」と「先生いるの」は、同じ綴りになるはず。
// 元の文の変換結果に同じ揺らしをかけた物と、揺らした文の変換結果をくらべ、違う所を出す。正しい綴りの一覧は要らない。
// 違う所がどれも誤りとは限らない(元の文の方が誤っていて直ることも、本当に決められなくなることもある)。読んで決める。
// 文は、調整用の作品の「」の中(既定)か、--file の 1 行 1 文。
"use strict";
const fs = require("fs"), path = require("path"), { load, ROOT } = require("./engine.cjs");

const END = /[。！？!?…]+$/;
const VOWEL = ["あかさたなはまやらわがざだばぱ", "いきしちにひみりぎじぢびぴ", "うくすつぬふむゆるぐずづぶぷん", "えけせてねへめれげぜでべぺ", "おこそとのほもよろをごぞどぼぽ"];
const small = (s) => { const k = VOWEL.findIndex((r) => r.includes(s[s.length - 1])); return k < 0 ? "" : "ぁぃぅぇぉ"[k]; };
const full = (s) => s.replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1));
// 終わりを替える。null = その文には使わない
const TAIL = {
  "！": () => "！", "？": () => "？", "……": () => "……", "～": () => "～", "ー！": () => "ー！", "っ！": () => "っ！", "ーっ！": () => "ーっ！",
  "ぅ！": (l) => (small(l) ? small(l) + "！" : null), "ぅっ！": (l) => (small(l) ? small(l) + "っ！" : null)
};
// 途中を替える: 助詞の後に入れる・助詞を抜く
const GAP = { "に……": "……", "に、": "、", "に　": "　" };
const KINDS = [...Object.keys(TAIL), ...Object.keys(GAP), "が抜き", "あの、", "そ、"];

const args = process.argv.slice(2), at = args.indexOf("--file"), file = at < 0 ? null : args.splice(at, 2)[1];
const kinds = args.length ? args : KINDS;
if (kinds.some((k) => !KINDS.includes(k))) { console.error("揺らし方: " + KINDS.join(" ")); process.exit(1); }

function sentences() {
  if (file) return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
  const dir = path.join(ROOT, "aozora/pairs/dev"), out = [];
  for (const d of fs.readdirSync(dir).sort()) for (const [, s] of fs.readFileSync(path.join(dir, d, "modern.txt"), "utf8").matchAll(/「([^「」\n]{6,80})」/g)) if (/[ぁ-ゖ]/.test(s) && !/[《》〔〕※]/.test(s)) out.push(s);
  return out;
}

load({ sense: true }).then(({ SK, tokenizer }) => {
  const style = { model: true, sense: true, names: true }, run = (parts) => SK.convertRun(parts, tokenizer, false, true, { ...style });
  const list = sentences();
  // [揺らした文, あるべき結果]
  const shake = (kind, l) => {
    const body = l.replace(END, "");
    if (TAIL[kind]) { const t = TAIL[kind](body); return t && /[ぁ-ゖ一-鿿々]$/.test(body) ? [body + t, run([body + "。"])[0].slice(0, -1) + full(t)] : null; }
    if (kind === "あの、") return [kind + l, kind + run([l])[0]];
    if (kind === "そ、") return /^[ぁ-ゖ](?<![ぁぃぅぇぉっゃゅょん])/.test(l) ? [l[0] + "、" + l, l[0] + "、" + run([l])[0]] : null;
    const spots = [], t = tokenizer.tokenize(l);
    let p = 0;
    t.forEach((x, i) => {
      const s = x.surface_form, pv = t[i - 1], nx = t[i + 1], end = p + s.length;
      if (nx && x.pos === "助詞" && !/^(?:助詞|助動詞|記号)$/.test(nx.pos)) {
        if (kind === "が抜き" ? pv && pv.pos === "名詞" && pv.pos_detail_1 !== "非自立" && /^[がはを]$/.test(s) : !/^[てでば]$/.test(s) && !/^(?:非自立|接尾)$/.test(nx.pos_detail_1)) spots.push([p, end]);
      }
      p = end;
    });
    if (!spots.length) return null;
    const [a, b] = spots[l.length % spots.length];                          // 文ごとに 1 か所。いつも同じ所
    if (kind === "が抜き") { const r = run([l.slice(0, a), l.slice(a, b), l.slice(b)]); return [l.slice(0, a) + l.slice(b), r[0] + r[2]]; }
    return [l.slice(0, b) + GAP[kind] + l.slice(b), run([l.slice(0, b), l.slice(b)]).join(GAP[kind])];
  };
  for (const kind of kinds) {
    let n = 0, bad = 0;
    for (const l of list) {
      const pair = shake(kind, l);
      if (!pair) continue;
      n++;
      const [got, want] = [run([pair[0]])[0], pair[1]];
      if (got === want) continue;
      bad++;
      let a = 0, e = 0;
      while (got[a] === want[a]) a++;
      while (e < Math.min(got.length, want.length) - a && got[got.length - 1 - e] === want[want.length - 1 - e]) e++;
      console.log(`${kind}  …${got.slice(Math.max(0, a - 16), a)}【${want.slice(a, want.length - e)} → ${got.slice(a, got.length - e)}】${got.slice(got.length - e, got.length - e + 12)}`);
    }
    console.log(`合計 ${kind}: ${n} 文のうち ${bad} 文`);
  }
}).catch((e) => { console.error(e); process.exit(1); });
