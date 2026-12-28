// start.js — content.js と explain.js を動かし始める。頁と、その中の枠(iframe)に一つずつ入る(manifest の all_frames)。
// 枠では、画面に出る日本語の字が出るまで待つ。広告などの、字の無い枠が何十もある頁があるので、それまでは設定も読まず、何も登録せず、背景にも何も送らない
// (browser.* に触るだけでも、枠ごとにメモリーを使う)。
// 大きさの無い枠(display:none など)でも、見えるようになるまで待つ。そういう枠で送信の返事を受け取り、中の字を読んで使う頁があり、変えると返事が変わってしまう。
"use strict";
{
  const JP = /[ぁ-ゖァ-ヺ一-鿿㐀-䶿\u{1B001}-\u{1B11E}]/u;      // content.js の JP_RE と同じ
  const NEVER = "head, script, style, noscript, textarea, code, pre, kbd, samp";      // content.js が変えない所(SKIP_TAGS)と題
  const framed = window.top !== window;
  const start = (late) => { seikanaContent(framed, late); seikanaExplain(); };
  // 広告の枠では、script や書体の名(font-family: メイリオ)にだけ日本語のあることが多いので、字のある所まで見る
  const shows = (n) => {
    const text = n.nodeType === Node.TEXT_NODE;
    if (!JP.test(text ? n.nodeValue : n.textContent)) return false;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t = text ? n : w.nextNode(); t; t = w.nextNode()) if (JP.test(t.nodeValue) && t.parentElement && !t.parentElement.closest(NEVER)) return true;
    return false;
  };
  if (!framed) {
    // match_origin_as_fallback のため、枠でない about:blank(新しいタブなど)と blob: にも入る。そこは変換しない
    if (!/^(about|blob):$/.test(location.protocol)) start(false);
  } else {
    let seen = !!document.body && shows(document.body), size = null, root = null;
    const late = !seen, watch = new MutationObserver((muts) => {
      seen = seen || muts.some((m) => m.type === "characterData" ? shows(m.target) : Array.from(m.addedNodes).some(shows));
      go();
    });
    const go = () => {
      if (!seen) return;
      if (innerWidth || innerHeight) { watch.disconnect(); if (size) size.disconnect(); removeEventListener("resize", go); start(late); return; }
      // 見えるようになると、一番外の要素に大きさが付く。頁が document.open() で書き直すと、その要素が替わる
      // 幅を決めてある頁(html { width: 980px })では要素の大きさが変わらないので、窓の知らせも見る
      if (!size) size = new ResizeObserver(go);
      addEventListener("resize", go);                      // document.open() で外れるので、そのたびに(二度足しても一つ)
      if (root !== document.documentElement && (root = document.documentElement)) size.observe(root);
    };
    watch.observe(document, { childList: true, subtree: true, characterData: true });
    go();
  }
}
