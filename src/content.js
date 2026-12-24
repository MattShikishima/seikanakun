// content.js — DOM 走査とテキスト置換
//
// ルビ対応: <ruby>買<rt>か</rt></ruby>う のように 1 語が複数のテキストノードに
// 割れる。これを「ラン」(同一ブロック内で連続する変換対象ノード列)にまとめ、
// 連結して解析→出力を元のノード境界へ配り直す。<rt>(ルビ読み)は単独で変換、
// <rp>(括弧)は素通し。入力欄・script 等は触らない。
"use strict";

(function () {
  const ORIGINAL = new WeakMap(); // textNode → 元(現代表記)の文字列

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE", "KBD", "SAMP"
  ]);
  // インライン要素(またいでも同一の語になりうる)。RT/RP は本文から除外して個別処理。
  const INLINE_TAGS = new Set([
    "SPAN", "A", "B", "I", "EM", "STRONG", "RUBY", "RB", "RT", "RP", "SMALL",
    "SUP", "SUB", "U", "S", "MARK", "FONT", "WBR", "ABBR", "CITE", "Q",
    "BDI", "BDO", "DFN", "DATA", "TIME", "VAR", "LABEL", "OUTPUT", "INS", "DEL", "NOBR"
  ]);
  const JP_RE = /[ぁ-ゖァ-ヺ一-鿿㐀-䶿]/; // 仮名か漢字を含む(旧字体の設定では漢字だけの文も対象になる)

  let observer = null;
  let enabled = true; // この頁で変換するか(設定が入っていて、「このサイトでは変換しない」に入っていない)
  let odoriji = false;
  let model = true; // 文脈モデル(辞書に無い語を文脈から推定)
  let ligature = false; // 合略仮名(ゟ・𛄣 等)
  let hentaigana = false; // 助詞の変体仮名(𛂦・𛂋)
  let kyuji = false; // 旧字体(國・學・辯)
  let kata = true; // 片仮名も変換する(インターネツト・ラヂオ)
  let oldwords = false; // 戦前の表記の語に戻す(颱風・綜合・改竄)
  let sense = true;  // 仮名で書いた語を見分ける(こうえん → こうゑん / かうえん)
  let names = true; // 仮名で書いた名前も変える(ゐのうへ・かをり)
  let common = false; // 昔の本に多い綴りを優先する(ずゐぶん・どぜう)
  const DEFAULTS = { enabled: true, odoriji: false, model: true, ligature: false, hentaigana: false, kyuji: false, kata: true, oldwords: false, sense: true, common: false, names: true, offSites: [] };
  async function loadSettings() {
    const r = await browser.storage.local.get(DEFAULTS);
    enabled = r.enabled && !(location.hostname && r.offSites.includes(location.hostname));
    odoriji = r.odoriji;
    model = r.model;
    ligature = r.ligature;
    hentaigana = r.hentaigana;
    kyuji = r.kyuji;
    kata = r.kata;
    oldwords = r.oldwords;
    sense = r.sense;
    common = r.common;
    names = r.names;
  }

  function inSkippable(node) {
    let el = node.parentElement;
    while (el) {
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.isContentEditable) return true;
      el = el.parentElement;
    }
    return false;
  }
  function inRtRp(node) {
    let el = node.parentElement;
    while (el) {
      if (el.tagName === "RT" || el.tagName === "RP") return el.tagName;
      el = el.parentElement;
    }
    return null;
  }
  function nearestBlock(node) {
    let el = node.parentElement;
    while (el && INLINE_TAGS.has(el.tagName)) el = el.parentElement;
    return el || document.body;
  }
  // 中国語・韓国語と明示された部分(lang="zh-CN" 等)の漢字は旧字体にしない(国→國 は日本語の話)
  function foreignHan(node) {
    const el = node.parentElement && node.parentElement.closest("[lang]");
    return !!el && /^(zh|ko|yue|vi)\b/i.test(el.getAttribute("lang") || "");
  }
  // 常に「現代表記」を元に変換する(再処理でも二重変換にならない)
  function source(node) {
    return ORIGINAL.has(node) ? ORIGINAL.get(node) : node.nodeValue;
  }
  // ルビの読み(rt の中のテキストノード)の親文字。読みの歴史的仮名は親文字で決まる(学校《がっこう》→ がくかう)。
  //   <ruby>東京<rp>(</rp><rt>とうきょう</rt><rp>)</rp></ruby>          → 東京
  //   <ruby>東<rt>とう</rt>京<rt>きょう</rt></ruby>                      → 東 / 京(直前の rt より後ろ)
  //   <ruby><rb>東</rb><rb>京</rb><rt>とう</rt><rt>きょう</rt></ruby>    → 東 / 京(親文字と読みが同数)
  // 分からない形(rtc・読みが複数ノード)は ""(これまでどおり読みだけで変換)。
  function rubyBase(node) {
    const rt = node.parentElement ? node.parentElement.closest("rt") : null;
    const ruby = rt && rt.parentElement;
    if (!ruby || ruby.tagName !== "RUBY" || rt.childNodes.length !== 1) return "";
    const isRt = (n) => n.nodeType === Node.ELEMENT_NODE && n.tagName === "RT";
    const text = (n) => {
      if (n.nodeType === Node.TEXT_NODE) return source(n);
      if (n.nodeType !== Node.ELEMENT_NODE || n.tagName === "RT" || n.tagName === "RP" || n.tagName === "RTC") return "";
      let s = "";
      for (const c of n.childNodes) s += text(c);
      return s;
    };
    const sib = Array.from(ruby.childNodes).filter((n) => isRt(n) || text(n).trim());
    const at = sib.indexOf(rt);
    if (at < 0) return "";
    let a = at, b = at;
    while (a > 0 && isRt(sib[a - 1])) a--;                 // 連続した読みの並び a..b
    while (b + 1 < sib.length && isRt(sib[b + 1])) b++;
    let c = a;
    while (c > 0 && !isRt(sib[c - 1])) c--;                // その前の親文字 c..a-1
    const bases = sib.slice(c, a);
    if (a === b) return bases.map(text).join("").trim();
    return bases.length === b - a + 1 ? text(bases[at - a]).trim() : "";
  }

  // root 以下から、変換対象のランと ルビ読みノードを集める
  function build(root) {
    const runs = [];
    const rtNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue) return NodeFilter.FILTER_REJECT;
        if (inSkippable(n)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let cur = null, curBlock = null, n;
    while ((n = walker.nextNode())) {
      const rt = inRtRp(n);
      if (rt === "RP") continue;                       // ルビ括弧は素通し(ランを切らない)
      if (rt === "RT") { if (JP_RE.test(source(n)) && !foreignHan(n)) rtNodes.push(n); continue; } // 読みは個別
      const blk = nearestBlock(n);
      if (cur && blk === curBlock) {
        cur.nodes.push(n); cur.strings.push(source(n));
      } else {
        cur = { nodes: [n], strings: [source(n)], han: foreignHan(n) };
        curBlock = blk;
        runs.push(cur);
      }
    }
    return { runs: runs.filter((r) => r.strings.some((s) => JP_RE.test(s))), rtNodes };
  }

  const settings = () => ({ odoriji, model, ligature, hentaigana, kyuji, kata, oldwords, sense, common, names });

  async function process(root) {
    if (!root) return;
    const { runs, rtNodes } = build(root);
    if (!runs.length && !rtNodes.length) return;

    // 元テキストを記録(初回のみ)
    for (const r of runs) r.nodes.forEach((nd, i) => { if (!ORIGINAL.has(nd)) ORIGINAL.set(nd, r.strings[i]); });
    for (const nd of rtNodes) if (!ORIGINAL.has(nd)) ORIGINAL.set(nd, nd.nodeValue);

    let res;
    try {
      res = await browser.runtime.sendMessage({
        type: "convert",
        runs: runs.map((r) => r.strings),
        rt: rtNodes.map((nd) => source(nd)),
        rtBase: rtNodes.map((nd) => rubyBase(nd)),
        ...settings(),
        noKyuji: kyuji || kata || oldwords ? runs.map((r) => r.han) : undefined
      });
    } catch (e) { return; }
    if (!res) return;

    stopObserving();
    if (res.runs) {
      runs.forEach((r, ri) => {
        const outs = res.runs[ri] || [];
        r.nodes.forEach((nd, i) => { if (outs[i] !== undefined && outs[i] !== nd.nodeValue) nd.nodeValue = outs[i]; });
      });
    }
    if (res.rt) {
      rtNodes.forEach((nd, i) => { if (res.rt[i] !== undefined && res.rt[i] !== nd.nodeValue) nd.nodeValue = res.rt[i]; });
    }
    startObserving();
    if (page.after) page.after();
    if (res.wait && res.wait.length) refine(res.wait.map((i) => runs[i]));
  }

  // 取り込んだ大きいモデルで、小さいモデルの迷つた所のあるランを少しづつ見直す(頁は先に出してある)。
  // 待つ間に頁や設定が変はつたら、変はつたノードには書かない。
  let round = 0;
  async function refine(list) {
    const mine = round, st = settings();
    for (let i = 0; i < list.length;) {
      const part = []; let n = 0;
      while (i < list.length && (!part.length || (n < 600 && part.length < 12))) { n += list[i].strings.join("").length; part.push(list[i++]); }
      const was = part.map((r) => r.nodes.map((nd) => nd.nodeValue));
      const res = await browser.runtime.sendMessage({ type: "convert", big: true, runs: part.map((r) => r.strings), noKyuji: part.map((r) => r.han), ...st }).catch(() => undefined);
      if (!res || mine !== round || !enabled) return;
      let on = false;
      part.forEach((r, k) => {
        if (!r.nodes.every((nd, j) => nd.nodeValue === was[k][j] && source(nd) === r.strings[j])) return;
        r.nodes.forEach((nd, j) => { const s = res.runs[k][j]; if (s !== undefined && s !== nd.nodeValue) { if (!on) { stopObserving(); on = true; } nd.nodeValue = s; } });
      });
      if (on) { startObserving(); if (page.after) page.after(); }
    }
  }

  function revertAll() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) if (ORIGINAL.has(n)) n.nodeValue = ORIGINAL.get(n);
  }

  function startObserving() {
    if (observer || !enabled || !document.body) return;
    observer = new MutationObserver((muts) => {
      const roots = new Set();
      for (const m of muts) {
        // observer は自前の書込み中は切断されているので、届く characterData は
        // 必ずページ側の更新。古い ORIGINAL を捨てて新しい本文を基準に取り直す
        // (でないと動的更新を「古い原文の変換結果」で上書きし、更新を消してしまう)。
        if (m.type === "characterData") { ORIGINAL.delete(m.target); roots.add(nearestBlock(m.target)); }
        for (const added of m.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) roots.add(added);
          else if (added.nodeType === Node.TEXT_NODE) roots.add(nearestBlock(added));
        }
      }
      for (const r of roots) process(r);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function stopObserving() { if (observer) { observer.disconnect(); observer = null; } }

  async function run() {
    await loadSettings();
    if (!enabled) return;
    await process(document.body);
    startObserving();
  }

  // popup からの設定変更。元に戻してから現在の設定で再変換する。
  async function apply() {
    round++;                                         // 途中の見直し(refine)をやめさせる
    await loadSettings();
    stopObserving();
    revertAll();
    if (enabled) { await process(document.body); startObserving(); }
    else if (page.after) page.after();
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "apply") apply();
    // popup の「このサイトでは変換しない」用。タブの URL を読む権限(tabs)を求めずに済むよう、頁の側から名前を返す
    if (msg && msg.type === "site") return Promise.resolve(location.hostname);
  });

  // 変換の訳(explain.js)が使ふもの。after = 頁を変へるたびに呼ぶ関数
  const page = globalThis.seikanaPage = { build, settings, enabled: () => enabled, after: null };

  if (document.body) run();
  else window.addEventListener("DOMContentLoaded", run);
})();
