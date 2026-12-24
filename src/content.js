// content.js — DOM 走査とテキスト置換
//
// ルビ対応: <ruby>買<rt>か</rt></ruby>う のように 1 語が複数のテキストノードに
// 割れる。これを「ラン」(同一ブロック内で連続する変換対象ノード列)にまとめ、
// 連結して解析→出力を元のノード境界へ配り直す。<rt>(ルビ読み)は単独で変換、
// <rp>(括弧)は素通し。入力欄・script 等は触らない。
"use strict";

(function () {
  const ORIGINAL = new WeakMap(); // textNode → 元(現代表記)の文字列
  const WRITTEN = new WeakMap();  // textNode → こちらが最後に書いた字。今の字がこれとも元の字とも違へば、頁が書き換へてゐる
  const GUESSED = new WeakSet();  // 元の字を推し量つたノード(extend)。COPIES にあれば、そちらを採る
  const COPIES = new Map();       // 変換した後の字 → 元の字。変換した後の頁を写しておいて出し直す頁(Turbo・htmx の「戻る」)で、もう一度変換しないやうに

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

  let kept = 0;      // COPIES の字数
  let observer = null;
  let round = 0;     // 設定が変はるたびに増やす。前の設定で頼んだ変換の返事は捨てる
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

  // value の無い <option> は、見えてゐる字がそのまま送信される
  const sendsText = (el) => el.tagName === "OPTION" && !el.hasAttribute("value");
  function inSkippable(node) {
    let el = node.parentElement;
    while (el) {
      if (SKIP_TAGS.has(el.tagName) || sendsText(el)) return true;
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
  // 常に「現代表記」を元に変換する(再処理でも二重変換にならない)。頁が書き換へたノードの控へは捨てて、今の字を元の字にする
  // (でないと動的更新を「古い原文の変換結果」で上書きし、更新を消してしまう。頁から外してゐる間の書き換へは、observer には届かない)
  function source(node) {
    const now = node.nodeValue, was = ORIGINAL.get(node), out = WRITTEN.get(node);
    if (was === undefined || now === was) return now;
    if (now === out) return was;
    forget(node);
    return extend(node, out, was) ? ORIGINAL.get(node) : now;
  }
  // 二つとも捨てる。WRITTEN だけ残ると、頁が 再生 → 停止 → 再生 と書いた時に、停止 を 再生 の元の字と思つてしまふ
  function forget(node) { ORIGINAL.delete(node); WRITTEN.delete(node); }
  function write(node, s) { WRITTEN.set(node, s); if (node.nodeValue !== s) node.nodeValue = s; }
  // 見えてゐる字(out)の後ろに書き足した字なら、元の字(was)の後ろに書き足したのと同じに扱ふ
  function extend(node, out, was) {
    const now = node.nodeValue;
    if (!out || out === was || ORIGINAL.has(node) || !now.startsWith(out)) return false;
    ORIGINAL.set(node, was + now.slice(out.length)); WRITTEN.set(node, now); GUESSED.add(node);
    return true;
  }
  function texts(nodes) {
    return Array.from(nodes).flatMap((n) => {
      if (n.nodeType === Node.TEXT_NODE) return [n];
      const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT, null), r = [];
      while (w.nextNode()) r.push(w.currentNode);
      return r;
    });
  }
  const shown = (nodes) => nodes.map((nd) => nd.nodeValue).join("");
  // el.textContent += "…"、el.innerHTML += "…" は、見えてゐる字を読んで新しいノードに入れ直す。外れたノードの控へを、字の位置で引き継ぐ
  function carry(removed, added) {
    const from = texts(removed), to = texts(added), old = shown(from);
    if (!old || !shown(to).startsWith(old)) return;    // 書き足したのではない(並べ替へた表など)
    if (to.length === 1) { extend(to[0], old, from.map(source).join("")); return; }
    if (from.some((n) => !n.nodeValue)) return;        // こちらが空にしたノード(きょ|う → けふ|)は入れ直すと無くなるので、元の字を割り当てられない
    let k = 0, at = 0;                                 // from[k] の at 字目まで配つた
    for (const n of to) {
      let was = "", got = 0;
      while (k < from.length && got < n.nodeValue.length) {
        const o = source(from[k]), len = from[k].nodeValue.length, m = Math.min(n.nodeValue.length - got, len - at);
        if (m < len && o.length !== len) return;       // 長さの変はつたノードの途中で切れた
        was += m === len ? o : o.slice(at, at + m);
        got += m; at += m;
        if (at === len) { k++; at = 0; }
      }
      extend(n, n.nodeValue.slice(0, got), was);
    }
  }
  // ランの [見えてゐる字, 元の字, ノードごとの組]。空にしたノードの元の字は、前のノードに付ける
  function record(r) {
    const parts = [];
    r.nodes.forEach((nd, i) => {
      if (nd.nodeValue || !parts.length) parts.push([nd.nodeValue, r.strings[i]]);
      else parts[parts.length - 1][1] += r.strings[i];
    });
    return [shown(r.nodes), r.strings.join(""), parts];
  }
  // 書いた後の字を COPIES に控へる。頁に初めからその字でも書いてあれば(言う と 言ふ を並べた頁)、どちらの写しか分からないので null
  function remember(list) {
    for (const [now, was, parts] of list) if (now !== was && !COPIES.has(now)) { COPIES.set(now, parts); kept += now.length + 50; }
    for (const [now, was] of list) if (now === was && COPIES.has(now)) COPIES.set(now, null);
    for (const now of COPIES.keys()) { if (kept < 1e6) break; COPIES.delete(now); kept -= now.length + 50; }   // 古い順に捨てる(次々に書き換はる頁で、際限なくふえないやうに)
  }
  // 控への無いノードのあるランが、変換した後の字の写しなら、元の字を配り直す
  function restore(r) {
    if (r.nodes.every((nd) => ORIGINAL.has(nd) && !GUESSED.has(nd))) return;
    r.nodes.forEach((nd) => GUESSED.delete(nd));
    const now = shown(r.nodes), parts = COPIES.get(now);
    if (!parts) return;
    const was = parts.map((p) => p[1]).join("");
    let at = 0;
    if (parts.length === r.nodes.length && parts.every((p, i) => p[0] === r.nodes[i].nodeValue)) r.strings = parts.map((p) => p[1]);
    else if (r.nodes.length === 1) r.strings = [was];
    else if (was.length === now.length) r.strings = r.nodes.map((nd) => was.slice(at, at += nd.nodeValue.length));
    else return;                                       // 切れ目が違ひ、長さも変はつてゐる所(合略仮名など)は、どこで切るか分からない
    r.nodes.forEach((nd, i) => { ORIGINAL.set(nd, r.strings[i]); WRITTEN.set(nd, nd.nodeValue); });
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
        if (!n.nodeValue && !source(n)) return NodeFilter.FILTER_REJECT;       // こちらが空にしたノードは残す(き|ょう → けふ|)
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
    return { runs: runs.filter((r) => shown(r.nodes) && r.strings.some((s) => JP_RE.test(s))), rtNodes };
  }

  const settings = () => ({ odoriji, model, ligature, hentaigana, kyuji, kata, oldwords, sense, common, names });

  async function process(root) {
    if (!root) return;
    const { runs, rtNodes } = build(root);
    if (!runs.length && !rtNodes.length) return;

    // 元テキストを記録(初回のみ)
    for (const r of runs) { restore(r); r.nodes.forEach((nd, i) => { if (!ORIGINAL.has(nd)) ORIGINAL.set(nd, r.strings[i]); }); }
    const bases = rtNodes.map((nd) => rubyBase(nd)), key = (i, s) => bases[i] + "\0" + s;       // 読みの控へは、親文字と組で
    rtNodes.forEach((nd, i) => {
      if (ORIGINAL.has(nd)) return;
      const was = COPIES.get(key(i, nd.nodeValue));
      ORIGINAL.set(nd, was ? was[0][1] : nd.nodeValue);
      if (was) WRITTEN.set(nd, nd.nodeValue);
    });
    const rts = rtNodes.map((nd) => source(nd));

    const mine = round;
    let res;
    try {
      res = await browser.runtime.sendMessage({
        type: "convert",
        runs: runs.map((r) => r.strings),
        rt: rts,
        rtBase: bases,
        ...settings(),
        noKyuji: kyuji || kata || oldwords ? runs.map((r) => r.han) : undefined
      });
    } catch (e) { return; }
    if (!res || mine !== round || !enabled) return;

    // 待つ間に頁が書き換へた所には書かない(observer が拾つて変換し直す)
    const same = (nd, s) => source(nd) === s;
    stopObserving();
    const done = [];
    if (res.runs) {
      runs.forEach((r, ri) => {
        if (!r.nodes.every((nd, i) => same(nd, r.strings[i]))) return;
        const outs = res.runs[ri] || [];
        r.nodes.forEach((nd, i) => { if (outs[i] !== undefined) write(nd, outs[i]); });
        done.push(record(r));
      });
    }
    if (res.rt) {
      rtNodes.forEach((nd, i) => {
        if (!same(nd, rts[i]) || res.rt[i] === undefined) return;
        write(nd, res.rt[i]);
        done.push([key(i, res.rt[i]), key(i, rts[i]), [[res.rt[i], rts[i]]]]);
      });
    }
    remember(done);
    startObserving();
    if (page.after) page.after();
    if (res.wait && res.wait.length) refine(res.wait.map((i) => runs[i]));
  }

  // 取り込んだ大きいモデルで、小さいモデルの迷つた所のあるランを少しづつ見直す(頁は先に出してある)。
  // 待つ間に頁や設定が変はつたら、変はつたノードには書かない。
  async function refine(list) {
    const mine = round, st = settings();
    for (let i = 0; i < list.length;) {
      const part = []; let n = 0;
      while (i < list.length && (!part.length || (n < 600 && part.length < 12))) { n += list[i].strings.join("").length; part.push(list[i++]); }
      const was = part.map((r) => r.nodes.map((nd) => nd.nodeValue));
      let res, k = 0;
      do {
        res = await browser.runtime.sendMessage({ type: "convert", big: true, runs: part.map((r) => r.strings), noKyuji: part.map((r) => r.han), ...st }).catch(() => undefined);
        if (!res || mine !== round || !enabled) return;
      } while (res.more && ++k < 60);                              // 長い塊は、何度かに分けて計算する
      if (res.more) continue;
      let on = false;
      part.forEach((r, k) => {
        if (!r.nodes.every((nd, j) => nd.nodeValue === was[k][j] && source(nd) === r.strings[j])) return;
        r.nodes.forEach((nd, j) => { const s = res.runs[k][j]; if (s !== undefined && s !== nd.nodeValue) { if (!on) { stopObserving(); on = true; } write(nd, s); } });
        remember([record(r)]);
      });
      if (on) { startObserving(); if (page.after) page.after(); }
    }
  }

  function revertAll() {
    if (!document.body) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) if (ORIGINAL.has(n)) write(n, source(n));
  }

  // 隣の字と一つの文を成す行内要素か(<p>会<b>おう</b>と思う)。それだけを変換すると、文の中の答へを上書きしてしまふ
  function touches(el) {
    for (; el && INLINE_TAGS.has(el.tagName); el = el.parentElement)
      for (const s of [el.previousSibling, el.nextSibling]) if (s && (s.nodeType === Node.TEXT_NODE ? s.nodeValue.trim() : INLINE_TAGS.has(s.tagName))) return true;
    return false;
  }

  function startObserving() {
    if (observer || !enabled) return;
    observer = new MutationObserver((muts) => {
      const roots = new Set(), size = new Map();
      // 長い塊に行内要素を足し続ける頁(記録・会話)では、足すたびに塊の全部を変換し直さない
      const short = (el) => { if (!size.has(el)) size.set(el, el.textContent.length); return size.get(el) < 5000; };
      for (const m of muts) {
        // observer は自前の書込み中は切断されているので、届く characterData は必ずページ側の更新
        if (m.type === "characterData") {
          if (!m.target.nodeValue) forget(m.target);   // こちらが空にしたノードと見分ける
          roots.add(nearestBlock(m.target));
        }
        if (m.removedNodes.length && m.addedNodes.length) carry(m.removedNodes, m.addedNodes);
        // こちらが空にしたノードだけが外れた(normalize)。元の字が欠けるので、その塊の控へを捨て、COPIES から取り直す
        for (const n of m.removedNodes) if (n.nodeType === Node.TEXT_NODE && !n.nodeValue && source(n)) {
          const block = INLINE_TAGS.has(m.target.tagName) ? nearestBlock(m.target) : m.target;
          texts([block]).forEach(forget); roots.add(block);
        }
        for (const added of m.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) roots.add(added.isConnected && touches(added) && short(nearestBlock(added)) ? nearestBlock(added) : added);
          else if (added.nodeType === Node.TEXT_NODE) roots.add(nearestBlock(added));
        }
      }
      const body = document.body;                    // <body> や <html> ごと取り替へる頁もある
      for (const r of roots) if (body && body.contains(r)) process(r); else if (body && r.contains(body)) process(body);
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true });
  }
  function stopObserving() { if (observer) { observer.disconnect(); observer = null; } }

  // Firefox は、拡張機能の更新の時、開いてゐる頁にも新しい版を入れ直す。前の版が変換した字を元の字と思つて
  // もう一度変換してしまふので、さういふ頁では、読み直すまで何もしない(初めて入れた時は、開いてゐる頁も変換する)。
  // 切つて入れ直した時も同じ。重い頁では、ふつうに開いても content.js が遅れて入るので、背景に開いた時刻を伝へて確かめる。
  async function reinjected() {
    const nav = performance.getEntriesByType("navigation")[0], end = nav ? nav.domContentLoadedEventEnd : 0;
    if (!end || performance.now() - end < 1000) return false;
    if (await browser.runtime.sendMessage({ type: "injected", loaded: performance.timeOrigin + end }).catch(() => false) !== true) return false;
    // 切つてゐる間に開いた頁は、まだ変換されてゐない。変換した頁には小さい っゃゅょ がほとんど残らないので、それで見分ける
    // (ふつうの頁では っゃゅょつやゆよ の半分前後が小さい。変換した頁では 1 割に届かない)
    const s = build(document.body).runs.map((r) => r.strings.join("")).join(""), count = (re) => (s.match(re) || []).length;
    const all = count(/[っゃゅょつやゆよ]/g);
    return all > 0 && count(/[っゃゅょ]/g) * 10 <= all;
  }

  async function run() {
    if (await reinjected()) { page.stale = true; return; }
    await loadSettings();
    if (!enabled) return;
    startObserving();                                // 変換を待つ間の書き換へも見る
    await process(document.body);
  }

  // popup からの設定変更。元に戻してから現在の設定で再変換する。
  async function apply() {
    round++;                                         // 途中の見直し(refine)をやめさせる
    await loadSettings();
    stopObserving();
    revertAll();
    if (enabled) { startObserving(); await process(document.body); }
    else if (page.after) page.after();
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (page.stale) return;                          // 設定画面には、変換できない頁と同じに見せる
    if (msg && msg.type === "apply") apply();
    // popup の「このサイトでは変換しない」用。タブの URL を読む権限(tabs)を求めずに済むよう、頁の側から名前を返す
    if (msg && msg.type === "site") return Promise.resolve(location.hostname);
  });

  // 変換を待つ間に離れた頁は、「戻る」で前のまま出て来るが、背景の返事は失はれてゐる。離れてゐる間に設定が変はつたかも知れない
  window.addEventListener("pageshow", async (e) => {
    if (!e.persisted || page.stale) return;
    const now = () => JSON.stringify([enabled, settings()]), was = now();
    await loadSettings();
    if (now() !== was) apply();
    else if (enabled) process(document.body);
  });

  // 変換の訳(explain.js)が使ふもの。after = 頁を変へるたびに呼ぶ関数 / stale = 更新の時に開いてゐた頁
  const page = globalThis.seikanaPage = { build, settings, enabled: () => enabled, after: null, stale: false };

  if (document.body) run();
  else window.addEventListener("DOMContentLoaded", run);
})();
