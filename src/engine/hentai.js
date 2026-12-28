// hentai.js — 変体仮名: 昔の本や写本の使い分けで、語の中の位置・助詞かどうか・は の読みから字体を選ぶ(設定。書き方とは別に選ぶ)
//
//   書き方ごとの字と所は、下の表 STYLES にある。設定は書き方の名前を持つので、足す時は表を足す。どの字を選んだか、その数と出どころは docs/engine.md「変体仮名」。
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
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // 仮名 → 字(どこでも)か、{ 所: 字 }。無い所と "" は、ふつうの仮名。
  //   head = 文節の頭 / joint = 複合語の後の語の頭(立ち|かける) / inner = 頭でない所 / end = 語の終わり / particle = 助詞・助動詞(は・ば・に は、助詞と、副詞などの終わり)
  //   wa・ha = 助詞でない は・ば を、わ・お と読むか(変はる・行はう)、は・ほ と読むか(はな・はう)。どちらか分からなければ、ふつうの仮名
  //   joint・end・particle が無ければ inner を見る。濁点・半濁点の仮名は、自分の行が無ければ、清音の行の字に点を付ける。{} はふつうの仮名のまま
  const STYLES = SK.HENTAI = {
    // 土左日記風: 貫之の土左日記(935 年ごろ)。どこでも同じ字
    tosa: { "か": "𛀚", "き": "𛀦", "さ": "𛁁", "す": "𛁍", "た": "𛁠", "に": "𛂌", "を": "𛄗" },
    // 平安風: 11 世紀の消息と高野切
    heian: { "か": { inner: "𛀚" }, "き": "𛀦", "す": "𛁏", "た": "𛁠", "に": "𛂌" },
    // 定家風: 藤原定家の自筆の近代秀歌(13 世紀の初め)
    teika: {
      "お": "𛀕", "か": { inner: "𛀚" }, "け": "𛀳", "さ": { head: "𛀾" }, "し": { head: "𛁈" }, "す": { head: "𛁏" }, "そ": "𛁚", "た": { head: "𛁞", inner: "𛁠" }, "つ": { head: "𛁭" },
      "な": "𛂁", "に": "𛂌", "は": "𛂦", "ふ": { head: "𛂲" }, "ま": { head: "𛃅", inner: "𛃂" }, "も": { head: "𛃙" }, "り": "𛃲"
    },
    // キリシタン版風: 国字本の どちりいなきりしたん(1591)と ばうちずもの授けやう(1593)
    kirishitan: {
      "か": { inner: "𛀚" }, "が": {}, "し": { head: "𛁈" }, "た": { inner: "𛁠" }, "だ": "𛁠", "つ": {}, "づ": "𛁭", "に": "𛂌", "は": { particle: "𛂞", wa: "𛂞", ha: "𛂦" }, "ば": "𛂦", "り": "𛃶", "れ": "𛄀"
    },
    // 江戸風: 後期の小説の版本(1790〜1838)。も の字(𛃚)は、細い も の代わり
    edo: {
      "か": { inner: "𛀚" }, "が": "𛀚", "し": { head: "𛁈" }, "じ": {}, "す": "𛁏", "た": "𛁠", "な": "𛂂", "に": "𛂌", "は": { particle: "𛂞", wa: "𛂞", ha: "𛂦" }, "ほ": "𛃀",
      "み": "𛃉", "も": { head: "𛃚", inner: "𛃚", end: "", particle: "" }, "や": { head: "𛃝", joint: "", inner: "", word: "𛃝" }, "ゆ": "𛃥", "わ": "𛄌"
    },
    // 明治風: 明治 20 年前後の活字の本
    meiji: { "か": { inner: "𛀚", joint: "" }, "が": { inner: "𛀚" }, "し": { head: "𛁈" }, "じ": {}, "に": { particle: "𛂌" }, "は": { particle: "𛂞" }, "ぱ": {} },
    // 漱石風: 夏目漱石の自筆の「心」(1914)
    soseki: { "か": "𛀙", "た": "𛁠", "な": "𛂁" }
  };
  // 設定の値 → 書き方の名前(無ければ "")。0.13.0 までの「助詞を変体仮名で書く」(true)は明治風
  SK.hentaiStyle = (v) => (v === true ? "meiji" : typeof v === "string" && own(STYLES, v) ? v : "");

  // 表を、仮名(濁点・半濁点の仮名も)→ { 所: 書く字 } にする
  const MARKS = new Map(), VOICED = "がかぎきぐくげけごこざさじしずすぜせぞそだたぢちづつでてどとばはびひぶふべへぼほ", HALF = "ぱはぴひぷふぺへぽほ";      // 濁点の仮名 → [清音, 点]
  for (const [l, m] of [[VOICED, "\u3099"], [HALF, "\u309A"]]) for (const x of l.match(/../g)) MARKS.set(x[0], [x[1], m]);
  const READY = new Map();
  function rules(name) {
    if (!name || READY.has(name)) return READY.get(name) || null;
    const S = STYLES[name], kana = {};
    const add = (k, row, mark) => {
      const T = typeof row === "string" ? { "*": row } : row, r = {};
      for (const [w, c] of Object.entries(T)) r[w] = c && c + mark;
      if (Object.values(r).some(Boolean)) kana[k] = r;
    };
    for (const k of Object.keys(S)) if (!MARKS.has(k)) add(k, S[k], "");
    for (const [k, [base, mark]] of MARKS) if (own(S, k) || own(S, base)) add(k, own(S, k) ? S[k] : S[base], mark);
    const R = { kana, some: new RegExp("[" + Object.keys(kana).join("") + "]"), wide: name !== "meiji" };      // wide: 明治風に無い所(どの仮名の頭も・は の読み)を見るか
    READY.set(name, R);
    return R;
  }
  const signAt = (T, w) => (own(T, w) ? T[w] : /^(joint|end|particle)$/.test(w) && own(T, "inner") ? T.inner : T["*"]) || 0;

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

  const WORDS_WA = /[現表顕顯労勞捕囚]は[らりるれつさしすせ]|計は[らりるれつ]|(?:いた|とら|つくろ)は[らりるれつ]|あらは[らりるれさしすせに]|[想思]は(?:せ|つし)|からかは|(?<!あ)あはれ(?!た)|ねがは[くしせ]|かはるがはる|かはり|きは[まめ]|ぎは(?=[のにをでも、。])|(?<=[もてでくや])こは[いくがさ]/gu;
  // 旧仮名の は を、わ と読むか(思はず・変はる・すなはち)。はひる・ふくらはぎ・あさはか・やはり などは ha と読む
  function readsWa(ps, n, i) {
    const b = (near(ps, n, -1) + ps[n].conv.slice(0, i)).slice(-4), a = (ps[n].conv.slice(i + 1) + near(ps, n, 1)).slice(0, 4), w = /[\p{Script=Han}々]$/u.test(b) ? b.slice(-1) : "", s = b + "は" + a;
    if ((/^[ひぎ]/.test(a) && !/い$/.test(b)) || (/あさ$/.test(b) && /^か/.test(a)) || (/や$/.test(b) && /^り/.test(a))) return false;
    const ara = /(?:まぎら|あら)$/.test(b);
    return (((w && STEM.test(w)) || KSTEM.test(b)) && (TAIL.test(a) || a[0] === "う")) || ((ara || (w && RU_STEM.test(w))) && RU.test(a)) || ((ara || (w && SU_STEM.test(w))) && SU.test(a)) || hit(WORDS, s, b.length) || hit(WORDS_OLD, s, b.length) || hit(WORDS_WA, s, b.length);
  }
  // 助詞でない は・ば の読み。"wa"(かはる・行はう)・"ha"(はな・はう・ばかり)・""(分からない)。今の綴りから変えた字なら、元の字で決まる
  function reading(ps, n, i, st) {
    const p = ps[n], c = p.conv, k = c[i], s = p.t.surface_form, was = s.length === c.length ? s[i] : s.includes(k) ? k : /[わお]/.test(s) ? "わ" : /[ほぼ]/.test(s) ? "ほ" : "";
    if (was !== k) return /[わお]/.test(was) ? "wa" : /[ほぼ]/.test(was) ? "ha" : "";
    if (k !== "は") return "ha";
    if ((i && i === c.length - 1 && p.t.pos === "動詞") || readsWa(ps, n, i)) return "wa";                             // いは|れる・思は|く(文語の未然形)
    const q = ps[n - 1], b = i ? c[i - 1] : q ? q.conv.slice(-1) : "", joined = !!q && JP.test(q.t.surface_form), next = ps[n + 1] ? ps[n + 1].conv[0] : "";
    if (i === 0 && joined && (q.conv === "お" || /^はひ(?:つ[たて]|[りる])/.test(c + near(ps, n, 1)) || (/^はぎ/.test(c + near(ps, n, 1)) && /ふくら$/.test(near(ps, n, -1))))) return "ha";      // お|はし・部屋へ|は|ひつた・ふく|ら|は|ぎ
    // 助詞の は か、は で始まる語か、分からない所は変えない(ふつうの仮名のまま)。ははは・お|は|なし・「は、はい」は ha
    if (c === "は" && (joined ? !/[はっつお]/.test(b) && next !== "は" : p.t.pos === "助詞" && (!q || /[\s\u3000。！？!?♪]$/.test(q.t.surface_form)) && !/^(?:[はぁっー？?！!…]|よ$)/.test(ps[n + 1] ? ps[n + 1].conv : "") && !(next === "、" && ps[n + 2] && ps[n + 2].conv[0] === "は"))) return "";
    if (i === 0 && joined && /^は[^あいうずつはるん]$/.test(c) && !(q.t.pos === "助詞" && !/[はにとてで]$/.test(b))) return "";                          // それ|はね・この谷|はな・いま|はき|げん
    if (p.keep && i === 0 && st === "H" && joined && p.t.pos !== "副詞" && /^[ぁ-ゖ]+$/.test(c) && ((q.t.pos === "名詞" && q.t.pos_detail_1 !== "副詞可能") || (q.t.pos === "助詞" && /[にと]$/.test(b)))) return "";      // 旧仮名の おれたち|はかま|はない・私に|はき|つと
    return p.keep && !(i === 0 && st === "H") && !/[おごはやつっ]/.test(b) ? "" : "ha";                       // 旧仮名の文の語の中の は は、わ のことが多い
  }

  // 解析器が語を切った所。後の半分は、文節の頭に見えるが、頭ではない(仮名ばかりの文に多い)
  const SPLIT = /がくかう|せかい|じかん|しゆんかん|[づず]かん|べんたう|わうさま|ひめさま|きもち|にもつ(?=[をがはのでに、。！]|$)|たからもの|まもの|わかもの|けもの|しつかりもの|せんたくもの|はたらきもの|おくりもの|ねもと|くひしんばう|くいしんばう|ばしよ|あたま|なまへ|じぶん|おかはり|おかね|おかみさん|おかし[らい]|どうぶつ|すきま|きりかぶ|なかま|むかふ|ゆふがた|ゆふやけ|くびかざり|ゆうしや|でんしや|ちゆうしや|れつしや|みそしる|てんかう|なんだかんだ|どうのかうの|しんかんせん|せいかい|ふすま|さかさま|てすり|まつすぐ|やうやく|わつしよい|うんしよ|よいしよ|なじみ|えがしら|み[ずづ]しぶき/g;
  // places の答え(st)のうち、文節の頭でない H を直す。明治風では使わない
  function mendHeads(ps, st) {
    const at = [], no = new Set();
    let all = "";
    for (const p of ps) { at.push(all.length); all += p.conv; }
    for (const m of all.matchAll(SPLIT)) { const n = at.indexOf(m.index); if (n >= 0) for (let i = 1; i < m[0].length; i++) no.add(m.index + i); }
    // 高速|かつ|より低い の かつ(且つ)は、名詞と読まれても頭
    const katsu = (n) => ps[n].conv === "かつ" && /(?![豚牛串鶏雞])\p{Script=Han}$/u.test(ps[n - 1].conv) && !!ps[n + 1] && (ps[n + 1].conv === "より" || /^(名詞|形容詞|副詞|連体詞)$/.test(ps[n + 1].t.pos));
    return st.map((w, n) => (w === "J" && katsu(n) ? "H" : w !== "H" ? w : no.has(at[n]) ? "M" : headKind(ps, n, st)));
  }
  // 文節の頭に見える語 n は、本当に頭(H)か、複合語の後の語(J)か、前の語の続き(M)か
  function headKind(ps, n, st) {
    const p = ps[n], q = ps[n - 1], r = ps[n + 1], s = p.t.surface_form, c = p.conv, a = p.t.pos;
    if (/^(?:[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョ]|まー)/.test(s)) return "M";                             // って・ったる・をりまーす
    if (!q) return "H";
    const w = q.conv, b = q.t.pos, next = r ? r.conv : "", stop = !r || !JP.test(r.t.surface_form), clause = n > 1 && ps[n - 2].t.pos === "動詞", kanji = b === "名詞" && /^\p{Script=Han}$/u.test(w) && !/^(副詞可能|代名詞|非自立|数|接尾)$/.test(q.t.pos_detail_1);
    if (!JP.test(q.t.surface_form)) return /^(さん|さま|ちゃん|くん)$/.test(s) && /[」』）)]$/.test(q.t.surface_form) ? "M" : "H";
    const not = (
      /^(さん|さま|ちゃん|くん)$/.test(s) || (c.length > 1 && (c === w || w === "おほ"))                     // だん|だん・おほ|もの
      || (p.t.pos_detail_1 === "特殊" && s === "そう")                                                    // 伝聞の さうだ
      || (a === "動詞" && /^(する|為る)$/.test(p.t.basic_form) && b === "名詞" && q.t.pos_detail_1 !== "非自立")      // 勉強|する
      || (b === "助詞" && /[てで]$/.test(w) && (/^た(?:つ[てけ]|ん(?!ぼ|す)|ら|より|だ$|し$)/.test(c) || s === "たっ"))      // 忘れて|たつて・思つて|た|より
      || (c === "もん" && /^(助動詞|形容詞|動詞)$/.test(b) && (stop || /^(?:ね|なあ?$)/.test(next)) && !(w === "だ" && clause))      // だ|もん
      || (c === "もの" && /^(だ|です)$/.test(w) && !clause) || (c === "もの" && /[すた]$/.test(w) && next === "ね")      // です|もの(富んだ|もの は頭)
      || (/^[ぁ-ゖ]$/.test(w) && st[n - 1] === "H" && !/^(接続詞|感動詞)$/.test(b) && !(b === "助詞" && /^[とのがをもは]$/.test(w)))      // じ|ぶん・ず|しん
      || (a !== "副詞" && (/^かつ[たてけ]/.test(c) || (c === "かつ" && /^た/.test(next) && /^助/.test(r.t.pos) && q.t.pos_detail_1 !== "副詞可能")) && !/[をがにはも]$/.test(w))      // 言はん|かつた・恐|かつ|た
      || (/^やっ/.test(s) && a !== "副詞" && (/^(?:な|も|や|へ)?ん$/.test(w) || (b === "名詞" && /^た/.test(next) && !/[をがにはもで]$/.test(w) && q.t.pos_detail_1 !== "副詞可能")))      // 好き|やつ|た・なん|やつて(歌手として|やつて は頭)
      || (/^や(?:き$|ろ|ね)/.test(c) && /(?:ん|好き|[子大こ])$/.test(w)) || /^(?:しまへん|まへん)/.test(c + next)      // あら|しまへ|ん(死んで|しまへ|ば は頭)
      || (/^だ(?:い|よ|つ[てた]|さう)/.test(c + next) && b !== "助詞") || (/^(?:すか?|さい)$/.test(c) && /[んー]$/.test(w)) || (c === "まへ" && w === "た") || (c === "かつ" && /[豚牛串鶏雞]$/.test(w))
      || (/^さあ?$/.test(c) && a !== "動詞" && b === "助詞") || (/^さ/.test(c) && /^(?:くだ|下)$/.test(w))                   // それが|さ、・くだ|さり
      || (/^ふ/.test(c) && ((/^ふ[もこ]?$/.test(c) && !/^(助詞|連体詞|接続詞)$/.test(b) && q.t.conjugated_form !== "基本形") || STEM.test(w) || /(?:うい|おも)$/.test(w)))                 // 旧仮名の 云|ふ・伝|ふ・云|ふも|の・さ|うい|ふ
      || (/^つ(?:[てた]?|た[のなわ])$/.test(c) && !/[をに]$/.test(w)) || (c === "つけ" && /^[ただ]$/.test(w) && (stop || /^[よなのけ]/.test(next))) || (/^つ(?:と$|かり)/.test(c) && (b !== "助詞" || /[よやきぎ]$/.test(w)))      // に|な|つて・だ|つたの・ちよ|つと・もうす|つかり
      || /^まする/.test(c) || (/^ざ[しまめる]/.test(c) && !/^(助詞|連体詞)$/.test(b)) || (/^づ/.test(c) && (b !== "助詞" || (w === "は" && !/^づ[つる]/.test(c)))) || (/^さうな/.test(c) && b !== "助詞")                         // 釘|づけ・六|づかしい・ござり|まする・日|ざし・有り|さうな
      || (/^や/.test(c) && (/^[ぢじ]$/.test(w) || (w === "し" && n > 1 && /つ$/.test(ps[n - 2].conv)))) || (c === "もり" && /^[ふるた]?つ$/.test(w)) || (c === "ま" && w === "さ") || (/^[たて]/.test(c) && /つ$/.test(w) && /^(助動詞|形容詞)$/.test(b) && !/^た(?:め|び|んび)/.test(c))      // ぢ|やあ・おつ|し|やる・言|ふつ|もり・お待遠さ|ま・云|つ|たつて
      || (c === "ま" && (/^ー/.test(next) || (/^[はひふへ]/.test(next) && (b === "助動詞" || (b === "動詞" && /^連用/.test(q.t.conjugated_form)))))) || (c === "まひ" && b === "助動詞") || (c === "まつ" && w === "でし")      // 思ひ|ま|ーす・見|ま|はす・見た|ま|ふ・死ん|でし|まつ|た
      || (kanji && (/^ま(?:つ|[しせるすり])$/.test(c) || /^や(?:[いかきく]|まし)/.test(c) || (c === "ため" && /^[てた]/.test(next))))      // 昔の送り仮名: 改|まつた・輝|やく・改|ため|て
    );
    return not ? "M" : c === "もの" && (b === "名詞" || /^連用/.test(q.t.conjugated_form || "")) ? "J" : "H";      // 贈り|もの
  }

  // 行の頭や、！で終はる名の後の 1 字の「助詞」(Yahoo!は無料・必見！も多い)は、漢字・片仮名などが続けば助詞
  const STOP = /[。！？!?♪]$/;
  // 空きの前後の は が、助詞か。後ろも空いているか読点(Pro は 最高)か、空きの前が平仮名でない(iPhone は最高)なら助詞。分かち書きの しろい はこが は分からない
  function aloneHa(ps, n) {
    const q = ps[n - 1], q2 = ps[n - 2], r = ps[n + 1], gap = !!r && /^[\s\u3000、，]/.test(r.t.surface_form);
    if (!q || STOP.test(q.t.surface_form)) return ps[n].t.pos === "助詞" && !!r && /^(?![ぁ-ゟァアー])[\p{L}\p{N}]/u.test(r.conv);
    if (JP.test(q.t.surface_form)) return gap && !/(?:は|あ|はつ)$/.test(q.conv) && q.t.pos !== "感動詞";
    return /^[\s\u3000]+$/.test(q.t.surface_form) && !!q2 && JP.test(q2.t.surface_form) && (gap || (ps[n].t.pos === "助詞" && /[^ぁ-ゖ]$/.test(q2.conv)));
  }

  // 句の頭の 1 字の「助詞」の も・や が、助詞か。空きの前が平仮名でない(eCos や MQX)か、上の は と同じ所。も一つ・や まねこ は語の頭
  function aloneMo(ps, n) {
    const q = ps[n - 1], q2 = ps[n - 2], r = ps[n + 1], next = r ? r.conv : "";
    if (ps[n].conv === "や" && next === "、" && q && /[？?]$/.test(q.t.surface_form)) return true;                // できるの？や、できないの？といつた
    return q && !STOP.test(q.t.surface_form) ? /^[\s\u3000]+$/.test(q.t.surface_form) && !!q2 && /[^ぁ-ゖ。、！？!?…]$/.test(q2.conv) && !/^[、！…]/.test(next) : /^(?![ぁ-ゟァアー一二三少])[\p{L}\p{N}]/u.test(next);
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
    const R = rules(SK.hentaiStyle(style));
    if (!R) return false;
    const S = R.kana, st = R.wide ? mendHeads(pieces, places(pieces)) : places(pieces);
    let any = false;
    for (let n = 0; n < pieces.length; n++) {
      const p = pieces[n], c = p.conv, t = p.t, a = t.pos, at = st[n], q = pieces[n - 1], r = pieces[n + 1], was = q ? q.conv : "";
      p.hen = null;
      if (at === "S" || !c || !R.some.test(c)) continue;
      const m = new Array(c.length).fill(0), last = c.length - 1, cont = p.span && !p.head && c.length === (p.tail || 0);      // cont: spanReplace の範囲の続き
      const attached = !p.span && at !== "H" && (a === "助詞" || a === "助動詞"), tail = !p.span && !NOT_NI.test(c) && (attached || a === "接続詞" || a === "副詞" || (a === "感動詞" && /は$/.test(c)));
      const suru = a === "動詞" && (/^(する|為る)$/.test(t.basic_form) || (R.wide && /^しと[つるらりれん]/.test(c))), whole = /^や[うら]$/.test(c) && t.surface_form[0] !== "ゃ" && (a !== "動詞" || at === "H");
      const counted = /^か[月所国國年条條村寺処處郡]/.test(c + (c === "か" && r ? r.conv : "")) && /[\p{N}一二三四五六七八九十百千半数數何幾]$/u.test(was);      // 三か月。昔の本では ケ・箇
      const body = c[0] === "か" && a === "助詞" && ((was === "は" && q.t.pos === "助詞") || (c === "から" && r && r.conv === "だに"));      // は|から|だ|が(体が)・は|か|ば|だ
      const place = (i) => {
        const k = c[i], twin = i > 1 && i === c.length / 2 && c.slice(0, i) === c.slice(i);                                 // かさ|かさ の後の か
        const head = (i === 0 && at === "H" && !cont) || (twin && !R.wide) || (body && i === 0), edge = (attached && (i === 0 || i === last)) || (tail && i === last && i > 0);
        if (k === "は") {
          if (R.wide && c === "は" && was === "お" && q.t.pos !== "助詞") return "ha";                                      // お|は|なし
          if (edge && (t.surface_form.length !== c.length || t.surface_form[i] === "は") && !(c === "は" && inWord(pieces, n))) return "particle";      // かながは の は は わ
          return !R.wide ? "" : (i === 3 && c === "ならでは") || (c === "は" && aloneHa(pieces, n)) ? "particle" : reading(pieces, n, i, at);
        }
        if (k === "ば") {
          if ((attached && c === "ば" && n > 0 && (canBa(pieces, n) || /[をて]$/.test(was))) || (tail && i === last && i > 0 && !/^(しば|ずば|けば|がば)/.test(c))) return "particle";      // ばかり は変えない
          if (R.wide && i === last && i > 0 && /^[ゃゅょ].*[けげせてねべめれ]ば$/.test(t.surface_form)) return "particle";      // ご|に|ょれば
          return R.wide && c === "ば" && /へ$/.test(was) ? "particle" : attached && c === "ば" ? "" : reading(pieces, n, i, at);      // 云|へ|ば
        }
        if (k === "ぱ") return "ha";
        if (k === "に") return edge && !(c === "に" && badNi(pieces, n)) && !/^に[ゃやー]/.test(t.surface_form) ? "particle" : "";
        if (k === "し") {
          if (c === "し" && suru && r && ((r.conv === "まつ" && /[てで]$/.test(was)) || (r.conv === "ごと" && (!q || !JP.test(q.t.surface_form) || q.t.pos === "助詞")))) return "head";      // 忘れて|し|まつ|た・し|ごと(仕事)
          return i === 0 && head && !attached && !suru && !((NOT_SI.test(c) && !(R.wide && /^し(?:ょう|くみ)/.test(t.surface_form))) || !realHead(pieces, n) || (was === "か" && /^しら/.test(c)) || /^(なに|それ)が$/.test((n > 1 ? pieces[n - 2].conv : "") + was)) ? "head" : "";
        }
        if (k === "か" || k === "が") {
          if (counted && i === 0) return null;
          if (head) return "head";
          if (k === "か" && i === 0 && at === "J") return "joint";
          return (attached && i === 1 && /^に[かか]/.test(c)) || (p.keep && c === "か" && r && /^(?:は[つっるりらい]|らか|ぞ[へふ])/.test(r.conv)) ? "" : "inner";
        }
        if (whole && i === 0) return "word";
        if (R.wide && a === "助詞" && at === "H" && /^[もや]$/.test(c) && aloneMo(pieces, n)) return "particle";
        if ((attached && i === last) || (i === 0 && at === "M")) return "particle";
        return head ? "head" : (i === 0 && at === "J") || twin ? "joint" : i === last && !p.span ? "end" : "inner";
      };
      for (let i = 0; i <= last; i++) {
        if (!own(S, c[i])) continue;
        const w = place(i);
        if (w !== null && (m[i] = signAt(S[c[i]], w))) any = true;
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
  for (const name of Object.keys(STYLES)) for (const [k, T] of Object.entries(rules(name).kana)) for (const c of Object.values(T)) if (c) PLAIN.set(c, k);
  const SIGN = new RegExp([...PLAIN.keys()].sort((x, y) => y.length - x.length).join("|"), "gu");
  SK.hentaiPlain = (s) => s.replace(SIGN, (x) => PLAIN.get(x));

  // ---- もとの漢字(字母): 平仮名を、そのもとになった漢字で書く。ウェブ版と luna/ が、出来上がった文に使う(拡張機能の設定には無い) ----
  //   1 字は 1 字のままで、どれも Shift-JIS にある。濁点は取れる(か も が も 加)。片仮名・漢字・記号はそのまま。
  //   字の形は、平仮名のもとになった形(祢・与・礼)。ただし旧字体の文では 曾・爲・惠。一覧の出どころは docs/engine.md「もとの漢字」
  const JIBO = new Map(("あ安い以う宇え衣お於か加き幾く久け計こ己さ左し之す寸せ世そ曽た太ち知つ川て天と止な奈に仁ぬ奴ね祢の乃は波ひ比ふ不へ部ほ保ま末み美む武め女も毛や也ゆ由よ与ら良り利る留れ礼ろ呂わ和ゐ為ゑ恵を遠ん无"
    + "ぁ安ぃ以ぅ宇ぇ衣ぉ於っ川ゃ也ゅ由ょ与ゎ和ゕ加ゖ計ゔ宇ゝ々ゞ々").match(/../g).map((x) => [x[0], x[1]]));
  for (const [k, [base]] of MARKS) JIBO.set(k, JIBO.get(base));
  const JIBO_OLD = { "曽": "曾", "為": "爲", "恵": "惠" };
  SK.jibo = (s, old) => s.replace(/[ぁ-ゖゝゞ]/g, (k) => { const c = JIBO.get(k); return (old && JIBO_OLD[c]) || c; });
})();
