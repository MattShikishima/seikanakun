// hentai.js — 変体仮名: 当時の活字の使い分けで、助詞と、文節の中の位置から字体を選ぶ(設定。書き方とは別に選ぶ)
//
//   明治風: 助詞の は → 𛂞・ば → 𛂞゙・に → 𛂌、文節の頭の し → 𛁈(する の し は除く)、文節の頭でない か・が → 𛀚・𛀚゙。
//   字と所は、下の表 STYLES に書き方ごとに一つずつ。設定は書き方の名前を持つので、足す時は表を足す。出どころは docs/engine.md「変体仮名」。
//
//   綴りは変えない(は を は の別の字体で書くだけ)。それで、既に歴史的仮名遣いの文(keep)でも使う。HIST_MARK に掛からない旧仮名の文は半分ほどあり、
//   keep だけを残すと、旧仮名の頁が半分だけ変わる。そのために、解析器が 買|は|ない と切る語の は を助詞と取り違えない見張り(inWord)が要る。
//   今の綴りから変えた文では、動詞の は(買はない)は わ の語の中にあるので、紛れない。
//
//   字は 2 単位(サロゲート対)、濁れば 3 単位(U+3099 を足す)になる。それで、ここでは字を書き換えず、p.hen(conv の 1 単位ごとの、書く字)だけを付け、
//   ノードへ配り、踊り字にした後の、最後の一手(SK.hentaiWrite)で書く。途中の手順はどれも 1 字 = 1 単位のまま。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  const DAKU = "\u3099", own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // 仮名 → [字, 所]。particle = 助詞の は・ば と、助詞・副詞の終わりの に / head = 文節の頭 / inner = 文節の頭でない所(か は、複合語の後の語の頭も除く)
  const STYLES = SK.HENTAI = {
    meiji: {
      "は": ["\u{1B09E}", "particle"], "ば": ["\u{1B09E}" + DAKU, "particle"], "に": ["\u{1B08C}", "particle"],      // 𛂞(八)・𛂌(爾)
      "し": ["\u{1B048}", "head"], "か": ["\u{1B01A}", "inner"], "が": ["\u{1B01A}" + DAKU, "inner"]                  // 𛁈(志)・𛀚(可)
    }
  };
  // 設定の値 → 書き方の名前(無ければ "")。0.13.0 までの「助詞を変体仮名で書く」(true)は明治風
  SK.hentaiStyle = (v) => (v === true ? "meiji" : typeof v === "string" && own(STYLES, v) ? v : "");

  const JP = /[\p{L}\p{N}々〆ー]/u;
  // 句の頭(行の頭・空き・読点や開く括弧の後)。ここの 1 字の「助詞」は、助詞ではなく語の切れ端のことが多い(にじ・はこ・分かち書きの文)。閉じる括弧や % の後は助詞
  const LOOSE = /[\s\u3000「『（(“‘《〈【［\[、。，．！？!?…‥・—―♪～〜]$/;

  // 語の頭が、文節のどこに当たるか。H = 文節の頭 / J = 複合語の後の部分の頭 / M = 付属語・語の続き / S = 記号
  function places(pieces) {
    const out = [];
    let prev = null, fresh = true, before = "";
    for (const p of pieces) {
      const t = p.t, s = t.surface_form, a = t.pos, b = t.pos_detail_1;
      if (!JP.test(s)) { out.push("S"); fresh = true; prev = null; before = s; continue; }
      const loose = fresh && (!before || LOOSE.test(before));
      const q = prev && prev.t, joined = q && q.pos === "助詞" && /[てで]$/.test(q.surface_form);
      let st = "H";
      if (a === "助詞" || a === "助動詞") st = loose ? "H" : "M";
      else if (b === "接尾") st = q && q.pos === "助詞" ? "H" : "M";                                        // 木箱の|かげ
      else if (a === "名詞" && b === "非自立" && /^(の|ん)$/.test(s)) st = "M";
      else if (b === "非自立" && (a === "動詞" || a === "形容詞")) st = a === "動詞" && /^(て|で|と|ど|ち|じ)/.test(s) ? "M" : joined || !q ? "H" : q.pos === "助詞" ? "H" : "J";
      else if (q && q.pos === "接頭詞") st = "J";
      else if (q && a === "名詞" && q.pos === "名詞" && !/^(副詞可能|非自立|代名詞)$/.test(b) && !/^(副詞可能|代名詞|非自立)$/.test(q.pos_detail_1)) st = "J";
      else if (q && a === "動詞" && q.pos === "動詞" && /^連用形$/.test(q.conjugated_form)) st = "J";
      if (fresh && (st === "J" || b === "接尾")) st = "H";
      out.push(st); fresh = false; prev = p; before = s;
    }
    return out;
  }

  // ---- 旧仮名の文の ハ行の語。解析器は今の仮名遣いしか知らないので、買はない を 買|は(助詞)|ない と切る ----
  // その前の字(云・買・思 …)と、後ろに来る活用の形(ない・ぬ・れ …)の両方が合う所だけを、語の中と見る。場合は・相違は・試合は は、前の語の全体を見るので助詞のまま
  const HA = "云言謂曰思問訪買會会逢遭遇合食喰使遣笑歌唄謡謠唱願拂払拾洗習養失奪争爭戦戰闘鬪鬭従從随隨順追逐負襲救誘嫌疑違匂舞酔醉吸縫狂迷雇傭慕補祝呪競償繕装裝漂賄賑囲圍叶適庇覆掩蔽這伴扱構關関厭揃貰給諍占窺伺候請乞恋戀患憂惑揮奮振損害煩労勞沿添副纏綯担擔整調齊斉弔弄詛誓詠購贖賜通敬飼集震酬拒拭掬支浚濯狙祓臭行衒商喪培報宣交囚絡能称稱";
  const STEM = new RegExp("^(?:.*[似間見出振手付請背取向引競落吟仕抱組嘲])?[" + HA + "]$", "u");
  const KSTEM = /(?:おも|しま|もら|ちが|(?<!さ)かな|かま|うた|わら|はら|まよ|なら|ねら|さそ|つか|そろ|うば|すく|きら|さから|したが|うしな|あつか|おこな|ともな|あらそ|たたか|うたが|ととの|やしな|むか|ふるま|にほ|ただよ)$/;
  const TAIL = /^(?:な[いくきさ]|な[かけ][つれらっ]|[ずぬねれせばゞ]|ざ[らりるれ]|さ[れせずな]|さう(?=と[すし])|しめ|る[るゝ]|[うふ](?=[とかぞぜさや、。」…！？]|$)|ん(?=[とかでばぞやさし、。」…！？]|$)|で(?=[、は]))/;
  const RU_STEM = /^.?[終変變代替換加關関携交備具教伝傳横橫賜給障触觸係拘預授廻]$/u, RU = /^(?:[らりるれ]|つ[たてちと])/;                          // 終はる・加はつた
  const SU_STEM = /^(?:見?廻|[現表顕顯露交通荷終震惑漂潤煩狂匂負味合会會食喰言云思使遣遇揃違沿纏買笑慕伝傳])$/u;                                               // 現はす・言はす
  const SU = /^(?:さ(?!う|ら|て|ん|ま|き|す|つ|ほど|と|ぞ)|せ|し(?=[てたつなまい難、。]|$)|す(?!べて|たす|ぐ|つか|こ|で|な)(?=[るれとのがはたべほ暇時、。]|$))/;
  const WORDS = /ふくらはぎ|あさはか(?=さ|な(?!り)|に|だ|で)|ふさはし|うるはし|せはし[いくきげなさ]|けはし[いくきげさ]|けはひ|さいはひ|(?<![ぼおよ])くはへ(?=[てたらるずな])|[味賑]は[せうつふひへ]|[忌痛疑労勞煩厭憂]はし[いくげかさ]|すなはち|いはゆ|いは[くば]|やはら|にはか(?=に|な[^らひはふくどり])|にはとり(?!わけ|あえ|あへ|つ)|くはし[いくさ]|いまはし(?:[いきげさ]|く(?!じ))|[見きりをめてひ]まは[しすさせ]|たはむ|さはやか|はひ(?:[つっ][たて]|る(?=[と時、。」])|ら[なずぬ]|り(?=[またこ口]))/gu;
  const WORDS_OLD = /さは[らりるれつ](?!か)|たは[むけ]|うは[きさ]|ふはふ|そはそ|やはり|まは[しすさりるれつ]|かは(?:い|つ[たて]|る[^い]|り[にのを])/gu;      // keep の文だけ(今の文では 朝は、かは… と紛れる)
  const CUT = /^[あぷぶいうえおふわ]$/, CUT_OLD = /^[あいえおかくこすつにぬぶぷまやゆわせ]$/;                                                    // あ|は|はは のような切れ端
  const hit = (re, s, at) => { for (const m of s.matchAll(re)) if (m.index <= at && m.index + m[0].length > at) return true; return false; };
  const near = (ps, n, d) => { let s = ""; for (let i = n + d; ps[i] && s.length < 4; i += d) s = d < 0 ? ps[i].conv + s : s + ps[i].conv; return d < 0 ? s.slice(-4) : s.slice(0, 4); };
  // ps[n] の は(1 字だけの「助詞」)は、語の一部か
  function inWord(ps, n) {
    const q = ps[n - 1], r = ps[n + 1], old = ps[n].keep, b = near(ps, n, -1), a = near(ps, n, 1), w = q ? q.conv : "";
    if (/は$/.test(w) || (q && /はっ$/.test(q.t.surface_form))) return true;                              // はっはっは
    if (q && q.t.pos === "助詞" && /^[がを]$/.test(w)) return true;                                       // が|は|づむ・を|は|づす(助詞の は は、が・を の後に来ない)
    if (r) {
      const s = r.t.surface_form;
      if (/^は+[っつ]*$/.test(r.conv) || (s[0] === "い" && r.conv[0] === "ひ") || (r.t.pos === "動詞" && /^な[しさすせそ]/.test(r.conv))) return true;      // は|いる(ひる)・は|なした
      if ((w === "に" && /^い[るっりれら]$/.test(s) && r.conv[0] === "い") || (old && w === "へ" && /^い[るりつっ]/.test(a))) return true;
    }
    if (q && (((old ? CUT_OLD : CUT).test(w) && !/^助(詞|動詞)$/.test(q.t.pos)) || (q.t.pos === "形容詞" && q.t.conjugated_form === "基本形"))) return true;
    if (r && r.t.surface_form === "しい" && /[\p{Script=Han}]$/u.test(w) && !/^しい[たてら茸]/.test(a)) return true;           // 汚はしい・相応はしい
    const ara = /(?:まぎら|あら)$/.test(b), s = b + "は" + a;
    return ((STEM.test(w) || KSTEM.test(b)) && TAIL.test(a)) || ((ara || RU_STEM.test(w)) && RU.test(a)) || ((ara || SU_STEM.test(w)) && SU.test(a)) || hit(WORDS, s, b.length) || (old && hit(WORDS_OLD, s, b.length));
  }

  // 助詞の ば が続ける形か。言い切りの形の後の ば は、語の切れ端(らん|ば|ちやん・た|ば|あひ・す|ば|しつこい)。願はくば・なくんば・知れなば は助詞
  function canBa(ps, n) {
    const q = ps[n - 1], w = q.conv, q2 = ps[n - 2];
    if (!/^(動詞|形容詞|助動詞)$/.test(q.t.pos)) return false;
    return !/^(基本形|文語基本形|体言接続|連用タ接続)/.test(q.t.conjugated_form || "") || /く$/.test(w) || (!!q2 && ((w === "ん" && /く$/.test(q2.conv)) || (w === "な" && /^(動詞|助動詞)$/.test(q2.t.pos))));
  }

  // 助詞でない に: あ|に・お|に・|に|げる・|に|やあ・|に|はか|に・|に|は|とり
  function badNi(ps, n) {
    const q = ps[n - 1], r = ps[n + 1], r2 = ps[n + 2];
    if (q && /^[あおくわな]$/.test(q.conv) && !/^助/.test(q.t.pos)) return true;
    if (!r) return false;
    if (r.conv === "ん" || (q && q.t.surface_form === "まい" && r.t.surface_form === "ち") || (q && q.conv === "いけ" && /^[えへ]$/.test(r.conv))) return true;      // 三|に|ん・まい|に|ち・いけ|に|へ
    if (/^[ゃゅょぃー〜～]/.test(r.t.surface_form) || /^げ/.test(r.conv) || (ps[n].keep && /^ほ[ひはふへ]?$/.test(r.conv))) return true;
    return !!r2 && ((r.conv === "はか" && /^[にな雨]/.test(r2.conv)) || (r.conv === "は" && /^とり(?!わけ|あえ|あへ|つ)/.test(r2.conv) && !/[庭家国國]$/.test(q ? q.conv : "")));
  }

  // 解析器が語を二つに切った所(甚|しく・う|しろ・迸|しる)の し は、文節の頭ではない
  function realHead(ps, n) {
    const s = ps[n].conv, q = n ? ps[n - 1] : null;
    if (/^し(て[やもい]|とる|ける$)/.test(s)) return false;                                                   // する の続き
    if (!q || !JP.test(q.t.surface_form)) return true;
    if (/々$/.test(q.conv)) return false;
    if (ps[n].t.pos === "副詞") return true;                                                          // 今しばらく
    if (q.conv === "と" && q.t.pos === "フィラー" && n > 1 && ps[n - 2].t.surface_form === "、") return true;      // 、としみじみ思ふ
    if (q.conv === "ば" && !q.hen) return false;                                                     // す|ば|しつ|こい
    if (/^(助詞|助動詞)$/.test(q.t.pos)) return true;
    if (/^し(い|く|う|き|さ|げ|けれ|かつ|から|かる|かれ|くも|かも)/.test(s) && !/^し(かも|かし|きりに)/.test(s)) return false;
    return !(/^[ぁ-ゖ]$/.test(q.conv) || /^[\p{Script=Han}々]$/u.test(q.conv) || /[ろさ]$/.test(q.conv));
  }
  // する・た の切れ端か、前の語の続きに見える し(下・舌 と書く した も、見分けられないので変えない)
  const NOT_SI = /^(?:し|した[いつ]?)$|^し(?:く(?!じ|しく)|き(?![りたみも])|い(?!ん|た|て|る)|げ(?![しる])|けれ|かつ(?!め)|さ(?![つむ])|む(?!け)|だ[さしすせそ]|[よや]う|つづけ|はじめ|かけ|なほ|続|始|直|出)/;
  const NOT_NI = /^(なあに|しばしば|お?にんに|たに|くに|なに|あに|にゃ|にや)$/;

  // 印を付ける。p.hen = conv の 1 単位ごとの、書く字(0 = そのまま)。返り値: 一つでも付けたか
  SK.hentaiApply = function (pieces, style) {
    const S = STYLES[SK.hentaiStyle(style)];
    if (!S) return false;
    const st = places(pieces), some = new RegExp("[" + Object.keys(S).join("") + "]");
    let any = false;
    for (let n = 0; n < pieces.length; n++) {
      const p = pieces[n], c = p.conv, t = p.t, a = t.pos, at = st[n], q = pieces[n - 1], r = pieces[n + 1], was = q ? q.conv : "";
      p.hen = null;
      if (at === "S" || !c || !some.test(c)) continue;
      if (/^か[月所国國年条條村寺処處郡]/.test(c + (c === "か" && r ? r.conv : "")) && /[\p{N}一二三四五六七八九十百千半数數何幾]$/u.test(was)) continue;      // 三か月。昔の本では ケ・箇
      const m = new Array(c.length).fill(0), last = c.length - 1, cont = p.span && !p.head && c.length === (p.tail || 0);      // cont: spanReplace の範囲の続き
      const attached = !p.span && at !== "H" && (a === "助詞" || a === "助動詞"), tail = !p.span && !NOT_NI.test(c) && (attached || a === "接続詞" || a === "副詞" || (a === "感動詞" && /は$/.test(c)));
      const suru = a === "動詞" && /^(する|為る)$/.test(t.basic_form);
      for (let i = 0; i <= last; i++) {
        if (!own(S, c[i])) continue;
        const [sign, where] = S[c[i]], twin = i > 1 && i === c.length / 2 && c.slice(0, i) === c.slice(i);                     // かさ|かさ の後の か
        const body = i === 0 && c[0] === "か" && a === "助詞" && ((was === "は" && q.t.pos === "助詞") || (c === "から" && r && r.conv === "だに"));      // は|から|だ|が(体が)・は|か|ば|だ
        const head = (i === 0 && at === "H" && !cont) || twin || body, edge = (attached && (i === 0 || i === last)) || (tail && i === last && i > 0);
        let yes = false;
        if (where === "particle") {
          if (c[i] === "は") yes = edge && (t.surface_form.length !== c.length || t.surface_form[i] === "は") && !(c === "は" && inWord(pieces, n));      // かながは の は は わ
          else if (c[i] === "ば") yes = (attached && c === "ば" && n > 0 && (canBa(pieces, n) || /[をて]$/.test(was))) || (tail && i === last && i > 0 && !/^(しば|ずば|けば|がば)/.test(c));      // ばかり は変えない
          else yes = edge && !(c === "に" && badNi(pieces, n)) && !/^に[ゃやー]/.test(t.surface_form);
        } else if (where === "head" && c === "し" && suru && r && ((r.conv === "まつ" && /[てで]$/.test(was)) || (r.conv === "ごと" && (!q || !JP.test(q.t.surface_form) || q.t.pos === "助詞")))) yes = true;      // 忘れて|し|まつ|た・し|ごと(仕事)
        else if (where === "head") yes = i === 0 && head && !attached && !(suru && c[i] === "し") && !(c[i] === "し" && (NOT_SI.test(c) || !realHead(pieces, n) || (was === "か" && /^しら/.test(c)) || /^(なに|それ)が$/.test((n > 1 ? pieces[n - 2].conv : "") + was)));
        else yes = !head && !(c[i] === "か" && i === 0 && at === "J") && !(attached && i === 1 && /^に[かか]/.test(c)) && !(p.keep && c === "か" && r && /^(?:は[つっるりらい]|らか|ぞ[へふ])/.test(r.conv));
        if (yes) { m[i] = sign; any = true; }
      }
      if (m.some(Boolean)) p.hen = m;
    }
    return any;
  };

  // 出来上がった 1 ノードの字に書く。src = 踊り字にする前の字、out = 後の字、marks = src の 1 単位ごとの書く字、map = src の位置 → out の位置(踊り字を使わなければ null)。
  // 踊り字になった字(たゞ・こゝろ の 2 字目)には書かない。back(省略可)に、src の位置 → 書いた後の位置 を入れる(変換の訳の色のため)
  SK.hentaiWrite = function (src, out, marks, map, back) {
    let r = "", from = 0;
    const at = back ? [] : null;                            // out の位置 → 書いた後の位置
    const copy = (to) => { if (at) for (let i = from; i < to; i++) at.push(r.length + i - from); r += out.slice(from, to); from = to; };
    for (let i = 0; i < src.length; i++) {
      if (!marks[i]) continue;
      const a = map ? map[i] : i;
      if (out[a] !== src[i] || (map && map[i + 1] - a !== 1)) continue;
      copy(a);
      if (at) at.push(r.length);
      r += marks[i]; from = a + 1;
    }
    copy(out.length);
    if (back) { at.push(r.length); back.length = 0; for (let i = 0; i <= src.length; i++) back.push(at[map ? map[i] : i]); }
    return r;
  };
  // 書いた字を、もとの仮名に戻す(名前と比べる時・編集欄に返す時など)
  const PLAIN = new Map();
  for (const S of Object.values(STYLES)) for (const [k, [sign]] of Object.entries(S)) PLAIN.set(sign, k);
  const SIGN = new RegExp([...PLAIN.keys()].sort((x, y) => y.length - x.length).join("|"), "gu");
  SK.hentaiPlain = (s) => s.replace(SIGN, (x) => PLAIN.get(x));
})();
