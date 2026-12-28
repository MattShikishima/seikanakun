// signfont.js — 変体仮名の字と濁点が、頁の中で正しく見えるやうにする(content.js・設定の画面・ウェブ版が使ふ)
//
// 濁点の付いた変体仮名には一字の符号が無く、字と濁点(U+3099。半濁点は U+309A)の二つで書く。並べ方はフォント次第で、濁点が次の字に載るフォントや、
// 縦書きで崩れるフォントが多い。それで、頁の書体の並びごとに、ブラウザの出す形を測つてから(measure)、足りない所だけを直す:
//   1. そのままで正しい並び            → 何もしない(頁にも書かない)
//   2. 濁点だけが悪い                  → 濁点のある段落だけ、字形の同じ別のフォントがパソコンにあれば、それを使ふ(LOCAL)
//   3. 字が無い・2 のフォントも無い・縦書き → 拡張機能に入れてある小さいフォントを使ふ(PACK。頁の字がゴシックなら、線の少し太い THICK)
// 2 と 3 では、字のある要素に目印(MARK)を付け、こちらのスタイルシートで、頁の並びの頭に名前を一つ足す。要素の style には書かない
// (書くと、頁の 明朝/ゴシック の切り替へが効かなくなり、頁が写した時に編集欄にも残る)。
// 末尾でなく頭に足すのは、serif のやうな総称の中に、濁点の悪いフォントが既に入つてゐることがあるため(Linux の Firefox)。
// unicode-range が変体仮名と濁点だけなので、ほかの字と行の高さは変はらない。
"use strict";

