// content.js — DOM 走査とテキスト置換
//
// ルビ対応: <ruby>買<rt>か</rt></ruby>う のように 1 語が複数のテキストノードに
// 割れる。これを「ラン」(同一ブロック内で連続する変換対象ノード列)にまとめ、
// 連結して解析→出力を元のノード境界へ配り直す。<rt>(ルビ読み)は単独で変換、
// <rp>(括弧)は素通し。入力欄・script 等は触らない。
//
// start.js が呼ぶ。枠(iframe)の中でも、枠ごとに一つずつ動く(framed)。頁と違うのは次の所だけ:
//   ・日本語の字が出てから動き出す(late = 初めは字が無かった)
//   ・サイトごとの切り替えは、枠の番地でなく、利用者の見ている頁(一番外)に従う(mainSite)
//   ・編集欄だと分かった枠(ブログやメールの編集欄)は、元の字に戻し、その後も変換しない(editor)
//   ・変換した字の控え(COPIES)を、同じ番地の外の頁と一緒に使う(pool)
"use strict";

function seikanaContent(framed, late) {
  // Chrome は、初めの空の頁から同じ番地の頁へ移った枠で窓を使い回すので、ここへ二度来ることがある。前の方をやめさせる
  try { if (globalThis.seikanaPage) globalThis.seikanaPage.stale = true; } catch (e) { /* 更新の前の版のもの(Firefox)。もう動いていない */ }
  const ORIGINAL = new WeakMap(); // textNode → 元(現代表記)の文字列
  const WRITTEN = new WeakMap();  // textNode → こちらが最後に書いた字。今の字がこれとも元の字とも違へば、頁が書き換へてゐる
  const GUESSED = new WeakSet();  // 元の字を推し量つたノード(extend)。COPIES にあれば、そちらを採る
  const BEFORE = new WeakMap();   // こちらが空にしたノード(き|ょ|う → け|ふ|) → その前のノード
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

  const ASKED = new WeakMap();    // textNode → 最後に変換を頼んだ番号
  const font = seikanaFont(() => browser.runtime.sendMessage({ type: "font" }), { redo: (els) => { if (enabled) for (const el of new Set(els.filter((e) => e.isConnected).map((e) => inline(e) ? nearestBlock(e) : e))) process(el); } });      // 変体仮名のフォント(signfont.js)
  let asked = 0;
  let kept = 0;      // COPIES の字数
  let observer = null;
  let round = 0;     // 設定が変はるたびに増やす。前の設定で頼んだ変換の返事は捨てる
  let enabled = true; // この頁で変換するか(設定が入っていて、「このサイトでは変換しない」に入っていない)
  let odoriji = false;
  let model = true; // 文脈モデル(辞書に無い語を文脈から推定)
  let ligature = false; // 合略仮名(ゟ・𛄣 等)
  let hentaigana = ""; // 変体仮名の書き方("meiji"。"" は使はない。0.13 までの true は明治風)
  let kyuji = false; // 旧字体(國・學・辯)
  let kata = true; // 片仮名も変換する(インターネツト・ラヂオ)
  let oldwords = false; // 戦前の表記の語に戻す(颱風・綜合・改竄)
  let sense = true;  // 仮名で書いた語を見分ける(こうえん → こうゑん / かうえん)
  let names = true; // 仮名で書いた名前も変える(ゐのうへ・かをり)
  let common = false; // 昔の本に多い綴りを優先する(ずゐぶん・どぜう)
  // 保存の無い時の値。初めて入れた時は、background.js が「標準」を書く。ここを変へると、設定の画面を使つたことの無い人の頁が、更新しただけで変はる
  const DEFAULTS = { enabled: true, odoriji: false, model: true, ligature: false, hentaigana: "", kyuji: false, kata: true, oldwords: false, sense: true, common: false, names: true, offSites: [] };
  async function loadSettings() {
    let r = await browser.storage.local.get(DEFAULTS), site = location.hostname;
    if (framed && r.enabled && r.offSites.length) { site = await mainSite(); r = await browser.storage.local.get(DEFAULTS); }      // 尋ねる間に変わったかもしれないので、読み直す
    enabled = r.enabled && !(site && r.offSites.includes(site));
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

  // 利用者の見ている頁の名前。同じサイトの枠では直に読め、よその枠では ancestorOrigins の最後にある。どちらでも分からない時だけ
  // (sandbox の頁・referrerpolicy=no-referrer の枠・ancestorOrigins の無いブラウザ)、背景を通して尋ねる(top.js が答える)。
  // 初めから尋ねないのは、更新の前から開いている Chrome の頁には top.js がいないため。頁の開いた about:blank の窓では、開いた頁の名前になる。枠のある間は変わらない
  let main;
  const host = (origin) => { try { return new URL(origin).hostname || undefined; } catch (e) { return undefined; } };      // "null" なら undefined
  async function askMain() {
    // Chrome が先に読んでおく頁(prerender)からは、背景の尋ねる先が、今見えている別の頁になる。見せるまで待つ
    if (document.prerendering) await new Promise((ok) => document.addEventListener("prerenderingchange", ok, { once: true }));
    return browser.runtime.sendMessage({ type: "main" }).catch(() => undefined);
  }
  async function mainSite() {
    if (main === undefined) try { main = window.top.location.hostname || host(window.top.origin); } catch (e) { const a = location.ancestorOrigins; if (a && a.length) main = host(a[a.length - 1]); }
    if (main === undefined) { const r = await askMain(); if (r) main = r.host; }
    return main;                                     // 答えの無い頁(拡張機能の入れない頁)は、一覧にも入れられない
  }

  const tag = (el) => String(el.tagName).toUpperCase();   // SVG の中と XHTML の頁では小文字で来る。<form> の中に tagName といふ名の欄があれば、字でさへない
  // value の無い <option> は、見えてゐる字がそのまま送信される
  const sendsText = (el) => tag(el) === "OPTION" && !el.hasAttribute("value");
  // 編集欄。変えた字は、そのまま保存されてしまう。頁の作る編集欄には枠で出来ているものが多く、保存の間だけ止めたり、読むだけにして見せたりもする
  // (TinyMCE・CKEditor は、その時 body を contenteditable="false" にする)。それで枠では、一度でも編集欄だった所は、止めた後も変換しない。
  // EDITED = 編集できたことのある要素 / edited = 枠の全体が編集欄か、編集欄だった
  const EDITED = new WeakSet();
  let edited = false;
  const whole = () => document.designMode === "on" || (framed && [document.documentElement, document.body].some((el) => !!el && (el.isContentEditable || el.hasAttribute("contenteditable"))));
  // この頁(枠)の全体が編集欄か。枠なら、初めて分かった時に、変換してあった字を元に戻し、それきり何もしない
  function editor() {
    if (!edited && whole()) {
      if (!framed) return true;
      edited = true; stopObserving(); revertAll();
      if (page.after) page.after();
    }
    return edited;
  }
  function editing(nd) {
    for (let el = nd.parentElement; el; el = el.parentElement) if (el.isContentEditable || EDITED.has(el)) return true;
    return false;
  }
  function inSkippable(node) {
    let el = node.parentElement;
    while (el) {
      if (SKIP_TAGS.has(tag(el)) || sendsText(el)) return true;
      if (el.isContentEditable || EDITED.has(el)) return true;
      el = el.parentElement;
    }
    return false;
  }
  function inRtRp(node) {
    let el = node.parentElement;
    while (el) {
      if (tag(el) === "RT" || tag(el) === "RP") return tag(el);
      el = el.parentElement;
    }
    return null;
  }
  function nearestBlock(node) {
    let el = node.parentElement;
    while (el && INLINE_TAGS.has(tag(el))) el = el.parentElement;
    return el || document.body;
  }
  // 漢字を旧字体・戦前の表記にするのは、日本語の所だけ(国→國 は日本語の話)。lang が日本語なら false(変える)、中国語・韓国語などなら true(変えない)。
  // lang が無いか、ほかの言葉の時(英語の雛形のまま日本語で書いた頁がある)は null で、頁の字から決める(weigh・plain)
  const JA = /^(ja|jp)(?![a-z])/i, HAN = /^(zh|ko|yue|vi|cmn|zho|chi|kor|wuu|nan|hak|lzh|cn)(?![a-z])/i;
  function foreignHan(node) {
    const el = node.parentElement && node.parentElement.closest("[lang]"), lang = (el && el.getAttribute("lang")) || "";
    return JA.test(lang) ? false : HAN.test(lang) ? true : null;
  }
  // この枠が日本語の頁だと分かったか。lang の無い所の仮名(中国語の頁も飾りに使う の は数えない)が 5 字以上あって、仮名と漢字の 1 割以上なら日本語と見る
  // (ウェブの日本語の頁 16,000 のうち 15,999 が当たる)。一度分かれば変わらない。引いてある日本語(lang="ja" の所)では決めない
  let japanese = false, kana = 0, han = 0, held = false;      // held: まだ分からないので、漢字を変えなかった所がある
  let COUNTED = new WeakMap();    // textNode → 数えた字
  const tally = (s) => [(s.match(/[ぁ-ねは-ゖァ-ヺ]/g) || []).length, (s.match(/[一-鿿㐀-䶿]/g) || []).length];
  // 今分かって、前に変えなかった所があれば true(頁の全体をもう一度変換する)
  function weigh(runs, root) {
    if (japanese) return false;
    const add = (rs) => { for (const r of rs) if (r.han === null) r.nodes.forEach((nd, i) => {
      if (COUNTED.get(nd) === r.strings[i]) return;
      COUNTED.set(nd, r.strings[i]);
      const [k, h] = tally(r.strings[i]); kana += k; han += h;
    }); }, enough = () => kana >= 5 && kana * 9 >= han;
    add(runs);
    // 見出しの替はり続ける頁では、同じ字を何度も数へてゐる。足りたと思つたら、今の頁の字だけで数へ直して決める
    if (enough() && root !== document.body) { kana = han = 0; COUNTED = new WeakMap(); add(build(document.body).runs); }
    japanese = JA.test(document.documentElement.lang) || enough();
    return japanese && held;
  }
  // 漢字と片仮名を変えないランか。頁がまだ日本語と分からなくても、ランの中に仮名が十分あれば変える。頼む時ごとに決める(後で分かることがある)
  function plain(r) {
    if (r.han !== null) return r.han;
    if (japanese) return false;
    const [k, h] = tally(r.strings.join(""));
    return !(k >= 2 && k * 9 >= h);
  }
  // 頁が、変体仮名の入つた字を書き直した(… で短くした・一字足した)。そのまま元の字と見ると、変体仮名をやめても残るので、ふつうの仮名にして元の字とする。
  // 頁が自分で変体仮名を使つてゐれば(初めて書く前に見る。own)、頁の字なので触らない
  let own = null;
  const bare = (s, node) => own === false && font.has(s, node) ? font.whole(s, node) : s;
  // 常に「現代表記」を元に変換する(再処理でも二重変換にならない)。頁が書き換へたノードの控へは捨てて、今の字を元の字にする
  // (でないと動的更新を「古い原文の変換結果」で上書きし、更新を消してしまう。頁から外してゐる間の書き換へは、observer には届かない)
  function source(node) {
    const now = node.nodeValue, was = ORIGINAL.get(node), out = WRITTEN.get(node);
    if (was === undefined) return bare(now, node);
    if (now === was) return now;
    if (now === out) return was;
    forget(node);
    return out && out.length > 1 && extend(node, out, was) ? ORIGINAL.get(node) : bare(now, node);      // 一字だけでは、頁が偶然その字を書いたのと見分けられない
  }
  // 二つとも捨てる。WRITTEN だけ残ると、頁が 再生 → 停止 → 再生 と書いた時に、停止 を 再生 の元の字と思つてしまふ
  function forget(node) { ORIGINAL.delete(node); WRITTEN.delete(node); }
  function write(node, s) { WRITTEN.set(node, s); if (node.nodeValue !== s) node.nodeValue = s; }
  // 見えてゐる字(out)の後ろに書き足した字なら、元の字(was)の後ろに書き足したのと同じに扱ふ
  function extend(node, out, was) {
    const now = node.nodeValue;
    if (!out || out === was || ORIGINAL.has(node) || !now.startsWith(out)) return false;
    ORIGINAL.set(node, was + bare(now.slice(out.length))); WRITTEN.set(node, now); GUESSED.add(node);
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
    if (!old && from.length && to.length && !shown(to)) {      // こちらが空にしたノードだけを入れ直した
      const was = from.map(source).join("");
      if (was && !ORIGINAL.has(to[0])) { ORIGINAL.set(to[0], was); WRITTEN.set(to[0], ""); BEFORE.set(to[0], BEFORE.get(from[0])); }
      return;
    }
    if (!old || !shown(to).startsWith(old)) return;    // 書き足したのではない(並べ替へた表など)
    if (to.length === 1) {
      // 一字の el.textContent = "は" は、読んだ字の入れ直しか、頁が新しく書いた字か、分からない(学校え → 学校へ)。要素を外したのなら、入れ直し
      if (old.length > 1 || removed[0].nodeType !== Node.TEXT_NODE) extend(to[0], old, from.map(source).join(""));
      return;
    }
    let k = 0, at = 0;                                 // from[k] の at 字目まで配つた
    for (const n of to) {
      if (!n.nodeValue) continue;
      let was = "", got = 0;
      while (k < from.length && got < n.nodeValue.length) {
        const o = source(from[k]), len = from[k].nodeValue.length, m = Math.min(n.nodeValue.length - got, len - at);
        if (m < len && o.length !== len) return;       // 長さの変はつたノードの途中で切れた
        was += m === len ? o : o.slice(at, at + m);
        got += m; at += m;
        if (at === len) { k++; at = 0; }
      }
      while (k < from.length && !from[k].nodeValue) was += source(from[k++]);      // こちらが空にしたノードは入れ直すと無くなるので、その元の字は前のノードへ
      extend(n, n.nodeValue.slice(0, got), was);
    }
  }
  // ランの [見えてゐる字, 元の字, ノードごとの組]。空にしたノードの元の字は、前のノードに付ける
  function record(r) {
    const parts = [];
    r.nodes.forEach((nd, i) => {
      if (nd.nodeValue || !parts.length) parts.push([nd.nodeValue, r.strings[i]]);
      else { parts[parts.length - 1][1] += r.strings[i]; BEFORE.set(nd, r.nodes[i - 1]); }
    });
    return [shown(r.nodes), r.strings.join(""), parts];
  }
  // 書いた後の字を COPIES に控へる。頁に初めからその字でも書いてあれば(言う と 言ふ を並べた頁)、どちらの写しか分からないので null
  function remember(list) {
    for (const [now, was, parts] of list) if (now !== was && !COPIES.has(now)) { COPIES.set(now, parts); kept += now.length + 50; }
    for (const [now, was] of list) if (now === was && COPIES.has(now)) COPIES.set(now, null);
    for (const now of COPIES.keys()) { if (kept < 1e6) break; COPIES.delete(now); kept -= now.length + 50; }   // 古い順に捨てる(次々に書き換はる頁で、際限なくふえないやうに)
  }
  // 頁が、変換した後の字を枠へ写したり(頁の一部の印刷・試し見)、枠から写したりすることがある。写した先で元の字と思うと、もう一度変換してしまう。
  // それで枠は、同じ番地の一番外の窓(pool)の控えにも書き、知らない字はそこに尋ねる。枠ごとの content.js は互いの変数を見られないので、
  // その窓に出す知らせ(字だけ)で、その場でやり取りする
  const POOL = "seikana-kun-copies-";
  function pool() {
    let far = null;
    for (let w = window, k = 0; k < 20 && w.parent && w.parent !== w; k++) { w = w.parent; try { if (w.document) far = w; } catch (e) { /* よその番地 */ } }
    return far;
  }
  const tell = (w, what, list) => w.dispatchEvent(new CustomEvent(POOL + what, { detail: JSON.stringify(list) }));
  const learn = (e) => remember(JSON.parse(e.detail).map(([now, parts]) => [now, null, parts]));
  const answer = (e) => tell(window, "answer", JSON.parse(e.detail).filter((now) => COPIES.get(now)).map((now) => [now, COPIES.get(now)]));
  function lend(list) {
    const w = framed && pool(), changed = list.filter(([now, was]) => now !== was);
    if (w && changed.length) tell(w, "put", changed.map(([now, , parts]) => [now, parts]));
  }
  function borrow(keys) {
    const w = framed && pool(), ask = keys.filter((now) => !COPIES.has(now));
    if (!w || !ask.length) return;
    w.addEventListener(POOL + "answer", learn); tell(w, "ask", ask); w.removeEventListener(POOL + "answer", learn);
  }
  // normalize が、テキストノード n を隣の prev に併せて外した。元の字も併せる。
  // こちらが空にしたノードなら、間に要素があつても(<b>ふ</b>|)、その元の字を前のノードに渡す。でないと、頁の字が無くなる
  function merge(n, prev) {
    if (n.nodeType !== Node.TEXT_NODE || n.isConnected || (!n.nodeValue && !source(n))) return;
    const text = (x) => !!x && x.nodeType === Node.TEXT_NODE, next = text(prev);
    let to = next ? prev : n.nodeValue ? null : BEFORE.get(n);
    while (!next && to && !to.isConnected && !to.nodeValue) to = BEFORE.get(to);
    if (!to || !to.isConnected || !ORIGINAL.has(to)) return;                    // 塊ごと外れた(後で戻すかもしれない)
    const was = ORIGINAL.get(to), out = WRITTEN.has(to) ? WRITTEN.get(to) : was, now = out + n.nodeValue;
    if (next ? !to.nodeValue.startsWith(now) : to.nodeValue !== out) return;    // 頁が書き換へた
    if (to.nodeValue === out && (text(to.previousSibling) || text(to.nextSibling))) return;      // 何も併せてゐない。頁がその字を消した(normalize の後に、テキストノードは隣り合はない)
    if (!ORIGINAL.has(n) || GUESSED.has(n)) GUESSED.add(to);
    ORIGINAL.set(to, was + source(n)); WRITTEN.set(to, now); forget(n);
  }
  // 見えてゐる字の at 字目の切れ目は、元の字の何字目か。長さの変はつた組の中では、前後の字の一番合ふ所(一字ずれても、つないだ字は同じ)
  function place(parts, at) {
    let base = 0, k = 0;
    while (k < parts.length - 1 && at > parts[k][0].length) { at -= parts[k][0].length; base += parts[k++][1].length; }
    let [now, was] = parts[k];
    if (own === false && font.has(now)) { at = font.whole(now.slice(0, at)).length; now = font.whole(now); }      // 変体仮名は 2〜3 単位なので、元の字と比べられるやうに戻す
    const more = was.length - now.length;
    if (at === now.length) return base + was.length;
    let best = at, top = -1;
    for (let i = 0; more && i <= Math.abs(more); i++) {
      const c = at + (more > 0 ? i : -i);
      let n = 0;
      for (let j = -3; j < 3; j++) if (now[at + j] !== undefined && now[at + j] === was[c + j]) n += j < 0 ? 8 >> -j : 4 >> j;
      if (c >= 0 && n > top) { top = n; best = c; }
    }
    return base + best;
  }
  // 控への無いノードのあるランが、変換した後の字の写しなら、元の字を配り直す
  const known = (r) => r.nodes.every((nd) => ORIGINAL.has(nd) && !GUESSED.has(nd));
  function restore(r) {
    if (known(r)) return;
    r.nodes.forEach((nd) => GUESSED.delete(nd));
    const now = shown(r.nodes), parts = COPIES.get(now);
    if (!parts || r.strings.join("") === parts.map((p) => p[1]).join("")) return;
    if (parts.length === r.nodes.length && parts.every((p, i) => p[0] === r.nodes[i].nodeValue)) r.strings = parts.map((p) => p[1]);
    else {                                             // 切れ目が違ふ(検索語に印を付けた頁など)
      const was = parts.map((p) => p[1]).join("");
      let at = 0, from = 0;
      r.strings = r.nodes.map((nd, i) => {
        at += nd.nodeValue.length;
        const a = from;
        from = i === r.nodes.length - 1 ? was.length : Math.max(a, place(parts, at));
        return was.slice(a, from);
      });
    }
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
    if (!ruby || tag(ruby) !== "RUBY" || rt.childNodes.length !== 1) return "";
    const isRt = (n) => n.nodeType === Node.ELEMENT_NODE && tag(n) === "RT";
    const text = (n) => {
      if (n.nodeType === Node.TEXT_NODE) return source(n);
      if (n.nodeType !== Node.ELEMENT_NODE || ["RT", "RP", "RTC"].includes(tag(n))) return "";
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
    if (editor()) return { runs, rtNodes };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue && !source(n)) return NodeFilter.FILTER_REJECT;       // こちらが空にしたノードは残す(き|ょ|う → け|ふ|)
        if (inSkippable(n)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let cur = null, curBlock = null, n;
    while ((n = walker.nextNode())) {
      const rt = inRtRp(n);
      if (rt === "RP") continue;                       // ルビ括弧は素通し(ランを切らない)
      if (rt === "RT") { if (JP_RE.test(source(n)) && foreignHan(n) !== true) rtNodes.push(n); continue; } // 読みは個別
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

  // 答へを待つ間に、日本語のノードの一部だけが外れたか、よその塊へ移つたか(き|ょう → き)
  const torn = (r) => new Set(r.nodes.filter((nd, i) => JP_RE.test(r.strings[i])).map((nd) => nd.isConnected && nearestBlock(nd))).size > 1;
  const settings = () => ({ odoriji, model, ligature, hentaigana, kyuji, kata, oldwords, sense, common, names });

  async function process(root) {
    if (!root) return;
    const { runs, rtNodes } = build(root);
    if (!runs.length && !rtNodes.length) { font.strip(root); if (page.gone) page.gone(); return; }       // 日本語が消えた所の色と札(explain.js)
    if (weigh(runs, root)) { held = false; if (root !== document.body) return process(document.body); }

    // 元テキストを記録(初回のみ)
    borrow(runs.filter((r) => !known(r)).map((r) => shown(r.nodes)));
    for (const r of runs) { restore(r); r.nodes.forEach((nd, i) => { if (!ORIGINAL.has(nd)) { ORIGINAL.set(nd, r.strings[i]); if (r.strings[i] !== nd.nodeValue) WRITTEN.set(nd, nd.nodeValue); } }); }
    const bases = rtNodes.map((nd) => rubyBase(nd)), key = (i, s) => bases[i] + "\0" + s;       // 読みの控へは、親文字と組で
    borrow(rtNodes.map((nd, i) => ORIGINAL.has(nd) ? null : key(i, nd.nodeValue)).filter(Boolean));
    rtNodes.forEach((nd, i) => {
      if (ORIGINAL.has(nd)) return;
      const was = COPIES.get(key(i, nd.nodeValue));
      ORIGINAL.set(nd, was ? was[0][1] : nd.nodeValue);
      if (was) WRITTEN.set(nd, nd.nodeValue);
    });
    const rts = rtNodes.map((nd) => source(nd));

    const mine = round, id = ++asked, noKyuji = kyuji || kata || oldwords ? runs.map(plain) : undefined;
    if (noKyuji && !japanese && noKyuji.some((x, i) => x && runs[i].han === null)) held = true;
    for (const r of runs) for (const nd of r.nodes) ASKED.set(nd, id);
    const signs = hentaigana ? font.ready() : null;
    let res;
    try {
      res = await browser.runtime.sendMessage({
        type: "convert",
        runs: runs.map((r) => r.strings),
        rt: rts,
        rtBase: bases,
        ...settings(),
        noKyuji
      });
    } catch (e) { return; }
    await signs;
    if (!res || mine !== round || !enabled || editor()) return;      // 待つ間に編集欄になった所にも書かない(所々の編集欄は editing で見る)

    // 待つ間に頁が書き換へた所には書かない(observer が拾つて変換し直す)
    const same = (nd, s) => source(nd) === s;
    stopObserving();
    if (hentaigana && own === null) own = font.has(document.body.textContent);
    const done = [], wrote = [], cut = new Set();
    if (res.runs) {
      runs.forEach((r, ri) => {
        if (!r.nodes.every((nd, i) => same(nd, r.strings[i])) || r.nodes.some(editing)) return;
        // 書いておいて、残りだけでもう一度変換する(書かずに待つと、外し続ける頁がいつまでも変はらない)。もう頼み直してあれば、しない
        if (torn(r)) for (const nd of r.nodes) if (nd.isConnected && ASKED.get(nd) === id) cut.add(nearestBlock(nd));
        const outs = res.runs[ri] || [];
        r.nodes.forEach((nd, i) => { if (outs[i] !== undefined) write(nd, outs[i]); });
        wrote.push(r);
      });
      dress(wrote.flatMap((r) => r.nodes));
      for (const r of wrote) done.push(record(r));
    }
    if (res.rt) {
      rtNodes.forEach((nd, i) => {
        if (!same(nd, rts[i]) || res.rt[i] === undefined || editing(nd)) return;
        write(nd, res.rt[i]);
        done.push([key(i, res.rt[i]), key(i, rts[i]), [[res.rt[i], rts[i]]]]);
      });
    }
    remember(done); lend(done);
    startObserving();
    if (framed && !designTimer) designTimer = setTimeout(() => { designTimer = 0; editor(); }, 1000);
    if (page.after) page.after();
    for (const el of cut) if (short(el)) process(el);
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
        res = await browser.runtime.sendMessage({ type: "convert", big: true, runs: part.map((r) => r.strings), noKyuji: part.map(plain), ...st }).catch(() => undefined);
        if (!res || mine !== round || !enabled || editor()) return;
      } while (res.more && ++k < 60);                              // 長い塊は、何度かに分けて計算する
      if (res.more) continue;
      let on = false;
      part.forEach((r, k) => {
        if (!r.nodes.every((nd, j) => nd.nodeValue === was[k][j] && source(nd) === r.strings[j]) || r.nodes.some(editing)) return;
        r.nodes.forEach((nd, j) => { const s = res.runs[k][j]; if (s !== undefined && s !== nd.nodeValue) { if (!on) { stopObserving(); on = true; } write(nd, s); } });
        if (on) dress(r.nodes);
        const now = [record(r)]; remember(now); lend(now);
      });
      if (on) { startObserving(); if (page.after) page.after(); }
    }
  }

  // 字を書いた所で、変体仮名が正しく見えるやうにする。どのフォントでも出ない所は、ふつうの仮名に戻す
  function dress(nodes) { if (hentaigana) for (const n of font.name(nodes)) write(n, font.plain(n.nodeValue)); }

  function revertAll(root = document.body) {
    if (!root) return;
    font.strip(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) { const s = source(n); if (ORIGINAL.has(n)) write(n, s); }      // source が控へを捨てたノードには書かない
  }
  // 変換した後で編集欄になった所を、元の字に戻す。contenteditable は observer が見る。
  // designMode には知らせが無いので、書いた少し後(designTimer)と、枠に入った時(focus)に editor で確かめる
  let designTimer = 0;
  function giveBack(root) { const on = !!observer; stopObserving(); revertAll(root); if (on) startObserving(); if (page.after) page.after(); }

  // 新しく出来た編集欄に、変換した字が移されたか、写された(「編集」を押すと、字を編集欄で包む頁・innerHTML から編集欄を作る頁)。元の字に戻す。
  // 前からある編集欄に足された字は、人が貼った物かもしれないので、移されたノードだけを戻し、同じ字の控え(COPIES)は引かない
  function handBack(added) {
    const el = added.nodeType === Node.ELEMENT_NODE, inner = el && !editing(added.firstChild || added) ? Array.from(added.querySelectorAll("[contenteditable]")).filter((e) => e.isContentEditable) : [];
    const fresh = el && added.isContentEditable && !(added.parentElement && added.parentElement.isContentEditable) ? [added] : inner;
    if (!fresh.length && !editing(added)) return;
    for (const h of fresh.length ? fresh : [added]) font.strip(h);      // 編集欄の中身は保存されるので、目印も残さない
    const back = texts(fresh.length ? fresh : [added]).filter((n) => ORIGINAL.has(n) && source(n) !== n.nodeValue), runs = [];
    for (const h of fresh) {
      let last = null;
      for (const n of texts([h])) { const b = nearestBlock(n); if (last && last.b === b) last.nodes.push(n); else runs.push(last = { b, nodes: [n] }); }
    }
    const lost = runs.filter((r) => { r.strings = r.nodes.map(source); return !known(r) && JP_RE.test(shown(r.nodes)); });
    borrow(lost.map((r) => shown(r.nodes)));
    for (const r of lost) { restore(r); r.nodes.forEach((n, i) => { if (r.strings[i] !== n.nodeValue) { ORIGINAL.set(n, r.strings[i]); WRITTEN.set(n, n.nodeValue); back.push(n); } }); }
    if (!back.length) return;
    const on = !!observer;
    stopObserving();
    for (const n of new Set(back)) write(n, source(n));
    if (on) startObserving();
    if (page.after) page.after();
  }

  // 長い塊に行内要素を足し続ける頁(記録・会話)では、足すたびに塊の全部を変換し直さない
  const short = (el) => el.textContent.length < 5000;
  // 隣の字と一つの文を成す行内要素か(<p>会<b>おう</b>と思う)。それだけを変換すると、文の中の答へを上書きしてしまふ
  const inline = (n) => n.nodeType === Node.ELEMENT_NODE && INLINE_TAGS.has(tag(n));
  function words(s, way) {                             // s から way の方の最初のものが、字か行内要素か
    while (s && (s.nodeType === Node.COMMENT_NODE || (s.nodeType === Node.TEXT_NODE && !s.nodeValue))) s = s[way];      // 枠組み(Vue・Lit 等)の置く目印
    return !!s && (s.nodeType === Node.TEXT_NODE ? !!s.nodeValue.trim() : inline(s));
  }
  function touches(el) {
    for (; el && inline(el); el = el.parentElement)
      if (words(el.previousSibling, "previousSibling") || words(el.nextSibling, "nextSibling")) return true;
    return false;
  }

  function startObserving() {
    if (observer || !enabled || edited) return;
    observer = new MutationObserver((muts) => {
      const roots = new Set(), size = new Map(), cut = new Map();
      const brief = (el) => { if (!size.has(el)) size.set(el, short(el)); return size.get(el); };
      for (const m of muts) {
        if (m.type === "attributes") {                 // 編集欄になったか、編集欄でなくなった
          if (editor()) return;
          if (m.target.isContentEditable || (m.oldValue !== null && !/^false$/i.test(m.oldValue))) { EDITED.add(m.target); giveBack(m.target); }
          continue;
        }
        if (m.target === document) listen();           // document.open() で書き直した。付けておいた listener は消えている
        // observer は自前の書込み中は切断されているので、届く characterData は必ずページ側の更新
        if (m.type === "characterData") {
          const t = m.target, x = t.nodeValue;
          if (!x || (x.length === 1 && x === WRITTEN.get(t))) forget(t);      // 頁が消した・頁の書いた字が、偶然こちらの書いた字と同じ(考え方 → 学校へ行く)
          if (t.isConnected) roots.add(nearestBlock(t));
        }
        if (m.removedNodes.length && m.addedNodes.length) carry(m.removedNodes, m.addedNodes);
        else if (m.removedNodes.length) {
          m.removedNodes.forEach((n) => merge(n, m.previousSibling));      // 要素を外したのは、頁がその字を消したので、渡さない(一字づつの <span> で打つ頁)
          if (m.target.isConnected && Array.from(m.removedNodes).some((n) => n.nodeType === Node.TEXT_NODE || inline(n))
              && (inline(m.target) || words(m.previousSibling, "previousSibling") || words(m.nextSibling, "nextSibling"))) {
            const block = inline(m.target) ? nearestBlock(m.target) : m.target;
            if (!cut.has(block)) cut.set(block, []);
            for (const n of texts(m.removedNodes)) cut.get(block).push(n);
          }
        }
        for (const added of m.addedNodes) {
          if (added.isConnected) handBack(added);
          if (added.nodeType === Node.ELEMENT_NODE) roots.add(added.isConnected && touches(added) && brief(nearestBlock(added)) ? nearestBlock(added) : added);
          else if (added.nodeType === Node.TEXT_NODE && added.isConnected) roots.add(nearestBlock(added));
        }
      }
      // 語の片方だけが外れたかもしれない塊(け|ふ の け)は、残りを変換し直す。source は normalize の後の字を推し量るので、記録を全部見てから
      for (const [el, gone] of cut)
        if (!roots.has(el) && brief(el) && gone.some((n) => JP_RE.test(source(n))) && gone.concat(texts([el])).some((n) => source(n) !== n.nodeValue)) roots.add(el);
      const body = document.body;                    // <body> や <html> ごと取り替へる頁もある
      const inside = (el) => { while ((el = el.parentElement)) if (roots.has(el)) return true; return false; };      // 外側の塊と一緒に変換する。二度頼むと、後の答へが先の答へを上書きする
      for (const r of roots) if (inside(r)) continue; else if (body && body.contains(r)) process(r); else if (body && r.contains(body)) process(body);
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributeFilter: ["contenteditable"], attributeOldValue: true });
  }
  function stopObserving() { if (observer) { observer.disconnect(); observer = null; } }

  // Firefox は、拡張機能の更新の時、開いてゐる頁にも新しい版を入れ直す。前の版が変換した字を元の字と思つて
  // もう一度変換してしまふので、さういふ頁では、読み直すまで何もしない(初めて入れた時は、開いてゐる頁も変換する)。
  // 切つて入れ直した時も同じ。重い頁では、ふつうに開いても content.js が遅れて入るので、背景に開いた時刻を伝へて確かめる。
  async function reinjected() {
    const nav = performance.getEntriesByType("navigation")[0], end = nav ? nav.domContentLoadedEventEnd : 0;
    // 読み終わったばかりなら、尋ねずに済ませる。枠は頁の途中で次々に作られ、更新の時に若いことがあるので、短くする(尋ねても、知らせ一つの手間)。
    // end は、まだ読み終わらない時のほか、頁の書いた枠が 1 ミリ秒も掛からずに出来た時も 0 になる(時刻は丸めてある)
    if ((!end && document.readyState !== "complete") || performance.now() - end < (framed ? 100 : 1000)) return false;
    if (await browser.runtime.sendMessage({ type: "injected", loaded: performance.timeOrigin + end }).catch(() => false) !== true) return false;
    // 切つてゐる間に開いた頁は、まだ変換されてゐない。変換した頁には小さい っゃゅょ がほとんど残らないので、それで見分ける
    // (ふつうの頁では っゃゅょつやゆよ の半分前後が小さい。変換した頁では 1 割に届かない)。
    // 一つも無い短い字(ゲームの一行のセリフの枠など)では見分けられないので、読み直すまで何もしない
    const s = build(document.body).runs.map((r) => r.strings.join("")).join(""), count = (re) => (s.match(re) || []).length;
    // 外の頁に数える字が無い時(「日本語」とだけある英語の頁・「読み込み中です」)は、変換した跡とは見ない
    const all = count(/[っゃゅょつやゆよ]/g);
    if (font.has(s)) return true;                    // 変体仮名は、前の版の書いたもの
    return /[ぁ-ゖ]/.test(s) && (framed || all > 0) && count(/[っゃゅょ]/g) * 10 <= all;
  }

  async function run() {
    if (!late && await reinjected()) { page.stale = true; return; }      // 後から出た字は、前の版の変換したものではない
    await loadSettings();
    await begin();
  }

  async function begin() {
    if (!enabled) return;
    listen();                                        // 切っている間に document.open() で書き直されていることがある
    startObserving();                                // 変換を待つ間の書き換へも見る
    const ask = (waits) => askMain().then((r) => {
      if (r && r.explaining) page.explain(true);     // 外の頁で訳を見ている間に出来た枠でも、訳を見せる
      // 字の少ない枠(「会員登録」だけの枠)は、自分では決められないので、外の頁に合わせる
      if (r && r.ja && !japanese && kana + han < 100) { japanese = true; if (held && enabled) { held = false; process(document.body); } }
      // 外の頁は、まだ読み終はらないか、字を数へてゐないかもしれない。漢字を変へなかつた所があれば、後でもう一度尋ねる
      else if (held && !japanese && enabled && waits.length) setTimeout(ask, waits[0], waits.slice(1));
    });
    if (framed) ask([1000, 3000, 9000]);
    await process(document.body);
  }

  // popup からの設定変更。元に戻してから現在の設定で再変換する。
  async function apply() {
    round++;                                         // 途中の見直し(refine)をやめさせる
    await loadSettings();
    stopObserving();
    revertAll();
    if (!enabled || !hentaigana) font.off();
    if (enabled) await begin();
    else if (page.after) page.after();
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (page.stale) return;                          // 設定画面には、変換できない頁と同じに見せる
    if (msg && msg.type === "apply") apply();
    // popup の「このサイトでは変換しない」用。タブの URL を読む権限(tabs)を求めずに済むよう、頁の側から名前を返す(popup は一番外の頁にだけ尋ねる)
    if (msg && msg.type === "site") return Promise.resolve(location.hostname);
  });

  // 変換を待つ間に離れた頁は、「戻る」で前のまま出て来るが、背景の返事は失はれてゐる。離れてゐる間に設定が変はつたかも知れない
  async function back(e) {
    if (!e.persisted || page.stale) return;
    font.retry();
    const now = () => JSON.stringify([enabled, settings()]), was = now();
    await loadSettings();
    if (now() !== was) apply();
    else if (enabled) { startObserving(); process(document.body); }
  }
  // document.open() は、窓に付けた listener を消す(observer と onMessage は残る)。その時にも呼ぶ。同じものは二重には付かない
  function listen() {
    window.addEventListener("pageshow", back); window.addEventListener(POOL + "ask", answer); window.addEventListener(POOL + "put", learn); font.listen();
    if (framed) for (const e of ["focus", "mousedown"]) window.addEventListener(e, editor, true);      // 枠に入ってから designMode になる編集欄では、字の所を押した時。打つ時(beforeinput)では、打つ所が段落の頭へ動いてしまう
  }
  listen();

  // 変換の訳(explain.js)が使ふもの。after = 頁を変へるたびに呼ぶ関数 / stale = 更新の時に開いてゐた頁
  // explaining・explain は explain.js が入れる: 訳を見ているか・見始める(やめる) / plain・japanese: 漢字を変えないランか・日本語の頁か(top.js が枠に伝える)
  const page = globalThis.seikanaPage = { build, settings, plain, kana: font.plain, japanese: () => japanese, enabled: () => enabled, after: null, stale: false };

  if (document.body) run();
  else window.addEventListener("DOMContentLoaded", run);
}
