// stretch.js — 勢いで伸ばした語(ちがーう・こわーい・おっかしい・していまーす・とーおるっ)を、伸ばす字を除いて読む。0.16.0
//
//   解析器は、語の途中に ー や小さい母音があると、語を割って読む(とー|おる → 居る)。そこで、表の語の中にある伸ばす字だけを除いた文も解析し、
//   本当にその語と読めた時だけ、その語の所だけを直す: ちがーう → ちがう → ちがふ → ちがーふ。文のほかの所は、もとの文を読んだ結果のまま。
//   ・除いてよいのは、除けば ふつうの語になる時だけ。ー が母音の代わりの語(おはよー・そーゆー・おかーさん・しょーがない)は、どれも変えない。
//     どちらとも読める物(おーい・いーえ・くらーい・なーお)と、別の語のことが多い物(おもーい = 重い、まぁよう、さっそう、おーじさん)も入れない。だから、変えてよい語の方を並べる
//   ・表は、ウェブ・物語・青空文庫の文 4.9 億字で作り、別の 36 億字で確かめて、誤りの出た語を外した(docs/engine.md「伸ばした語」に数)。足す時は test-engine.cjs に似た語も加える
//
//   伸ばす字: ー〜～、前の字と同じ母音の小さい仮名(こわぁい)、語の 1・2 字目の後の勢いの っ(おっかしい)
(function (SK) {
  "use strict";
  const LONG = "ー〜～", SMALL = "ぁぃぅぇぉ";
  const VOWEL = new Map([["あかがさざただなはばぱまやらわゃ", "ぁ"], ["いきぎしじちぢにひびぴみり", "ぃ"], ["うくぐすずつづぬふぶぷむゆるゅ", "ぅ"], ["えけげせぜてでねへべぺめれ", "ぇ"], ["おこごそぞとどのほぼぽもよろをょ", "ぉ"]].flatMap(([k, v]) => [...k].map((c) => [c, v])));

  // 表: 今の形 → 歴史的仮名遣い(どれも同じ長さ)
  const W = new Map();
  const adj = (stem, hist, ends = "い く かっ さ そう") => { for (const e of ends.split(" ")) W.set(stem + e, hist + (e === "そう" ? "さう" : e)); };
  adj("こわ", "こは"); adj("かわい", "かはい", "い く かっ さ すぎ"); W.set("かわい", "かはい"); adj("かわゆ", "かはゆ"); adj("やわらか", "やはらか"); adj("くわし", "くはし"); adj("きわど", "きはど");
  adj("まず", "まづ", "い かっ そう"); adj("むずかし", "むづかし"); adj("はずかし", "はづかし"); adj("めずらし", "めづらし"); adj("おかし", "をかし", "い く かっ な"); adj("おおき", "おほき", "い く かっ な");
  adj("とお", "とほ", "い く かっ"); adj("あお", "あを", "い く かっ"); adj("ちいさ", "ちひさ", "い く かっ な"); adj("めんどうくさ", "めんだうくさ"); adj("けわし", "けはし"); adj("あわ", "あは", "い");
  const pairs = (s) => { for (const p of s.split(" ")) { const [a, b] = p.split(">"); W.set(a, b); } };
  pairs("ちがう>ちがふ ちがい>ちがひ ちがいま>ちがひま ちがわ>ちがは まちがい>まちがひ まちがえ>まちがへ まちがう>まちがふ おもう>おもふ もらう>もらふ もらい>もらひ もらえ>もらへ もらわ>もらは おねがい>おねがひ ねがう>ねがふ ねがい>ねがひ " +
    "わらう>わらふ わらえ>わらへ わらい>わらひ わらわ>わらは しまう>しまふ しまえ>しまへ しまい>しまひ おしまい>おしまひ つかまえ>つかまへ おわり>をはり おわる>をはる おわっ>をはつ かえる>かへる かえり>かへり かえれ>かへれ かえろ>かへろ " +
    "まわる>まはる まわれ>まはれ まわり>まはり まわっ>まはつ かわる>かはる かわっ>かはつ かわら>かはら たたかう>たたかふ たたかえ>たたかへ たたかい>たたかひ くらえ>くらへ おしえ>をしへ こたえ>こたへ かぞえ>かぞへ そろえ>そろへ " +
    "うたう>うたふ おどる>をどる おどろ>をどろ きらい>きらひ におい>にほひ");
  pairs("おまえ>おまへ なまえ>なまへ しずか>しづか わずか>わづか しあわせ>しあはせ かわいそう>かはいさう おじさん>をぢさん おばさん>をばさん おじちゃん>をぢちやん おじいさん>おぢいさん おじいちゃん>おぢいちやん じいちゃん>ぢいちやん じいさん>ぢいさん ありがとう>ありがたう おめでとう>おめでたう おはよう>おはやう さようなら>さやうなら おかえり>おかへり " +
    "ちょうだい>ちやうだい だいじょうぶ>だいぢやうぶ ほんとう>ほんたう とりあえず>とりあへず ようやく>やうやく おとこ>をとこ おんな>をんな おとめ>をとめ すえながく>すゑながく おまわりさん>おまはりさん ついに>つひに じょうず>じやうず いなか>ゐなか");
  // 二字の語は、それだけの句の時だけ(そーう！)
  const ALONE = new Map([["そう", "さう"], ["まえ", "まへ"]]);
  // 初めの字だけを伸ばした形は、間投詞と次の語かも知れない(あぁ|おいで・いー|なかま・おー|わりぃ・ねー|がいい・もー|らいねん・とーおいてく)。この語は、後ろが平仮名でない時だけ
  const SPLIT = /^(?:あお[いく]|あわい|いなか|おわり|ねが[いう]|もら[いうえわ]|とお[いく]|おおき[いくな]|おど[ろる]|まずい|おとこ|おんな|おとめ|わらい|におい|こわかっ)$/;
  const LONGEST = 9, TITLE = /^(?:さ[ー〜～ぁ]*ん|ちゃ[ー〜～ぁ]*ん|く[ー〜～ぅ]*ん|さ[ー〜～ぁ]*ま|せんぱい|せんせい|先輩|先生|様|君)/;
  const isLong = (c) => !!c && LONG.includes(c);
  const isMark = (s, i) => isLong(s[i]) || (i > 0 && SMALL.includes(s[i]) && (VOWEL.get(s[i - 1]) === s[i] || isLong(s[i - 1]) || s[i - 1] === s[i]));
  const after = (s, to) => s.slice(to, to + 40).replace(/^[ー〜～ぁぃぅぇぉっ]+/, "");

  let N = null;                                                    // 名前の表(names-table.js): 読み → 綴り
  function nameTable() {
    if (N) return N;
    N = new Map();
    for (const l of (SK.NAMES || "").split("\n")) { const [r, h] = l.split("\t"); N.set(r, (N.get(r) || new Set()).add(h)); }
    return N;
  }

  // 伸ばす字の入つた語の候補: { from, to = 文の中の範囲、at = 語の字ごとの位置、w = 伸ばす字を除いた語、kind, h = 綴り }
  function candidates(s, names) {
    const c = [];
    for (const m of s.matchAll(/[ぁ-ゖー〜～]+/g)) {
      const r = m[0], pos = [];
      if (!/[ー〜～ぁぃぅぇぉっ]/.test(r)) continue;
      for (let i = 0; i < r.length; i++) if (i === 0 || !isMark(s, m.index + i)) pos.push(m.index + i);
      const sq = pos.map((i) => s[i]).join(""), marked = pos.length < r.length;
      for (let i = 0; i < sq.length; i++) for (let n = Math.min(LONGEST, sq.length - i); n > 1; n--) {
        let w = sq.substr(i, n), at = pos.slice(i, i + n);
        if (!marked && !/^.{1,2}っ/.test(w)) break;                                                     // 速さのため: 伸ばす字も勢いの っ も無い
        for (const k of [1, 2]) if (n > 3 && w[k] === "っ" && !W.has(w) && W.has(w.slice(0, k) + w.slice(k + 1))) { w = w.slice(0, k) + w.slice(k + 1); at = at.filter((_, j) => j !== k); break; }
        const from = at[0], to = at[at.length - 1] + 1, before = sq.slice(0, i), add = (kind, h) => c.push({ from, to, at, w, kind, h });
        if (to - from === w.length) continue;                                                           // 間に伸ばす字が無い
        const first = to - from - w.length === at[1] - from - 1;                                        // 伸ばす字は、初めの字の後だけ
        if (W.has(w)) {
          // おじーさん は おじいさん。おーじさん は 王子さん、おーばさん は 名前の事がある
          if (/^お[じば]い?(?:さん|ちゃん)$/.test(w) && (at[1] - from > 1 || (w[2] !== "い" && at[2] - at[1] > 1))) continue;
          // うわぁーっ・かわーっ(声)、あっおい待て、とおーくん(人)、と|お～いお茶
          if (/^[おかま]わっ$/.test(w) && at[2] - at[1] > 1) continue;
          if (/^あお/.test(w) && s.slice(from, to).includes("っ")) continue;
          if ((w === "とおく" && s[to] === "ん") || (w === "とおい" && /^お茶/.test(s.slice(to)))) continue;
          // まぁ|わりと・お〜|もう１０月・だったし|まぁいいか・ねんちー|がいた は、別の語
          if (first && (/^ま[わち]/.test(w) || (/^お[もわ]/.test(w) && w !== "おわり"))) continue;
          if (first && SPLIT.test(w) && !(w === "おわり" ? /^(?:っ*(?:$|[^ぁ-ゖー〜～っ])|だ|です|[かよね])/ : /^[っー〜～]*(?:$|[^ぁ-ゖー〜～っ])/).test(s.slice(to))) continue;
          const next = s.slice(to);
          // おねーが|いる・うちが|ーわるい・たのしー|まいにち・ありがとー|うれしい は、語の切れ目が別の所にある
          if ((/^お?ねがい$/.test(w) && /^[るたなて]/.test(next)) || (w === "ちがわ" && !/^(?:な|ね|ず|ん|へん|ぬ)/.test(next)) || (first && /^しま/.test(w) && /[ぁ-ゖ一-鿿々]/.test(s[from - 1] || ""))) continue;
          if (/^ちが[いう]$/.test(w) && /[ぁ-ゖ]/.test(s[from - 1] || "") && /^(?!よ|の|ん|ね|な|け|か|わ|だ|じゃ|で|ま[すし]|と|っ(?:て|す|ぽ|[^ぁ-ゖ]|$)|し(?:ね|な|[^ぁ-ゖ]|$))[ぁ-ゖ]/.test(next)) continue;      // くちがー|いたい
          if (/う$/.test(w) && isLong(s[to - 2]) && /^(?:ざ|そ(?!う)|ま|る|れ|ち(?!が)|け|み|え|た)/.test(next)) continue;
          if ((w === "ちがい" && /^[たるな]/.test(s.slice(to))) || (/^しま/.test(w) && /ぁ/.test(s.slice(from, to)))) continue;
          add("word", W.get(w));
        } else if (ALONE.has(w) && i === 0 && !/[一-鿿々ァ-ヺ]/.test(s[from - 1] || "") && !/^[ぁ-ゖ]/.test(after(s, to))) add("word", ALONE.get(w));
        // 今、せんたく中・今、すぐ・今、したいこと
        else if (/^ま/.test(w) && isLong(s[from + 1]) && /^(?:せん(?:たく|せい|ぱい|ざい|そう|しゅう|じつ|とう|ちょう)|した[いくがらをにも]|す(?:ぐ|ご|っご|き|てき|ば|わ|べ|な))/.test(sq.slice(i + 1))) continue;
        // していまーす・行きまーした・すみませーん(まぁしょうがない・ありがとごじゃいまーす は別)。変はるのは前の語
        else if ((w === "ます" || (w === "まし" && sq[i + 2] === "た") || (w === "ませ" && sq[i + 2] === "ん")) && (isLong(s[from + 1]) || (w === "ます" && /^(?:$|[^ぁ-ゖ]|[よねかっ])/.test(s.slice(to)))) && !/(?:ご|じゃい?)$/.test(before)) add("masu");
        else if (/^(?:くん|ちゃん|さん)$/.test(w) && i > 1 && !/[かじばとにね]$/.test(before)) add("title");
        else if (w === "ない" && /[いえてでらわかたがさばま]$/.test(before)) add("nai");
        else if (w === "じゃん" && /[いるたうだんな]$/.test(before) && (!isLong(s[from - 1]) || /い[ー〜～]$/.test(s.slice(0, from)))) add("jan", "ぢやん");
        else if (names && n > 2 && nameTable().has(w)) add("name");
      }
    }
    // 違ーう
    for (const m of s.matchAll(/違[ー〜～]+[ういえわ]/g)) { const e = m[0].slice(-1), i = m.index; c.push({ from: i, to: i + m[0].length, at: [i, i + m[0].length - 1], w: "違" + e, kind: "word", h: "違" + { う: "ふ", い: "ひ", え: "へ", わ: "は" }[e] }); }
    c.sort((x, y) => y.w.length - x.w.length || x.from - y.from);                                       // 長い語が先。重なる物は捨てる
    const keep = [];
    for (const x of c) if (!keep.some((y) => x.from < y.to && y.from < x.to)) keep.push(x);
    return keep;
  }

  // 伸ばす字を除いて解析した結果 P で、候補 x は本当にその語と読まれたか。i = 除いた文での位置。読まれたら、書き換える所 { from, n = 除いた文での字数, i } を返す
  function heard(x, i, q, s, P, conv, owner, list) {
    const p = owner[i], e = owner[i + x.w.length - 1], got = conv.slice(i, i + x.w.length).join("");
    if (!p || p.keep) return null;
    const whole = { i, n: x.w.length };
    // ます・ない は、すぐ前の動詞を直す(していまーす・買いまーす・似合わなーい・お風呂はいりまーす)。がんばいまーす は 居る ではない
    if (x.kind === "masu" || x.kind === "nai") {
      const v = P[P.indexOf(p) - 1];
      if (p !== e || p.start !== i || p.t.basic_form !== (x.kind === "nai" ? "ない" : "ます") || !v || !/^(?:動詞|助動詞)$/.test(v.t.pos) || v.conv.length !== v.L || v.span) return null;
      return x.kind === "masu" && v.conv === "ゐ" && v.start > 0 && /[ぁ-ゖ]/.test(q[v.start - 1]) && !/[てでにはがもをへとらかんだ]/.test(q[v.start - 1]) ? null : { i: v.start, n: v.L };
    }
    // とおるくーん・おぐらさーん。名字の中の ー は お の代はりの事が多いので、名字は伸ばしてゐない時だけ
    if (x.kind === "title") { const v = P[P.indexOf(p) - 1]; return p === e && p.t.pos_detail_1 === "接尾" && v && v.rule === "name" && v.conv.length === v.L && (v.t.pos_detail_3 === "名" || s.startsWith(q.substr(v.start, v.L), x.from - v.L)) ? { i: v.start, n: v.L } : null; }
    if (x.kind === "jan") return got === x.h ? whole : null;
    if (x.kind === "name") {
      // 下の名前だけ。名字は、おーたにさん(大谷)・おーはら(大原)のやうに、ー が お の代はりのことが多い
      const right = after(s, x.to), title = TITLE.test(right);
      if (x.at[1] - x.from > 1 && /[あいえおさなねはへほまもやよわ]/.test(q[i]) && nameTable().has(x.w.slice(1))) return null;      // なー、みおちゃん
      return p.rule === "name" && p.t.pos_detail_3 === "名" && p.start === i && p.conv.length === p.L && p.L === x.w.length && nameTable().get(x.w).has(got) && !(q[i] === "お" && x.at[1] - x.from > 1) && (title || !/^[ぁ-ゖ一-鿿ァ-ヺー]/.test(right)) && !/[ぁ-ゖー〜～]/.test(s[x.from - 1] || "") ? whole : null;
    }
    const at = P.indexOf(p), v = i > 0 && p.start === i && /[ぁ-ゖ]/.test(q[i - 1]) && !list.some((y) => y.to === x.from) ? P[at - 1] : null;          // 平仮名の後では、助詞や独り立ちの語の後だけ(みすちーがいました は 違い ではない)と、伸ばした語の続き(ちがーうちがーう)
    if (v && !(v.t.pos === "名詞" && v.t.pos_detail_1 === "接尾") && !/^(?:助詞|助動詞|感動詞|副詞|連体詞|接続詞|形容詞|フィラー)$/.test(v.t.pos)) return null;
    if (x.w === "あおい") { const r = P[at + 1]; if (!r || r.start !== i + 3 || r.t.pos !== "名詞" || /^(?:接尾|非自立)$/.test(r.t.pos_detail_1) || !/^[ぁ-ゖ一-鿿ァ-ヺ]/.test(r.t.surface_form)) return null; }      // あーおい！ は 葵 かも知れない(あふひ)
    return got === x.h && (p.start === i || conv.slice(p.start, i).join("") === q.slice(p.start, i)) ? whole : null;
  }

  // じーさん・じぃちゃん・じーじ → ぢ。じゃー(では)→ ぢやー: 句の頭で 後ろが どう・もう などの時と、それ・これ・ん の後と、ない・ありません の前。
  // 音(じゃーっと・セミがじーじー鳴く)・じぃじょ・らじゃー・ばんじゃーい は変へない。伸ばす字はそのまま書くので、解析し直さない
  const JI = /じ(?:[ー〜～]|ぃ)+(?:さ[ー〜～ぁ]*ん|ちゃ[ー〜～ぁ]*ん|じ(?![ゃゅょぇじー〜～]|ぃ+[とっ鳴い]))/g, JA = /じゃ[ー〜～]+/g;
  const JA_NOT = /^(?:な(?:い|かっ|く|かろ|きゃ|けりゃ|さそ)|ね[えぇー]|あ(?:りま|るま|かん)|まいか|いかん)/;
  const JA_NEXT = /^(?:ど[うーんこれの]|も[うー]|ちょ|いくら|いつ|いっ[たそし]|また|まず|ね(?![じこ])|な[んにぜ]|そ[ろうーのっれん]|こ[れのうー]|あ[のとれんたな]|お(?![っい])|今|次|私|俺|僕|明日|行|さ[っよ])/;
  function grand(s, pieces) {
    const put = (at, n) => SK.spanReplace(pieces, at, n, SK.fullSizeKana(s.substr(at, n).replace(/じ/g, "ぢ")), "phrase");
    if (!/じ[ゃぃー〜～]/.test(s)) return;
    // セミの声: じーじ、じーじ、と鳴く
    const again = (m) => /じ$/.test(m[0]) && (/^[、…‥ 　]*(?:じ[ー〜～ぃ]+じ|と[鳴音な])/.test(s.slice(m.index + m[0].length)) || /じ[ー〜～ぃ]+じ[、…‥ 　]*$/.test(s.slice(0, m.index)));
    for (const m of s.matchAll(JI)) if (!again(m) && /(?:^|[^ぁ-ゖァ-ヺー]|お|ひ[ーい]?|[のがはもとに、])$/.test(s.slice(Math.max(0, m.index - 2), m.index))) { const o = s[m.index - 1] === "お" ? 1 : 0; put(m.index - o, m[0].length + o); }      // おじーさん は おぢいさん(をぢさん ではない)
    for (const m of s.matchAll(JA)) {
      const l = s.slice(Math.max(0, m.index - 3), m.index), r = s.slice(m.index + m[0].length, m.index + m[0].length + 6);
      const call = /(?:^|[「『。！？!?…\s　（(])$/.test(l) && /^、(?!っ?と|じゃ[ー〜～])/.test(r);                        // じゃー、行こう(水の音の じゃー、じゃー、 は別)
      if (call || (JA_NOT.test(r) && !/[うん]$/.test(l)) || (/(?:^|[「『、。！？!?…\s　（(])$/.test(l) && JA_NEXT.test(r)) || (/(?:[そこ]れ|そん|[^ぁ-ゖ]ん)$/.test(l) && !/^(?:っと|ん|じゃ|い|$)/.test(r)) || (/[るいただな]ん$/.test(l) && /^[なね]/.test(r))) put(m.index, m[0].length);
    }
  }

  // 伸ばした字のすぐ隣で、別の語と読まれて変はつた所を元に戻す: このまず～っと(→ づ)・うえーん・わーっと(→ はーつと)・うわー・まいうー・もうし～らない(もうしー！ は 申し)・ジャガーずさん・とー|おる(→ をる)・そーう|っと
  //   [所, 字数, 誤つた綴り]。その綴りになつた時だけ戻す(とーおるっ → とーほる は、名前と読んだ正しい綴り)。わ は、声と句の終わりの助詞だけ(こわ～い・似合わーん・終わーり・にわーとり の は は正しい)
  const NOT = [[/ず[ー〜～ぅ]+っ?と/g, 1, "づ"], [/うえ[ー〜～ぇ]+[んっ]/g, 2, "うへ"], [/わ[ー〜～ぁ]+っと|(?<![ぁ-ゖー〜～一-鿿々])わ[ー〜～ぁ]+|(?<=[いたるだ])わ[ー〜～ぁ]+(?![ぁ-ゖ])/g, 1, "は", true], [/うわ[ー〜～ぁ]+/g, 2, "うは"], [/まいう[ー〜～]/g, 3, "まいふ"], [/もう(?=し[ー〜～]+ら|しゃ[ー〜～]+な)/g, 2, "まう"], [/(?<=だ[ー〜～]+)まえ/g, 2, "まへ"],
    [/(?<=[ー〜～])ず(?=さん(?![なだに]))/g, 1, "づ"], [/(?<=[ー〜～])じ(?=さん)/g, 1, "ぢ"], [/(?<=(?:^|[^ぁ-ゖァ-ヺー])と[ー〜～]+)おる/g, 2, "をる"], [/(?<=[ー〜～])おれ(?=[がはもにのをと、。！？!?…」]|たち|さま|$)/g, 2, "をれ"], [/(?<=すご[ー〜～]+)い(?=[一-鿿ァ-ヺ])/g, 1, "ゐ"], [/(?<=^|[がにを、。…　「『 ])そう(?=[ー〜～]+っと)/g, 2, "さう"]];
  function guard(s, pieces) {
    if (!/[ー〜～]/.test(s)) return;
    for (const [re, n, bad, token] of NOT) for (const m of s.matchAll(re)) {
      const now = pieces.filter((p) => p.start < m.index + n && p.start + p.L > m.index);
      if (token && !(now.length === 1 && now[0].start === m.index && now[0].L <= m[0].length + 1)) continue;
      if (now.every((p) => !p.keep && p.conv.length === p.L && !p.span) && now.map((p) => p.conv).join("").substr(m.index - now[0].start, n) === bad) SK.spanReplace(pieces, m.index, n, s.substr(m.index, n), "");
    }
  }

  // read(文) → pieces。SK.analyze から使ふ
  SK.stretchRead = function (s, read, names) {
    const pieces = read(s);
    guard(s, pieces);
    if (!/[ぁ-ゖ違][ー〜～ぁぃぅぇぉっ]/.test(s)) return pieces;
    let list = candidates(s, names);
    for (let round = 0; list.length && round < 3; round++) {
      const drop = new Set(), map = [], inv = new Map();
      for (const x of list) for (let k = x.from; k < x.to; k++) if (!x.at.includes(k)) drop.add(k);
      let q = "";
      for (let k = 0; k < s.length; k++) if (!drop.has(k)) { inv.set(k, q.length); map.push(k); q += s[k]; }
      const P = read(q), conv = new Array(q.length).fill(""), owner = new Array(q.length).fill(null);
      for (const p of P) { if (p.conv.length === p.L) for (let i = 0; i < p.L; i++) conv[p.start + i] = p.conv[i]; else conv[p.start] = p.conv; owner.fill(p, p.start, p.start + p.L); }
      const got = list.map((x) => heard(x, inv.get(x.from), q, s, P, conv, owner, list));
      if (got.some((g) => !g)) { list = list.filter((x, k) => got[k]); continue; }
      for (const { i, n } of got) {
        const from = map[i], to = map[i + n - 1] + 1;
        let c = "";
        for (let k = from; k < to; k++) c += inv.has(k) ? conv[inv.get(k)] : SK.fullSizeKana(s[k]);
        if (c.length === to - from) SK.spanReplace(pieces, from, to - from, c, owner[i].rule || "phrase");
      }
      break;
    }
    grand(s, pieces);
    return pieces;
  };
})(globalThis.SK);