// get: 小さいフォントを貰ふ関数。答へは [太さの範囲, 中身(base64 か ArrayBuffer), ゴシックの頁のための物か(無ければ、明朝の頁にもゴシックの頁にも使ふ)] の組
// MARK: 目印の名。ウェブ版は別の名にする(拡張機能の入つたブラウザで開くと、互ひの目印を取つてしまふ)
// redo: 頁が書体を変へて、字の出なくなつた要素を渡す関数(content.js が変換し直し、ふつうの仮名に戻す)
function seikanaFont(get, { MARK = "data-seikana-font", redo = null } = {}) {
  const LOCAL = "SeikanakunLocal", PACK = "SeikanakunHentaigana", THICK = "SeikanakunHentaiganaGothic", NAMES = [LOCAL, PACK, THICK];
  // 仮名と字の組。engine/hentai.js の書き方に出る字の全部で、src/fonts/ の字と同じ(train/hentaigana.py。npm test が比べる)
  const SIGNS = "お𛀕か𛀙か𛀚き𛀦け𛀳さ𛀾さ𛁁し𛁈す𛁍す𛁏そ𛁚た𛁞た𛁠つ𛁭な𛂁な𛂂に𛂌は𛂞は𛂦ふ𛂲ほ𛃀ま𛃂ま𛃅み𛃉も𛃙も𛃚や𛃝ゆ𛃥り𛃲り𛃶れ𛄀わ𛄌を𛄗";
  const KANA = new Map(Array.from(SIGNS.matchAll(/(.)(.)/gu), (m) => [m[2], m[1]])), ALL = Array.from(KANA.keys()), ANY = `[${ALL.join("")}]`;
  const DOTS = ["\u3099", "\u309A"], DOT = `[${DOTS.join("")}]`;              // 濁点・半濁点
  const plainOf = (c, d) => (KANA.get(c) + d).normalize("NFC");              // 字と点 → ふつうの仮名(が・ぱ)
  const PAIRS = DOTS.map((d) => ALL.filter((c) => plainOf(c, d).length === 1).map((c) => c + d));      // 点の付く字(か さ た は 行)
  const EMPTY = "\u{1B12F}";                         // 字の無い符号。フォントに無い字の見え方(箱)を知るため
  const SIGN = new RegExp(ANY, "u"), VOICED = new RegExp(ANY + DOT, "u");
  const RANGE = ALL.concat(DOTS).map((c) => "U+" + c.codePointAt(0).toString(16)).join();
  // 濁点の正しく付く、パソコンにあるかもしれないフォント。UniHentaiKana は、濁点の悪い 一点明朝正字(I.Ming Seiji)と字形が同じ
  const INSTALLED = 'local("UniHentaiKana-Regular"), local("UniHentaiKana Regular")';

  const FACES = { [LOCAL]: [], [PACK]: [], [THICK]: [] };
  const LISTS = [];             // 番号 → [足す名前, 頁の並び]。増やすだけなので、頁が写した目印の番号も、いつまでも通じる
  const RULES = new Set();      // もう書いた規則("番号 要素名")
  const WAYS = new Map();       // 太さ・向き・頁の並び → 足す名前
  const GOTHIC = new Map();     // 太さと頁の並び → 字がゴシックか
  const PROBES = new Map();     // 種類(kind)→ その代表の要素。頁が書体や 縦書き/横書き を変へたかどうかは、代表だけで見る
  const PLAIN = new Map();      // 同じく、目印の要らなかつた要素の代表 → [要素, その時の答へ(way)]。縦書きに変はれば、要るやうになる
  let mine = new WeakSet();     // name で見た要素。頁が innerHTML や cloneNode で写した要素には、目印はあつても、ここには無い
  let main = null, trial = null;       // 目印 "3" の規則 / 代表("p3")の規則。代表だけを外して読めるやうに、分けてある
  let loading = null, asking = false, watch = null, timer = 0, deep = 0, next = 0, keep = 0, last = 0, cost = 0;

  // 測るための canvas。頁に入れないので、頁には何も起こらない
  const sketch = (more) => { const c = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas"); c.width = c.height = 140; return c.getContext("2d", more); };
  // 並び list で字がどう出るか。canvas の使へない頁では「無い」と同じに見る。太さも頁のままにする(違へば、頁の使はない太さのウェブフォントまで取りに行く)
  function measure(list, weight = 400) {
    const c = sketch(), signs = [], lacks = { signs, missing: true, good: false };
    if (!c) return lacks;
    c.font = weight + " 100px " + list;
    const box = (s) => { const m = c.measureText(s); return [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent]; };
    const none = String(box(EMPTY));
    for (const x of ALL) { const b = box(x); if (String(b) === none) return lacks; signs.push(b); }      // 一字でも無ければ、使はない(二つの字形が混ざる)
    // 点が、字の右肩からどれだけ出るか。正しいフォントでは -3〜31(幅の広い字では、出ないこともある)。次の字に載れば 117、真ん中や左に寄れば、どの字でも 0
    const outs = (ps) => ps.map((p) => { const a = signs[ALL.indexOf(p.slice(0, 2))], b = box(p); return Math.abs(b[0] - a[0]) < 5 ? b[2] - a[2] : 99; });
    return { signs, missing: false, good: PAIRS.map(outs).every((o) => o.every((x) => x > -6 && x < 45) && o.filter((x) => Math.abs(x) < 1).length <= o.length / 4) };
  }
  // 字形が同じか。幅(初めの数)は比べない。太字のフォントが無い時に Firefox が作る太字は、パソコンのフォントでだけ幅が 2 ふえる
  const alike = (a, b) => a.signs.every((x, i) => x.every((v, k) => !k || Math.abs(v - b.signs[i][k]) < 3));

  // 並び list の日本語の字は、ゴシックか。十 を書いてみて、縦の線と横の線の太さを比べる(ゴシックは 1.0〜1.1 倍、明朝は 2.4〜2.9 倍)。
  // 線の細いゴシック(font-weight: 200 など。ふつうは 7.9、Light は 5.0)には、THICK は太すぎるので、明朝と同じに見る。
  // 線と見えない答へ(canvas を読ませない設定では、白一色か出たらめの色になる)なら、明朝と同じに見る
  function strokes(list, weight = 400) {
    const n = 140, c = sketch({ willReadFrequently: true }), rows = new Array(n).fill(0), cols = new Array(n).fill(0);
    c.font = weight + " 100px " + list; c.fillText("十", 20, 110);
    const d = new Uint8ClampedArray(c.getImageData(0, 0, n, n).data);      // 写してから読む(Firefox は、頁の側の配列を一つづつ読ませない)
    for (let i = 0; i < n * n; i++) { const a = d[i * 4 + 3] / 255; rows[Math.floor(i / n)] += a; cols[i % n] += a; }
    const line = (l) => { const s = l.filter((v) => v > .5).sort((p, q) => p - q); return [s[s.length >> 1], s[s.length - 1]]; };      // [線の太さ, 交はる線の長さ]
    const [[v, wide], [h, tall]] = [rows, cols].map(line);
    return Math.min(v, h) > 5.5 && Math.max(v, h) < 30 && Math.min(wide, tall) > 60 && Math.max(wide, tall) < 110 && v / h < 1.6;
  }
  // 頁のウェブフォントの、まだ届いてゐない物は、名前を除いて見る(書けば、頁の頼んでゐない物まで取りに行く)。届いたら見直す(EVENTS の loadingdone)
  function gothic(list, weight) {
    const key = [weight, list].join();
    if (!GOTHIC.has(key)) {
      let is = false, seen = list;
      try {
        if (!document.fonts.check(weight + " 100px " + list, "十")) {
          const bare = (s) => s.trim().replace(/^["']|["']$/g, "").toLowerCase(), web = new Set(Array.from(document.fonts, (f) => bare(f.family)));
          seen = (list.match(/"[^"]*"|[^,]+/g) || []).filter((s) => s.trim() && !web.has(bare(s))).join();
        }
        is = strokes(seen, weight);
      } catch (e) { /* 見分けられない */ }
      GOTHIC.set(key, is);
    }
    return GOTHIC.get(key);
  }

  function use(font) {
    for (const f of FACES[font]) if (!document.fonts.has(f)) document.fonts.add(f);
    return FACES[font].length > 0;
  }
  // 並び list に足す名前。"" = 足さなくてよい / null = 何を足しても出ない(頁のフォントを使はない設定など)。縦書きで正しく並ぶフォントは見つかつてゐない
  function way(list, weight, vertical) {
    const key = [weight, vertical, list].join(), add = (font) => use(font) && measure(font + ", " + list, weight);
    if (!WAYS.has(key)) {
      const own = vertical ? null : measure(list, weight);
      let to = own && own.good ? "" : null, r;
      if (own && !own.good && !own.missing && (r = add(LOCAL)) && r.good && alike(own, r)) to = LOCAL;
      if (to === null && (r = add(PACK)) && r.good) to = PACK;
      WAYS.set(key, to);                             // 後で測り直さない。一つの頁に二つの字形が混ざらないやうに
    }
    // 太字でも THICK にする(中の太字は同じ物)。頁が後から太さだけを変へた時(:hover・既読の印)に、名前を替へずに済む
    return WAYS.get(key) === PACK && FACES[THICK].length && gothic(list, weight) ? THICK : WAYS.get(key);
  }

  // フォントを読んでおく。変換を頼むのと同時に呼び、答へを書く前に必ず待つ(字の無い答へでも。でないと、後の答へが先の答へを追ひ越す)。
  // 背景から字として貰ふので、頁の CSP に掛からず、web_accessible_resources も要らない
  function ready() {
    if (loading) return loading;
    // Firefox は、起動して 1〜2 秒の間、まだ読んでゐないフォントの字を「無い」と答へる。一度尋ねると読み始める。
    // それまでの頁には PACK を使ひ、読み終はつた頃に一度だけ測り直して、パソコンのフォントで足りれば、それに戻す
    if (measure("serif").missing) setTimeout(() => { if (!measure("serif").missing) { WAYS.clear(); GOTHIC.clear(); again(); } }, 2500);
    return loading = (async () => {
      asking = true;
      const got = await Promise.resolve(get()).catch(() => null);
      asking = false;
      const load = async (font, src, more) => { try { FACES[font].push(await new FontFace(font, src, { unicodeRange: RANGE, ...more }).load()); } catch (e) { /* 入つてゐない */ } };
      if (!got) loading = null;                      // 次の変換の時に、もう一度頼む
      await Promise.all([FACES[LOCAL].length ? null : load(LOCAL, INSTALLED), ...(got || []).flatMap(([weight, b64, thick]) => { const data = typeof b64 === "string" ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer : b64; return [thick !== true && load(PACK, data, { weight }), thick !== false && load(THICK, data, { weight })]; })]);
      WAYS.clear();
    })();
  }

  // 返事を待つ間に離れた頁では、返事は失はれてゐる。「戻る」で出て来たら、次に頼み直す(でないと、いつまでも待つ)
  function retry() { if (asking) loading = null; }

  // スタイルシートを頁に付ける。document.open() や adoptedStyleSheets の書き直しで外れることがあるので、使ふたびに確かめる
  function attach() {
    if (!main) { main = new CSSStyleSheet(); trial = new CSSStyleSheet(); RULES.clear(); }
    const on = document.adoptedStyleSheets;
    for (const s of [main, trial]) if (!Array.from(on).includes(s)) on.push(s);
    for (const font of NAMES) if (LISTS.some((l) => l[0] === font)) use(font);
  }
  function bared(sheets, f) {                        // こちらの規則を外して読む。同じ仕事の中で戻すので、画面には出ず、頁にも伝はらない
    const set = (v) => { if (main) for (const s of sheets) s.disabled = v; };
    set(true);
    try { return f(); } finally { set(false); }
  }
  // 頁の決めた並び。親の目印から受け継いだこちらの名前は取る
  const OURS = new RegExp(`^(?:"?(?:${NAMES.join("|")})"?,\\s*)+`);
  // 四つ目は、目印を付けない所: 閉ぢた <select> は <option> でなく <select> の書体で字を出し(一覧は頁の外で描く)、
  // 部品(shadow DOM)の中へ差し込まれる字は、親でなく <slot> の周りの書体を受け継ぐ。"monospace" だけの並びは、名前を足すと字の大きさが変はる
  // (13px → 16px。大きさも書けば、頁の 文字の大きさ のボタンが効かなくなる)。ブラウザが自分で正しく出す時だけ、字を使ふ
  function read(el) {
    const at = real(el), s = getComputedStyle(at), f = s.fontFamily.replace(OURS, "");
    return [f, Math.round(s.fontWeight / 100) * 100 || 400, s.writingMode !== "horizontal-tb", at !== el || f === "monospace"];
  }
  function real(el) {
    if (/^option$/i.test(el.localName)) return el.closest("select") || el;
    let root = el.shadowRoot;                        // 閉ぢた部品の中は、Firefox では要素に、Chrome では browser.dom に尋ねる
    if (!root && el.localName.includes("-")) try { const { dom } = globalThis.browser || {}; root = el.openOrClosedShadowRoot || (dom && dom.openOrClosedShadowRoot(el)); } catch (e) { /* <font-face> など、HTML でない要素 */ }
    return (root && root.querySelector("slot:not([name])")) || el;
  }
  const choose = ([list, weight, vertical, fixed], s) => { const to = way(list, weight, vertical); return fixed && wants(to, s) ? null : to; };
  // 番号だけの違ふ id・class(c1・c2)は同じ種類と見る。代表は LIMIT まで。頁が次々に取り替へる要素(会話・コメント)を、いつまでも持たないやうに
  const LIMIT = 200, same = (s) => String(s || "").replace(/[\d,]+/g, "0");
  const kind = (el, n) => { const p = el.parentElement, c = (x) => x ? x.localName + "." + same(x.getAttribute("class")) : ""; return [n, c(el), p && same(p.id), c(p)].join(); };
  const room = (map, el) => { if (map.size >= LIMIT) for (const [k, v] of map) if (!el(v).isConnected) map.delete(k); return map.size < LIMIT; };
  const unmark = (el) => { if (el.hasAttribute(MARK)) el.removeAttribute(MARK); };
  const text = (el) => Array.from(el.childNodes, (n) => n.nodeType === Node.TEXT_NODE ? n.nodeValue : "\n").join("");
  const wants = (font, s) => font === PACK || font === THICK || (font === LOCAL && VOICED.test(s));

  function mark(el, font, list) {
    let n = LISTS.findIndex((l) => l[0] === font && l[1] === list);
    if (n < 0) { n = LISTS.push([font, list]) - 1; use(font); }      // attach は、もう使つてゐるフォントだけを足す
    const t = el.localName;
    if (!RULES.has(n + " " + t)) {
      RULES.add(n + " " + t);
      // 要素名は、Firefox が頁の全部を見直さずに済むやうに。:not(#_) は、頁の #id の !important に負けないやうに
      const rule = (v) => `${CSS.escape(t)}[${MARK}="${v}"]:not(#_):not(#_) { font-family: ${font}, ${list} !important }`;
      main.insertRule(rule(n)); trial.insertRule(rule("p" + n));
    }
    const k = kind(el, n), v = ((PROBES.has(k) ? PROBES.get(k) === el : room(PROBES, (x) => x)) ? "p" : "") + n;
    if (v[0] === "p") PROBES.set(k, el);
    if (el.getAttribute(MARK) === v) return false;
    el.setAttribute(MARK, v); return true;
  }
  function pass(el, font) { const k = kind(el, font), was = PLAIN.get(k); if (was ? !was[0].isConnected : room(PLAIN, (x) => x[0])) PLAIN.set(k, [el, font]); }

  // 目印を付けても字の出ない所。頁の規則の方が強い(style 属性や @layer の !important) / 頭の一字か一行目だけ書体が違ふ(::first-letter・::first-line)
  const HEAD = new RegExp(`^[\\s\\p{P}]*${ANY}`, "u");
  const loses = (el) => !OURS.test(getComputedStyle(el).fontFamily) || !OURS.test(getComputedStyle(el, "::first-line").fontFamily) || (HEAD.test(text(el)) && !OURS.test(getComputedStyle(el, "::first-letter").fontFamily));

  // 字を書いたテキストノードの親に、要るなら目印を付ける。書いたのと同じ仕事の中で呼ぶ(間に画面が出ない)。
  // 答へは、何を足しても字の正しく出ない要素のノード。content.js が、ふつうの仮名に戻す
  function name(nodes) {
    const parents = new Map(), bad = [];
    for (const n of nodes) if (n.parentElement && n.isConnected) { const el = n.parentElement; if (parents.has(el)) parents.get(el).push(n); else parents.set(el, [n]); }
    for (const el of parents.keys()) if (el.hasAttribute(MARK) && (!mine.has(el) || !SIGN.test(text(el)))) unmark(el);
    const found = [];                                // 先に全部読んでから書く。交互にすると、頁の全部を何度も計算し直す
    for (const [el, own] of parents) {
      if (el.hasAttribute(MARK)) continue;
      const s = text(el);
      if (!SIGN.test(s)) continue;
      const now = read(el), font = choose(now, s);
      mine.add(el);
      if (font === null) bad.push(...own);
      else if (wants(font, s)) found.push([el, font, now[0]]);
      else pass(el, font);
    }
    if (found.length) attach();
    listen();
    for (const f of found) mark(...f);
    for (const [el] of found.filter(([el]) => loses(el))) { unmark(el); bad.push(...parents.get(el)); }
    return bad;
  }

  // 頁が書体や書く向きを変へたか。代表に変はりが無ければ、何も書かない
  function look() {
    if (main) attach();
    for (const [k, el] of PROBES) {                  // 代表が頁から外れたら、同じ種類の別の要素に代はる
      if (el.isConnected && /^p/.test(el.getAttribute(MARK))) continue;
      PROBES.delete(k);
      const n = k.split(",")[0], next = Array.from(document.querySelectorAll(`[${MARK}="${n}"]`)).find((e) => kind(e, n) === k);
      if (next) mark(next, ...LISTS[n]);
    }
    const moved = (el) => { const now = read(el), [font, list] = LISTS[el.getAttribute(MARK).slice(1)]; return now[0] !== list || choose(now, text(el)) !== font; };
    if (Array.from(PROBES.values()).some(loses) || bared([trial], () => Array.from(PROBES.values()).some(moved)) || Array.from(PLAIN.values()).some(([el, font]) => el.isConnected && choose(read(el), text(el)) !== font)) again();
  }
  function again() {                                 // 目印のある要素と、name で見た要素を、初めから見直す
    const all = new Set([...document.querySelectorAll(`[${MARK}^="p"]`), ...document.querySelectorAll(`[${MARK}]`)]), w = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);      // 今の代表から(要らずに書き換へないやうに)
    while (w.nextNode()) { const el = w.currentNode.parentElement; if (mine.has(el) && SIGN.test(w.currentNode.nodeValue) && !el.isContentEditable) all.add(el); }
    const list = Array.from(all), own = list.map(text), now = bared([main, trial], () => list.map(read)), fonts = now.map((r, i) => choose(r, own[i])), lost = [], fresh = [];
    PROBES.clear(); PLAIN.clear();
    if (fonts.some((f, i) => wants(f, own[i]))) attach();      // 何も要らない頁には、スタイルシートも付けない
    list.forEach((el, i) => { const font = fonts[i]; if (font === null) lost.push(el); else if (wants(font, own[i])) { if (mark(el, font, now[i][0])) fresh.push(el); } else { unmark(el); pass(el, font); } });
    lost.push(...(Array.from(PROBES.values()).some(loses) ? list.filter((el) => el.hasAttribute(MARK)) : fresh).filter((el) => !lost.includes(el) && loses(el)));      // 並びが同じでも、後から !important が付くことがある
    lost.forEach(unmark);
    if (redo && lost.length) redo(lost);
  }

  // いつ見るか。字を書いてから始める。続けて変はる頁では、見るのに掛かる時間の 20 倍は休む
  // 代表に変はりが無くても、離れた親の規則で、同じ種類の要素の書体だけが変はることがある(#a .box p と #b .box p)ので、一秒の後に全部も見る(all)
  function check(all) { clearTimeout(timer); timer = 0; if (document.hidden) return; const t = performance.now(); if (all) { again(); next = performance.now() * 101 - t * 100; } else { look(); last = performance.now(); cost = last - t; } }
  function soon(all = true) {
    const now = performance.now(), rest = last + Math.min(5000, Math.max(200, cost * 20)) - now;
    if (all && !deep) deep = setTimeout(() => { deep = 0; check(true); }, Math.max(1000, next - now));      // 変はり続ける頁では、見るのに掛かる時間の 100 倍は休む
    if (!timer) if (rest <= 0) check(false); else timer = setTimeout(check, rest, false);
  }
  const late = () => { setTimeout(soon, 50); setTimeout(soon, 1000); }, go = () => soon();       // 押した後に頁の書く規則(insertRule・:checked)には、知らせが無い
  const sheet = (e) => { if (/^(link|style)$/i.test(e.target.nodeName)) soon(); };
  const styles = (n) => /^(link|style)$/i.test(n.nodeName) || (n.nodeType === Node.ELEMENT_NODE && !!n.querySelector("link, style"));
  // 足された物に、もう字がある = 頁が、変換した所を移したか写した(別の書体の箱へ移つたかもしれない)
  const shifted = (n) => n.nodeType === Node.ELEMENT_NODE && SIGN.test(n.textContent);
  // 全部を見るのは、こちらの字のある所か、その親が変はつた時だけ(飾りだけが動き続ける頁では見ない)
  const wide = (m) => m.type !== "attributes" || /^(link|style)$/i.test(m.target.nodeName) || m.target.hasAttribute(MARK) || !!m.target.querySelector(`[${MARK}]`) || (PLAIN.size > 0 && SIGN.test(m.target.textContent));
  const EVENTS = [[window, "click", late], [window, "change", late], [document, "load", sheet], [window, "resize", go], [window, "pageshow", go], [window, "load", go], [document, "visibilitychange", go], [document.fonts, "loadingdone", () => { GOTHIC.clear(); soon(); }]];      // 要素の load は、窓までは届かない
  // name の度に呼ぶ(何度呼んでも、二重には付かない)。頁は <body> を取り替へることがあり、document.open() は listener を消す(その時は content.js の listen からも呼ぶ)
  function listen() {
    if (!PROBES.size && !PLAIN.size && !main) return;
    for (const [at, e, f] of EVENTS) at.addEventListener(e, f, true);
    // 頁が adoptedStyleSheets や document.fonts を書き直しても、知らせは無い。外れてゐないかを、一秒ごとに見る(外れてゐなければ何もしない)
    if (!keep) keep = setInterval(() => { if (main && !document.hidden) attach(); }, 1000);
    if (!watch) watch = new MutationObserver((muts) => { if (muts.some((m) => m.type === "attributes" || /^style$/i.test(m.target.nodeName) || [...m.addedNodes, ...m.removedNodes].some(styles) || Array.from(m.addedNodes).some(shifted))) soon(!deep && muts.some(wide)); });
    watch.observe(document, { subtree: true, childList: true, attributeFilter: ["class", "style", "id", "lang", "media", "disabled", "href", "rel"] });
    for (const el of [document.documentElement, document.body]) if (el) watch.observe(el, { attributes: true });      // data-theme など
  }

  function strip(root) {                             // root から下の目印を取る(元の字に戻した時・編集欄になつた時)
    if (root.nodeType === Node.ELEMENT_NODE) unmark(root);
    if (root.querySelectorAll) for (const el of root.querySelectorAll(`[${MARK}]`)) unmark(el);
  }
  function off() {                                   // 全部やめる
    strip(document);
    if (watch) { watch.disconnect(); watch = null; }
    clearTimeout(timer); clearTimeout(deep); clearInterval(keep); timer = deep = keep = 0;
    for (const [at, e, f] of EVENTS) at.removeEventListener(e, f, true);
    if (main) document.adoptedStyleSheets = Array.from(document.adoptedStyleSheets).filter((s) => s !== main && s !== trial);
    for (const f of NAMES.flatMap((n) => FACES[n])) document.fonts.delete(f);
    main = trial = null; mine = new WeakSet(); PROBES.clear(); PLAIN.clear();
  }

  // 一つの要素に字を出す所(設定の画面の例文・ウェブ版の出力欄)。答へは、字が正しく出るか
  function one(el, s) {
    if (el.hasAttribute(MARK)) unmark(el);
    if (!SIGN.test(s)) return true;
    const now = read(el), font = choose(now, s);
    if (wants(font, s)) { attach(); mark(el, font, now[0]); }
    return font !== null;
  }
  // 字をふつうの仮名に戻す
  const DRESSED = new RegExp(`(${ANY})(${DOT}?)`, "gu"), plain = (s) => s.replace(DRESSED, (_, c, d) => plainOf(c, d));
  // 頁が字数で切ると、一字(2 単位)の半分だけが残ることがある。後ろの半分からは元の字が分かり、前の半分(どの字でも同じ)は捨てる
  const HALF = new RegExp(`\\uD82C(?![\\uDC00-\\uDFFF])|(?<![\\uD800-\\uDBFF])([${ALL.map((c) => c[1]).join("")}])(${DOT}?)`);
  // 絵文字などの後ろの半分にも、同じ符号の物がある(👍・📝・🔗)。頁が一単位づつノードに分けた字で、前のノード(n の前)に前の半分があれば、頁の字なので触らない
  function ahead(s, n) {
    if (!n || !/^[\uDC00-\uDFFF]/.test(s)) return 0;
    const w = document.createTreeWalker(n.getRootNode(), NodeFilter.SHOW_TEXT);
    let p = w.currentNode = n;
    do p = w.previousNode(); while (p && !p.nodeValue);
    return p && /[\uD800-\uD82B\uD82D-\uDBFF]$/.test(p.nodeValue) ? 1 : 0;
  }
  const has = (s, n) => SIGN.test(s) || HALF.test(s.slice(ahead(s, n)));
  const whole = (s, n) => { const k = ahead(s, n); return s.slice(0, k) + plain(s.slice(k)).replace(new RegExp(HALF, "g"), (_, c, d) => c ? plainOf("\uD82C" + c, d) : ""); };

  return { ready, retry, has, whole, name, one, plain, look, listen, strip, off };
}
