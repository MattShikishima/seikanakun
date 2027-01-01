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
  const JP_RE = /[ぁ-ゖァ-ヺ一-鿿㐀-䶿\u{1B001}-\u{1B11E}]/u; // 仮名か漢字を含む(旧字体の設定では漢字だけの文も対象になる)。変体仮名だけの字も、頁がこちらの書いた字を写した物かもしれない(foreign)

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
  let kata = true; // 片仮名を戦前の書き方にする(インターネツト・ラヂオ)
  let oldwords = false; // 戦後に書き換へた語を元に戻す(颱風・綜合・改竄)
  let sense = true;  // 同じ読みの語を見分ける(こうえん → こうゑん / かうえん)
  let names = true; // 仮名で書いた名前も変える(ゐのうへ・かをり)
  let common = false; // 辞書より昔の本に合はせる(ずゐぶん・どぜう)
  let hira = true; // 平仮名を歴史的仮名遣ひにする(切れば、漢字と片仮名だけ)
  let small = false; // 小さい仮名を使ふ(とほって・ニュース)
  // 保存の無い時の値。初めて入れた時は、background.js が「標準」を書く。ここを変へると、設定の画面を使つたことの無い人の頁が、更新しただけで変はる
  const DEFAULTS = { enabled: true, odoriji: false, model: true, ligature: false, hentaigana: "", kyuji: false, kata: true, oldwords: false, sense: true, common: false, names: true, hira: true, small: false, offSites: [] };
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
    hira = r.hira;
    small = r.small;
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
    return out && out.length > 1 && mend([node], [[out, was]]) ? ORIGINAL.get(node) : bare(now, node);      // 一字だけでは、頁が偶然その字を書いたのと見分けられない
  }
  // 二つとも捨てる。WRITTEN だけ残ると、頁が 再生 → 停止 → 再生 と書いた時に、停止 を 再生 の元の字と思つてしまふ
  function forget(node) { ORIGINAL.delete(node); WRITTEN.delete(node); }
  function write(node, s) {
    WRITTEN.set(node, s);
    if (node.nodeValue === s) return;
    node.nodeValue = s;
    const f = REST.get(node); if (f) f.wrote = performance.now();      // 休ませた後で書いた時(undone)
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
  // 今の字 a に残つてゐる、b の字 [a の何字目から, b の何字目から, 何字] の列。頭と終はりから見て、間は四字続けて合ふ所を前から探す
  // (cost = 探した字数。長くて合ふ所が少なければ、途中でやめる。全部で need 字に届かないと分かつた時も)。二単位の字(変体仮名・絵文字)の途中と、濁点の前では切らない
  function shared(a, b, need) {
    const n = Math.min(a.length, b.length), pair = (s, i) => s.codePointAt(i - 1) > 0xFFFF, split = (i, k) => pair(a, i) || pair(b, k) || /[\u3099\u309A]/.test(a[i] + b[k]), list = [];
    let i = 0, j = 0;
    while (i < n && a[i] === b[i]) i++;
    while (j < n && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    if (i < j) i = Math.min(i, n - j); else j = Math.min(j, n - i);      // 重なれば、短い方を縮める
    while (i && split(i, i)) i--;
    while (j && split(a.length - j, b.length - j)) j--;
    const x = a.length - j, y = b.length - j, mid = b.slice(0, y);
    list.push([0, 0, i]);
    for (let p = i, q = i, cost = 0, n = i + j; p + 4 <= x && q + 4 <= y && cost < 3e5 && n + x - p >= need;) {
      const at = split(p, 0) ? -1 : mid.indexOf(a.slice(p, p + 4), q);
      cost += (at < 0 ? y : at) - q + 50;
      if (at < 0) { p++; continue; }
      let len = 4;
      while (p + len < x && at + len < y && a[p + len] === b[at + len]) len++;
      while (split(p + len, at + len)) len--;
      list.push([p, at, len]); p += len || 1; q = at + len; n += len;
    }
    list.push([x, y, j]);
    return list;
  }
  const total = (list) => list.reduce((n, x) => n + x[2], 0);
  // 頁が、見えてゐる字を読んで、書き足すか所々を変へて書き直した(node.data・el.textContent = "★" + …・innerHTML.replace(…))。残つてゐる所に元の字を当て、
  // 頁の書いた字はそのまま元の字とする。nodes = 今の字を持つノード / parts = こちらの書いた字と元の字の組(record)。
  // 頁が自分の字から書いたのかもしれないので、書き足しでなければ、両方の半分以上(短い方の八割以上なら、長い方は問はない)が残つてゐて、綴りの変はつた字が証拠になる時だけにする(proof)。
  // こちらの書いた字が、四字以上のまとまりで全部残つてゐれば(★けふは…)、それも証拠
  function mend(nodes, parts) {
    const now = shown(nodes), out = parts.map((p) => p[0]).join(""), was = parts.map((p) => p[1]).join("");
    if (out === was) return false;
    const less = Math.min(now.length, out.length), same = shared(now, out, less / 2), n = total(same), grown = now.startsWith(out);
    if (!grown && (font.has(was) || (n < Math.min(3, Math.max(2, out.length)) && !font.has(now)) || n < less / 2 || (n < less * .8 && n < Math.max(now.length, out.length) / 2))) return false;
    const { at, kind, mid } = places(parts);
    if (!grown && !(n === out.length && same.every((s) => !s[2] || s[2] > 3)) && !proof(now, out, was, same, kind)) return false;
    if (!grown) doubt(now, out, same, kind);
    // 綴りの途中(け|ふ ← きょう・く|わ ← か)で切れてゐれば、その綴りは頁の字とする。元の字を割ると、見えてゐたのと違ふ字になる。
    // 頭か終はりの一字二字を切り落とした所は、語の途中かもしれない(一字づつ送る電光掲示板)。語の残りだけを変換し直すと違ふ綴りになり(せう ← しょう → しよう)、
    // 頁がそれをまた読むので、切れ目の隣の変はつた綴りも頁の字とする
    for (const s of same) {
      const end = s[1] + s[2], bit = (a, b) => b > a && b - a < 4 && JP_RE.test(out.slice(a, b)), front = !s[0] && bit(0, s[1]), back = s[0] + s[2] === now.length && bit(end, out.length);
      while (s[2] && (mid[s[1]] || (front && kind[s[1]] === 1))) { s[0]++; s[1]++; s[2]--; }
      while (s[2] && (mid[s[1] + s[2]] || (back && kind[s[1] + s[2] - 1] === 1))) s[2]--;
    }
    let p = 0, k = 0;                                  // 今の字の p 字目 / same[k]
    for (const nd of nodes) {
      const q = p + nd.nodeValue.length;
      let s = "";
      while (p < q) {
        while (same[k][0] + same[k][2] <= p) k++;
        const [x, y, len] = same[k], to = Math.min(q, p < x ? x : x + len);
        s += p < x ? bare(now.slice(p, to), s || p > q - nd.nodeValue.length ? null : nd) : was.slice(at[y + p - x], at[y + to - x]);
        p = to;
      }
      if (nd.nodeValue && !ORIGINAL.has(nd)) { ORIGINAL.set(nd, s); WRITTEN.set(nd, nd.nodeValue); GUESSED.add(nd); }
    }
    return true;
  }
  // 残つてゐる所に、こちらの変へた綴りがあつて、元の字の方がよく合ふのでもないか。頁の変へた所の隣の、綴りの変はつた字は、頁の書いた字が偶然同じかもしれない
  // ので数へない(行こう → 行かない・ありがとう → ありがたい・荷物をもって → 荷物をもつ人・降るだろう → 傘をもらう)
  function proof(now, out, was, same, kind) {
    let n = 0, odd = 0;
    for (const [x, y, len] of same) {
      let a = y, z = y + len;
      if (x || y) while (a < z && kind[a] === 1) a++;
      if (x + len < now.length || z < out.length) while (a < z && kind[z - 1] === 1) z--;
      n += z - a;
      while (a < z) if (kind[a++]) odd++;
    }
    return odd > 0 && n > total(shared(now, was, n));
  }
  // 頁が字を消したか足しただけの所で、その前後の字が同じなら、どこで切れたか決まらない(最後のはうは音に → 最後のは音に の は は、ほ か は か)。
  // そこに綴りの変はつた字があれば、頁の字とする
  function doubt(now, out, same, kind) {
    for (let k = 1; k < same.length; k++) {
      const p = same[k - 1], q = same[k], e = p[1] + p[2], b = q[1], gone = p[0] + p[2] === q[0];
      if (gone === (e === b)) continue;                // 替へたか、何も変へてゐない
      const [s, f, g] = gone ? [out, e, b] : [now, p[0] + p[2], q[0]], odd = (i, n) => kind.slice(i, i + n).some((x) => x & 1);
      let l = 0, r = 0;
      while (l < p[2] && s[f - 1 - l] === s[g - 1 - l]) l++;
      while (r < q[2] && s[f + r] === s[g + r]) r++;
      if (odd(e - l, l) || odd(b - l, l)) p[2] -= l;
      if (odd(e, r) || odd(b, r)) { q[0] += r; q[1] += r; q[2] -= r; }
    }
  }
  // el.textContent += "…"、el.innerHTML += "…" は、見えてゐる字を読んで新しいノードに入れ直す。外れたノードの控へを、字の位置で引き継ぐ
  function carry(removed, added) {
    const from = texts(removed), to = texts(added), old = shown(from);
    if (!old && from.length && to.length && !shown(to)) {      // こちらが空にしたノードだけを入れ直した
      const was = from.map(source).join("");
      if (was && !ORIGINAL.has(to[0])) { ORIGINAL.set(to[0], was); WRITTEN.set(to[0], ""); BEFORE.set(to[0], BEFORE.get(from[0])); }
      return;
    }
    // 一字の el.textContent = "は" は、読んだ字の入れ直しか、頁が新しく書いた字か、分からない(学校え → 学校へ)。要素を外したのなら、入れ直し
    if (old.length > 1 || (old && (to.length > 1 || removed[0].nodeType !== Node.TEXT_NODE))) mend(to, record({ nodes: from, strings: from.map(source) })[2]);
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
  // 見えてゐる字と元の字を、頭から並べて辿る。綴りの長さは所々で変はるので(でしょう → でせう・けんか → けんくわ)、全体の長さの差からは決まらない。
  // at[i] = 見えてゐる字の i 字目の切れ目は、元の字の何字目か / mid[i] = その切れ目が、長さの変はつた綴り(けふ ← きょう・くわ ← か)の途中か
  // kind[i] = i 字目の字: 1 = 綴りの変はつた字・2 = 変体仮名・3 = どちらも。ぁぃぅぇぉ → あいうえお は、今の仮名遣いでも両方書くので(ねぇ・ねえ)、変はつたと見ない
  function places(parts) {
    const at = [0], kind = [], mid = [];
    let gone = 0, base = 0;                            // parts の、前の組までの字数
    for (const [seen, was] of parts) {
      // 変体仮名は 2〜3 単位なので、元の字と比べられるやうに戻す。ends[i] = 戻した字の i 字目の終はりは、見えてゐる字の何字目か
      const signs = font.has(seen) && !font.has(was), ends = [];
      let now = signs ? "" : seen, end = 0;
      if (signs) for (const c of seen.match(/[\u{1B001}-\u{1B11E}][\u3099\u309A]?|[^]/gu)) { const k = font.whole(c); end += c.length; now += k; for (let i = 0; i < k.length; i++) ends.push(end); }
      let i = 0, o = 0, w = 0, lost = false;           // seen[i] / now[o] と was[w] まで並べた / 元の字だけにある字を飛ばした(きゅう → きう)
      while (o < now.length) {
        const same = now[o] === was[w], [x, y] = same || (now[o + 1] === was[w + 1] && now[o + 2] === was[w + 2]) ? [1, 1] : step(now, o, was, w);
        if (!x) { lost = true; w += y; continue; }
        if (lost) mid[gone + i] = true;
        for (let j = 0; j < x; j++) {
          const to = signs ? ends[o + j] : i + 1, odd = lost || !((same || /[ぁぃぅぇぉ]/.test(was[w])) && x === 1);
          for (const from = i; i < to; i++) { kind[gone + i] = (odd ? 1 : 0) + (to - from > 1 ? 2 : 0); at[gone + i + 1] = at[gone + from]; mid[gone + i + 1] = true; }
          mid[gone + i] = j + 1 < x && x !== y; at[gone + i] = base + Math.min(w + (j + 1 < x ? Math.min(j + 1, y) : y), was.length);
        }
        lost = false; o += x; w += y;
      }
      gone += seen.length; base += was.length;
      at[gone] = base; mid[gone] = false;
    }
    at[0] = 0; mid[0] = false;                         // 初めの組が、こちらが空にしたノードなら、その元の字も入る
    return { at, kind, mid };
  }
  // now[o] と was[w] から違ふ綴りは、それぞれ何字か。後の字がよく合つて、近い所を採る(重みは、青空文庫の dev の語の切れ目 89 万か所が全部合ふやうに決めた)
  function step(now, o, was, w) {
    let best = [1, 1], top = 0;
    for (let n = 1; n < 16 && 3 - n / 5 > top; n++) for (let x = 0; x <= n; x++) {
      const y = n - x;
      if (now[o + x] !== was[w + y] || o + x > now.length || w + y > was.length) continue;
      let v = -n / 5;
      for (let j = 0, u = 1; j < 12; j++, u /= 1.5) if (now[o + x + j] === was[w + y + j]) v += u;
      if (v > top) { top = v; best = [x, y]; }
    }
    return best;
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
      const place = places(parts).at;
      let at = 0, from = 0;
      r.strings = r.nodes.map((nd, i) => {
        at += nd.nodeValue.length;
        const a = from;
        from = i === r.nodes.length - 1 ? was.length : place[at];
        return was.slice(a, from);
      });
    }
    r.nodes.forEach((nd, i) => { ORIGINAL.set(nd, r.strings[i]); WRITTEN.set(nd, nd.nodeValue); });
  }
  // 変体仮名だけの字で、控へにも無ければ、頁が自分で書いた字なので、変へない
  function foreign(r) { const s = shown(r.nodes); return font.has(s) && !/[ぁ-ゖァ-ヺ一-鿿㐀-䶿]/.test(s) && !COPIES.get(s) && !known(r); }
  // 変へた字を、頁かほかの拡張機能が、すぐに元へ戻し続けることがある(YouTube No Translation は、題が元の字と違ふと、機械翻訳と見て戻す)。
  // その度に変換し直すと、一秒に何度も字がちらついて、記憶も使ひ続ける。それで、続けて戻された所(塊)は休ませて、頁のどこでも字が戻されなくなつてから、まとめて変換する。
  // 塊ごとに待つと、一つを戻した時の見回りで別の塊が戻され、互ひにいつまでも続く。書いた途端にまた戻された塊は、休みを倍にする(docs/extension.md「変えた字を戻し続けるページ」)
  const TIMES = new WeakMap();    // textNode → [続けて戻された回数, 前の時刻]。ノードを入れ替へて戻す頁では、新しいノードに引き継ぐ
  // 塊 → { wait: 休む長さ, wrote: 休んだ後で書いた時刻, rest: 休んでゐるか, texts・nodes: 休ませてゐる字とノード,
  //        seen: 前に戻されるか書き直された時刻, hold: 休みを延ばした時刻, run・slow: 一度の休みの間に、続けて・間を空けて書き直された回数, own: 頁が、こちらの書いた字と関はりなく書き直してゐる }
  const FIGHTS = new WeakMap();
  const REST = new WeakMap();     // textNode → その塊の FIGHTS
  const tired = new Map();        // 休んでゐる塊 → FIGHTS
  let stir = 0, nap = 0, fought = false;      // 変へた字が最後に戻された時刻 / 時計 / この頁で休ませたことがあるか
  const resting = (nd) => { const f = REST.get(nd); return !!f && f.rest; };
  function undone(el, nodes) {
    const now = performance.now();
    let f = FIGHTS.get(el), most = 0;
    for (const nd of nodes) {
      const [n, last] = TIMES.get(nd) || [0, 0], times = n && now - last < 700 ? n + 1 : 1;
      TIMES.set(nd, [times, now]); most = Math.max(most, times);
    }
    if (!f) {
      if (most < (fought ? 2 : 5)) return;
      FIGHTS.set(el, f = { wait: 3000, wrote: 0, rest: false, texts: new Set(), nodes: new Set(), own: false }); fought = true;
    } else if (!f.rest) {
      // 休みの間にも書き直してゐた頁は、時計で書き直してゐるだけなので、書いてすぐに戻されたのでなければ、休ませずに変換し直す
      const lived = now - f.wrote;
      if (f.own && lived >= 500 && most < 5) { for (const nd of nodes) REST.set(nd, f); return; }
      f.wait = lived < 500 ? Math.min(f.wait * 2, 1e9) : lived < 3000 ? Math.max(f.wait, Math.min(f.wait * 2, 12000)) : 3000;
    }
    Object.assign(f, { rest: true, own: false, run: 0, slow: 0, seen: now, hold: now }); tired.set(el, f); stir = now;
    lay(f, nodes); sleep();
  }
  // 休んでゐる所を、頁が同じ字で書き直した。変へた字はもう無いので、その塊の休みだけを延ばし、ほかの塊は待たせない。
  // 一度だけなら、戻した後で念の為にもう一度書いたのかも知れない。一度の休みの間に、間を空けて二度書き直したら、時計で書き直してゐると見て、もう延ばさない
  function again(el, nodes) {
    const f = FIGHTS.get(el), now = performance.now();
    if (now - f.seen < 700) f.run++; else { f.run = 0; if (++f.slow > 1) f.own = true; }
    if (!f.own || f.run > 3) f.hold = now;
    f.seen = now; lay(f, nodes); sleep();
  }
  function lay(f, nodes) {
    for (const nd of f.nodes) if (!nd.isConnected) f.nodes.delete(nd);      // 入れ替へて書き直す頁で、外れたノードを溜めない
    for (const nd of nodes) {
      REST.set(nd, f); f.texts.add(nd.nodeValue); f.nodes.add(nd);
      if (f.texts.size > 50) f.texts.delete(f.texts.values().next().value);      // 字を変へながら書き続ける所で、溜めない
      if (WRITTEN.has(nd) && ORIGINAL.get(nd) === nd.nodeValue) WRITTEN.set(nd, nd.nodeValue);      // 見えてゐるのは、もう元の字。次に同じ字を書かれても、変へた字を戻されたのではない
    }
  }
  const due = (f) => Math.max(stir, f.hold) + f.wait;
  function sleep() {
    clearTimeout(nap);
    if (tired.size) nap = setTimeout(wake, Math.min(...Array.from(tired.values(), due)) - performance.now());
  }
  function wake() {
    const now = performance.now(), up = Array.from(tired).filter(([el, f]) => !el.isConnected || now > due(f) - 5), roots = new Set();
    for (const [el, f] of up) {
      tired.delete(el); f.rest = false; if (el.isConnected) roots.add(el);
      for (const nd of f.nodes) if (nd.isConnected && !el.contains(nd)) roots.add(nearestBlock(nd));      // 休む間に、字だけがよその塊へ移された
      f.texts.clear(); f.nodes.clear();
    }
    if (enabled) for (const el of roots) process(el);
    sleep();
  }
  // 元の字に戻つた所(back: 塊 → テキストノード)と、休ませてゐる所で同じ字を書き直した所(same)。ノードを入れ替へて戻す頁では、外れたノードの元の字と比べる
  function restored(muts) {
    const back = new Map(), same = new Map(), gone = new Map(), put = (to, el, nd) => { if (!to.has(el)) to.set(el, new Set()); to.get(el).add(nd); };
    const block = (el) => inline(el) ? nearestBlock(el) : el, rests = (el, s) => { const f = FIGHTS.get(el); return !!f && f.rest && f.texts.has(s); };
    const ours = (nd) => ORIGINAL.has(nd) && WRITTEN.has(nd) && WRITTEN.get(nd) !== ORIGINAL.get(nd);
    for (const m of muts) {
      if (m.type === "characterData") {
        const nd = m.target, s = nd.nodeValue;
        if (!s || !nd.isConnected) continue;
        if (ours(nd) && s === ORIGINAL.get(nd)) put(back, nearestBlock(nd), nd); else if (rests(nearestBlock(nd), s)) put(same, nearestBlock(nd), nd);
      } else for (const nd of texts(m.removedNodes || [])) if (ours(nd)) {
        if (!gone.has(m.target)) gone.set(m.target, new Map());
        const was = gone.get(m.target), s = ORIGINAL.get(nd), times = TIMES.get(nd) || [0, 0];
        if (!was.has(s) || was.get(s)[0] < times[0]) was.set(s, times);
      }
    }
    for (const m of muts) if (m.type === "childList" && m.addedNodes.length && m.target.isConnected) {
      const el = block(m.target), was = gone.get(m.target);
      if (was || FIGHTS.has(el)) for (const nd of texts(m.addedNodes)) {
        const s = nd.nodeValue, times = was && was.get(s);
        if (!nd.isConnected) continue;
        if (times) { TIMES.set(nd, times); put(back, el, nd); } else if (rests(el, s)) put(same, el, nd);
      }
    }
    for (const [el, nodes] of back) undone(el, nodes);
    for (const [el, nodes] of same) if (!back.has(el)) again(el, nodes);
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
  const settings = () => ({ odoriji, model, ligature, hentaigana, kyuji, kata, oldwords, sense, common, names, hira, small });

  async function process(root) {
    if (!root) return;
    let { runs, rtNodes } = build(root);
    // 元テキストを記録(初回のみ)
    borrow(runs.filter((r) => !known(r)).map((r) => shown(r.nodes)));
    for (const r of runs) restore(r);
    runs = runs.filter((r) => !foreign(r) && !r.nodes.some(resting));
    rtNodes = rtNodes.filter((nd) => !resting(nd));
    if (!runs.length && !rtNodes.length) { font.strip(root); if (page.gone) page.gone(); return; }       // 日本語が消えた所の色と札(explain.js)
    if (weigh(runs, root)) { held = false; if (root !== document.body) return process(document.body); }

    for (const r of runs) r.nodes.forEach((nd, i) => { if (!ORIGINAL.has(nd)) { ORIGINAL.set(nd, r.strings[i]); if (r.strings[i] !== nd.nodeValue) WRITTEN.set(nd, nd.nodeValue); } });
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
    if (hentaigana && own === null) own = texts([document.body]).some((n) => font.has(source(n), n));      // 枠では、外の頁から写した字(restore)を数へない
    const done = [], wrote = [], cut = new Set();
    if (res.runs) {
      runs.forEach((r, ri) => {
        if (!r.nodes.every((nd, i) => same(nd, r.strings[i])) || r.nodes.some(editing) || r.nodes.some(resting)) return;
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
        if (!same(nd, rts[i]) || res.rt[i] === undefined || editing(nd) || resting(nd)) return;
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
    for (const r of lost) { restore(r); if (!foreign(r)) r.nodes.forEach((n, i) => { if (r.strings[i] !== n.nodeValue) { ORIGINAL.set(n, r.strings[i]); WRITTEN.set(n, n.nodeValue); back.push(n); } }); }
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
      restored(muts);                                // 控へ(ORIGINAL・WRITTEN)を直す前に見る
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
    // 小さい仮名を使ふ設定と、平仮名を変へない設定では、変換した頁にも小さい仮名がある。見分けられないので、読み直すまで何もしない。
    // mixed: その設定を最後に使つてゐた時(popup.js)。それより前に開いた頁も同じ
    const { hira, small, mixed } = await browser.storage.local.get({ hira: true, small: false, mixed: 0 });
    if (small || !hira || performance.timeOrigin < mixed) return /[ぁ-ゖ一-鿿]/.test(s);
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
