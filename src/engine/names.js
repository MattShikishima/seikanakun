// names.js — 仮名で書いた名前を歴史的仮名遣いにする(設定「仮名で書いた名前も直す」、既定オン。0.11.0)
//
// 規則と文脈モデルは名前に触らない(convert.js・context.js)。同じ読みでも漢字によって綴りが違い(りょう = 亮 りやう・遼 れう)、
// 一部だけ変わった形(おがは)にもなりやすいため。この設定を入れると、どの漢字で書いても綴りが同じになる名前だけを
// 表(names-table.js。train/names.cjs が作る)のとおりに変える: いのうえ → ゐのうへ・かおり → かをり・いわき → いはき。
//   1) 解析器が人名・地名と見た平仮名のトークン。品(姓・名・地)の合う綴りを使う
//   2) 解析器が知らずに割った並び(お|が|わ・ふじ|わら)。前が平仮名でなく、後ろが さん・くん 等か、助詞・平仮名でない字の時
(function (SK) {
  "use strict";
  const HIRA = /^[ぁ-ゖ]+$/, H1 = /[ぁ-ゖー]/;
  const TITLE = /^(さん|くん|ちゃん|さま|ちゃま|せんせい|先生|様(?![にな子でだ])|君|氏|殿)/;
  let T = null;
  function init() {
    T = { m: new Map(), max: 0 };
    for (const l of SK.NAMES.split("\n")) {
      const [r, h, c, only] = l.split("\t");
      if (!T.m.has(r)) T.m.set(r, []);
      T.m.get(r).push({ h, c, only: only === "1" });
      if (r.length > T.max) T.max = r.length;
    }
  }
  const kind = (t) => t.pos_detail_2 === "地域" ? "地" : t.pos_detail_3 === "姓" ? "姓" : t.pos_detail_3 === "名" ? "名" : "";
  const isName = (p) => !!p && p.t.pos_detail_1 === "固有名詞";

  SK.namesApply = function (text, pieces) {
    if (!SK.NAMES) return;
    if (!T) init();
    const starts = new Set(pieces.map((p) => p.start)).add(text.length);
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (p.keep || p.rule === "reading" || p.t.skRead || !HIRA.test(p.t.surface_form)) continue;
      //   (時期もあり|ますい は名前ではない)
      if (isName(p) && p.L >= 2 && !(i > 0 && pieces[i - 1].t.pos === "動詞" && pieces[i - 1].t.conjugated_form === "連用形")) {
        const k = kind(p.t), e = (T.m.get(p.t.surface_form) || []).find((x) => x.c === "*" || (k && x.c.includes(k)));
        // ひらい|ずみ(平泉)・ひらい|しん(避雷針)
        if (e && !(p.t.surface_form === "ひらい" && /^(ずみ|しん)/.test(text.slice(p.start + p.L)))) { SK.spanReplace(pieces, p.start, p.L, e.h, "name"); continue; }
      }
      // 割れた並び。前は文の頭か平仮名でない字(漢字の後なら名詞の後だけ。送り仮名を拾わない)。さん・くん が続くなら助詞の後でもよい
      const before = text[p.start - 1] || "", pv = pieces[i - 1];
      const open = !H1.test(before) && !(/[一-鿿々]/.test(before) && pv.t.pos !== "名詞");
      const after = !open && H1.test(before) && /^(助詞|接続詞)$/.test(pv.t.pos);
      if (!open && !after) continue;
      let hit = null;
      for (let len = 3; len <= T.max && HIRA.test(text.substr(p.start, len)) && p.start + len <= text.length; len++) {
        const s = text.substr(p.start, len), e = (T.m.get(s) || []).find((x) => x.c === "*" && x.only);
        if (!e) continue;
        const end = p.start + len, rest = text.slice(end), cut = starts.has(end), next = rest[0] || "";
        if (TITLE.test(rest)) { hit = { len, h: e.h }; continue; }                 // 解析器が おお|たさ|ん と切っていてもよい
        // 助詞の後は、すぐ後ろが漢字・片仮名の時だけ(の|おがわ|歯科)
        if (!cut || p.L >= len || (after && !/[一-鿿ァ-ヺ]/.test(next))) continue;
        // また|お|店・の|うまい・い|そう|だ: ふつうの文の切れ端は、助詞・助動詞で始まるか、それか接頭詞で終わる(お|が|わ・よね|ざ|わ・よし|お|か は名前の終わりの形)
        const last = pieces.find((q) => q.start + q.L === end), nx = pieces.find((q) => q.start === end);
        if (/^(助詞|助動詞)$/.test(p.t.pos) || !last || (/^(助詞|助動詞|接頭詞)$/.test(last.t.pos) && !/([かがさざ]わ|わら|おか)$/.test(s))) continue;
        if (len >= 4 ? !H1.test(next) || (nx && (nx.t.pos === "助詞" || isName(nx))) : /[一-鿿ァ-ヺ]/.test(next) && !/[だのにとがはも]$/.test(s)) hit = { len, h: e.h };
      }
      if (hit && !pieces.some((q) => q.rule === "reading" && q.start < p.start + hit.len && q.start + q.L > p.start)) SK.spanReplace(pieces, p.start, hit.len, hit.h, "name");
    }
  };
})(globalThis.SK);
