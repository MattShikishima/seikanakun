// explain.js — 変換の訳を見る。設定画面の「変換の訳を見る」を押した頁でだけ働く。
//   変はつた語に色を付け、指した(触れた)語の、元の字・どの規則で変へたか・モデルの確信を札に出す。
//   札の「違ふ」を押すと、その文と変へ方を控へる(storage.local の wrong。どこにも送らない。設定画面から写せる)。
//   頁の要素は変へない: 色は CSS.highlights、札は body の外に置く(content.js の MutationObserver にも掛からない)。
"use strict";
(function () {
  const page = globalThis.seikanaPage;
  if (!page) return;
  const NAME = "seikana-kun";
  const RULES = {
    particle: "助詞の規則", aux: "助動詞の規則", word: "語の表", okuri: "送り仮名の表", fallback: "仮名で書く和語の表", phrase: "語句の規則",
    reading: "漢字（かな）の読み", model: "前後の文からの推定", name: "名前の表", common: "昔の本に多い綴り", kyuji: "旧字体", oldword: "戦前の表記の語", kata: "片仮名の語の表", style: "変体仮名・合略仮名の設定"
  };
  let on = false, byNode = new Map(), seq = 0, card = null, shown = null, hideTimer = 0, timer = 0, busy = false, again = false, took = 0;

  function reason(m) {
    return m.rules.map((r) => r === "verb" || r === "adj" ? (r === "verb" ? "動詞" : "形容詞") + "「" + m.base + "」の規則"
      : r === "sense" ? "同じ読みの語の見分け（確信 " + Math.floor(m.p * 100) + "%）" : RULES[r] || r).join("・") || "語の表";
  }

  // 頁全体の訳を取り直す。変換と同じだけ時間が掛かるので、頁が変はる時は少し待つてまとめる
  async function refresh() {
    const n = ++seq, hl = new Highlight(), map = new Map();
    if (on && page.enabled()) {
      const { runs } = page.build(document.body);
      const ask = async (rs, big) => {
        for (let k = 0; k < 60; k++) {
          const res = await browser.runtime.sendMessage({ type: "explain", big, runs: rs.map((r) => r.strings), noKyuji: rs.map((r) => r.han), ...page.settings() }).catch(() => undefined);
          if (!res || !res.more || n !== seq) return res && res.more ? undefined : res;
        }
      };
      const paint = ({ out, marks }, r) => {
        for (const nd of r.nodes) { for (const m of map.get(nd) || []) hl.delete(m.range); map.delete(nd); }
        for (const m of marks) {
          const node = r.nodes[m.seg];
          if (node.nodeValue !== out[m.seg]) continue;       // 頁がもう書き換へた
          const range = new StaticRange({ startContainer: node, startOffset: m.at, endContainer: node, endOffset: m.at + m.len });
          hl.add(range);
          if (!map.has(node)) map.set(node, []);
          map.get(node).push({ ...m, range, text: r.strings.join("") });
        }
      };
      const res = await ask(runs, false);
      if (n !== seq) return;
      if (res) res.runs.forEach((x, i) => paint(x, runs[i]));
      swap(map); CSS.highlights.set(NAME, hl);
      // 取り込んだ大きいモデルの答えは、背景が止まると忘れられてゐる。その所のあるランは、少しづつ尋ね直して塗り直す
      const list = res && res.wait ? res.wait.map((i) => runs[i]) : [];
      (async () => {
        for (let i = 0; i < list.length; i += 8) {
          const part = list.slice(i, i + 8), more = await ask(part, true);
          if (n !== seq || !more) return;
          more.runs.forEach((x, k) => paint(x, part[k]));
        }
      })();
      return;
    }
    swap(map);
    if (on) CSS.highlights.set(NAME, hl); else CSS.highlights.delete(NAME);
  }

  // 訳を取り替へる。札を出してゐる語が同じままなら、札は消さない(時計のある頁では毎秒取り直す)
  const alike = (a, b) => a === b || (!!a && !!b && a.range.startContainer === b.range.startContainer && a.at === b.at && a.from === b.from && a.to === b.to);
  function swap(map) {
    const same = shown && (map.get(shown.range.startContainer) || []).find((m) => alike(m, shown));
    byNode = map;
    if (same) shown = same; else hide();
  }

  // 札。頁の CSP に掛からないやうに、様式は要素の style に直に書く
  const FONT = "13px/1.5 sans-serif";
  function el(tag, css, text) { const e = document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; return e; }
  function show(m, rect) {
    if (alike(shown, m)) return;
    hide(); shown = m;
    const dark = matchMedia("(prefers-color-scheme: dark)").matches, fg = dark ? "#e8e6e3" : "#222", bg = dark ? "#262626" : "#fff", mute = dark ? "#a8a49e" : "#6b6b6b", red = dark ? "#d9534a" : "#b22222";
    const host = el("div", "all:initial;position:fixed;z-index:2147483647;left:0;top:0"), root = host.attachShadow({ mode: "closed" });
    const box = el("div", `box-sizing:border-box;max-width:300px;padding:8px 10px;background:${bg};color:${fg};border:1px solid ${mute};border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.3);font:${FONT};writing-mode:horizontal-tb;text-align:left`);
    const head = el("div", 'font:17px/1.5 "Noto Serif JP","Noto Serif CJK JP","Hiragino Mincho ProN","Yu Mincho","Noto Serif Hentaigana",serif');
    head.append(el("span", `color:${mute}`, m.from), " → ", m.to);
    const btn = el("button", `font:${FONT};margin:6px 0 0;padding:2px 12px;border:1px solid ${red};border-radius:5px;background:transparent;color:${red};cursor:pointer`, "違ふ");
    btn.title = "この文と変へ方を、このブラウザの中に控へます（どこにも送りません）";
    btn.addEventListener("click", async (e) => {
      e.stopPropagation(); btn.disabled = true;
      await note(m); btn.textContent = "控へました"; btn.style.cursor = "default"; btn.style.opacity = ".7";
    });
    box.append(head, el("div", `color:${mute}`, reason(m)), btn);
    root.append(box); card = host;
    // 開いてゐる <dialog>(showModal)は何よりも手前に出て、外の物は押せない。その中に入れて、popover で一番手前に出す
    host.popover = "manual"; (m.range.startContainer.parentElement.closest("dialog:modal") || document.documentElement).append(host); host.showPopover();
    const w = box.offsetWidth, h = box.offsetHeight, x = Math.max(4, Math.min(rect.left, innerWidth - w - 8)), below = rect.bottom + 4 + h <= innerHeight;
    host.style.left = x + "px"; host.style.top = (below ? rect.bottom + 4 : Math.max(4, rect.top - h - 4)) + "px";
  }
  function hide() { clearTimeout(hideTimer); hideTimer = 0; if (card) card.remove(); card = shown = null; }

  // 前後の文の区切りまで(長い文は 80 字まで)を控へる
  async function note(m) {
    const t = m.text, end = m.start + m.from.length, a = Math.max(t.slice(0, m.start).search(/[^。！？!?\n]*$/), m.start - 80), rest = t.slice(end).search(/[。！？!?\n]/), b = rest < 0 ? t.length : end + rest + 1;
    const { wrong } = await browser.storage.local.get({ wrong: [] });
    const item = { s: t.slice(a, m.start) + "【" + m.from + "】" + t.slice(end, Math.min(b, end + 80)), to: m.to, rules: m.rules.join("+"), v: browser.runtime.getManifest().version };
    if (!wrong.some((w) => w.s === item.s && w.to === item.to)) await browser.storage.local.set({ wrong: wrong.concat(item) });
  }

  function spot(x, y) {
    let node, off;
    if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); if (c) { node = c.offsetNode; off = c.offset; } }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
    for (const m of byNode.get(node) || []) {
      if (off < m.at || off > m.at + m.len) continue;
      const r = document.createRange(); r.setStart(node, m.at); r.setEnd(node, m.at + m.len);
      for (const b of r.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return [m, b];
    }
    return null;
  }
  let frame = 0;
  function onMove(e) {
    if (frame) return;
    const { clientX: x, clientY: y, target } = e;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!on) return;
      if (card && target === card) { clearTimeout(hideTimer); hideTimer = 0; return; }
      const s = spot(x, y);
      if (s) { clearTimeout(hideTimer); hideTimer = 0; show(s[0], s[1]); }
      else if (card && !hideTimer) hideTimer = setTimeout(hide, 350);   // 札へ指を移す間は消さない
    });
  }
  // 頁が変はつた時。絶えず変はる頁でも必ず取り直すが、続けては走らせない(掛かつた時間の 4 倍は休む)
  function later() {
    if (busy) { again = true; return; }
    if (!timer) timer = setTimeout(async () => {
      timer = 0; busy = true;
      const t = performance.now();
      await refresh().catch(() => {});
      took = performance.now() - t; busy = false;
      if (again) { again = false; later(); }
    }, Math.min(5000, Math.max(400, took * 4)));
  }

  // 色を付け直す途中で離れた頁では、背景の返事は失はれてゐる。「戻る」で出て来たら初めから
  window.addEventListener("pageshow", (e) => { if (e.persisted) { busy = again = false; if (on) later(); } });
  browser.runtime.onMessage.addListener((msg) => {
    if (page.stale || !msg || (msg.type !== "explaining" && msg.type !== "explain-toggle")) return;
    if (!globalThis.CSS || !CSS.highlights) return Promise.resolve(null);   // 使へないブラウザでは設定画面にも出さない
    if (msg.type === "explain-toggle") {
      on = !on; page.after = on ? later : null;
      for (const t of ["mousemove", "click"]) document[on ? "addEventListener" : "removeEventListener"](t, onMove, { passive: true });
      document[on ? "addEventListener" : "removeEventListener"]("scroll", hide, { passive: true, capture: true });
      refresh();
    }
    return Promise.resolve(on);
  });
})();
