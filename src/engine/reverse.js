// reverse.js — 歴史的仮名遣い → 現代仮名遣い(ウェブ版の「歴史的 → 現代」と convert-file.cjs --modern)
//
//   旧仮名の文をそのまま解析すると、辞書(IPADIC)には今の綴りしか無いので、語の切れ目から崩れる。そこで、解析器の辞書引きの中で
//   旧仮名の字を今の字に読み替える(考へる の へ は、え としても引く)。語の並びは、ふつうの解析と同じように、語と語のつながりやすさで決まる。
//   読み替えて引けた語は、変換エンジンの規則(SK.analyze)で旧仮名に直し、元の字と合う物を選びやすくする。辞書・モデルのファイルは、足していない(手で選んだ語は HAND、漢字の書きかえは REWRITE)。
//     1. 変体仮名・合略仮名・踊り字をふつうの仮名に、旧字体を新字体に直す(prepare)
//     2. 上の読み替えで、一番もっともらしい語の並びを探す(Reader)
//     3. 辞書に無い語の送り仮名などを、変換の表を逆に引いて直す(post・okurigana)
//   片仮名の語は、2 の前に決める(katakana)。ルビと括弧の読みは、親文字の読みと突き合わせて直す(ruby)。漢字の設定があれば、終わりに語の表記も今の形にする(rewrite)
//   くわしくは docs/engine.md「現代仮名遣いに直す」
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  const isKanji = (c) => (c >= "一" && c <= "鿿") || c === "々" || (c >= "㐀" && c <= "䶿");
  const big = (s) => SK.fullSizeKana(s);

  // ---- 旧仮名の 1〜2 字が、今の仮名で取り得る字 ----------------------------------------------------
  const rows = ["あいうえお", "かきくけこ", "がぎぐげご", "さしすせそ", "ざじずぜぞ", "たちつてと", "だぢづでど", "なにぬねの", "はひふへほ", "ばびぶべぼ", "ぱぴぷぺぽ", "まみむめも", "らりるれろ"];
  const ROW = {}, COL = {};
  rows.forEach((r) => [...r].forEach((c, k) => { ROW[c] = r; COL[c] = k; }));
  Object.assign(COL, { "や": 0, "ゆ": 2, "よ": 4, "わ": 0, "ゐ": 1, "ゑ": 3, "を": 4 });
  const A2O = { "や": "よ", "わ": "お" }, I2YU = {}, E2YO = {};                            // かう → こう・きう → きゅう・けう → きょう
  for (const r of rows) { A2O[r[0]] = r[4]; I2YU[r[1]] = r[1] + "ゅ"; E2YO[r[3]] = r[1] + "ょ"; }
  Object.assign(I2YU, { "い": "ゆ", "ゐ": "ゆ", "ぢ": "じゅ" });
  Object.assign(E2YO, { "え": "よ", "ゑ": "よ", "で": "じょ" });
  const HA = { "は": "わ", "ひ": "い", "ふ": "う", "へ": "え", "ほ": "お" }, YA = { "や": "ゃ", "ゆ": "ゅ", "よ": "ょ" }, IROW = "きぎしじちぢにひびぴみり";
  const KI = "キギシジチヂニヒビピミリ", KYA = { "ヤ": "ャ", "ユ": "ュ", "ヨ": "ョ" }, KVOW = { "ア": "ァ", "イ": "ィ", "ウ": "ゥ", "エ": "ェ", "オ": "ォ" };
  const HIRA = /[ぁ-ゖ]/, UF = (c) => c === "う" || c === "ふ";

  // 読み替えの重さ(IPADIC の費用と同じ単位。大きいほど選ばれにくい)
  const COST = { id: 0, idha: 300, idtsu: 1000, idvu: 5000, wo: 2500, ha: 0, havu: 0, fuo: 1500, dz: 300, kwa: 500, au: 300, iu: 500, eu: 500, yau: 300, haou: 300, tsu: 300, ya: 300, kata: 300, ha0: 6000,
    lexId: 500, lexMis: 3000, lexOk: 0,       // 引けた語の綴り: 変換エンジンの旧仮名と同じ = lexOk、元の字と今の字が同じ = lexId、どちらでもない = lexMis
    now: 8000, small: 8000,                   // もう今の仮名遣いの文・小さい仮名を使う文で、読み替えに足す重さ
    on1: 8000,                                // 漢語 1 字(HAND.s)
    hand: 4500,                               // 手で選んだ語(HAND)
    yomi: 9000, yomiLen: 1000, yomiMin: 3000,   // 読みで引いた漢字の語(長いほど軽い)
    unk: -1500, word: 9000, wordLen: 700 };   // 辞書に無い字の並び / 変換の表を逆に引いた語(長いほど軽い)

  // h の p 字目(語は start 字目から)の読み替え → [[使う字数, 今の字, 種類], …]
  //   小さい ゃ・ゎ は、小さい仮名を使う旧仮名の文(ちゃうど・くゎいしゃ)のため。食べちゃう・飲んじゃう・ぐゎんと と紛れない並びだけ
  const SMALL_YAU = /^(?:[きぎしひびみり]ゃ[うふ](?!ん|.ゃう)|ぢゃ[うふ]|ちゃう(?:ど|だい|めん|ちん)|じゃうず)/, SMALL_KWA = /^(?:くゎ(?!っ)|ぐゎ(?![っらばおあー]|ん[ぐと]))/;
  function edges(h, p, start) {
    const c = h[p], nx = h[p + 1], med = p > start, out = [];
    if (c !== "ゐ" && c !== "ゑ") out.push([1, c, med && HA[c] ? "idha" : c === "つ" && med && (nx === "た" || nx === "て") ? "idtsu" : nx === "う" && (COL[c] === 0 || COL[c] === 3) ? "idvu" : "id"]);
    if (c === "ゐ") out.push([1, "い", "id"]);
    else if (c === "ゑ") out.push([1, "え", "id"]);
    else if (c === "を") out.push([1, "お", "wo"]);
    else if (HA[c] && med) { out.push([1, HA[c], c === "は" && nx === "う" ? "havu" : "ha"]); if (c === "ふ" && COL[h[p - 1]] === 0) out.push([1, "お", "fuo"]); }
    else if (c === "ぢ") out.push([1, "じ", "dz"]);
    else if (c === "づ") out.push([1, "ず", "dz"]);
    if (HA[c] && !med && p > 0 && isKanji(h[p - 1])) out.push([1, HA[c], "ha0"]);
    // 待ちくわびた は くゎびん(花瓶)ではない
    if ((c === "く" || c === "ぐ") && (nx === "わ" || (nx === "ゎ" && SMALL_KWA.test(h.substr(p, 4)))) && !/^くわび[てたるれ]/.test(h.substr(p, 4))) { out.push([2, c === "く" ? "か" : "が", "kwa"]); if (UF(h[p + 2])) out.push([2, c === "く" ? "こ" : "ご", "kwa"]); }
    if (UF(nx) && !/^うどん(?!どん|な(?!ど|ら|の))/.test(h.substr(p + 1, 5))) {                       // そばや|うどん・かけ|うどん
      if (A2O[c] && !(c === "ら" && /(?:[そこ]れ|[こそど]こ|だ)か$/.test(h.slice(Math.max(0, p - 3), p)))) out.push([1, A2O[c], "au"]);        // それから|うしろを は かろう ではない
      if (c === "は" && med) out.push([1, "お", "haou"]);
      if (I2YU[c]) out.push([1, I2YU[c], "iu"]);
      if (E2YO[c] && !(c === "て" && !med && /[くっつ]/.test(h[p - 1] || ""))) out.push([1, E2YO[c], "eu"]);
    }
    if ((nx === "や" || (nx === "ゃ" && SMALL_YAU.test(h.substr(p, 6)) && h.substr(p, 3) !== h.slice(Math.max(0, p - 3), p) && !(c === "ぢ" && /[んい]/.test(h[p - 1] || "") && h[p + 3] !== "ぶ"))) && UF(h[p + 2]) && IROW.includes(c)) out.push([2, (c === "ぢ" ? "じ" : c) + "ょ", "yau"]);
    if (c === "つ" && nx && (/[かきくけこさしすせそたちつてとはひふへほぱぴぷぺぽ]/.test(nx) || (med && isKanji(nx)))) out.push([1, "っ", "tsu"]);
    if (YA[c] && med && IROW.includes(h[p - 1])) out.push([1, YA[c], "ya"]);
    if (c >= "ァ" && c <= "ヺ") {
      if (c === "ツ" && med && nx) out.push([1, "ッ", "kata"]);
      if (KYA[c] && med && (KI + "テデフ").includes(h[p - 1])) out.push([1, KYA[c], "kata"]);
      if (KVOW[c] && med && /[フヴウテデトドシジチツクグ]/.test(h[p - 1])) out.push([1, KVOW[c], "kata"]);
      if (c === "ヂ") out.push([1, "ジ", "kata"], [1, "ディ", "kata"]);
      if (c === "ヅ") out.push([1, "ズ", "kata"]);
      const u = h[p - 1] === "ウ";
      if (c === "ヰ") out.push(...(u ? [[1, "イ", "kata"], [1, "ィ", "kata"]] : [[1, "ウィ", "kata"], [1, "イ", "kata"]]));
      if (c === "ヱ") out.push([1, "エ", "kata"], [1, u ? "ェ" : "ウェ", "kata"]);
      if (c === "ヲ") out.push([1, "オ", "kata"]);
      if ((c === "ヰ" || c === "ヱ") && med && /[フヴ]/.test(h[p - 1])) out.push([1, c === "ヰ" ? "ィ" : "ェ", "kata"]);
    }
    return out;
  }
  SK.modernEdges = edges;                     // 採点(eval-reverse.cjs)が使う

  // ---- 片仮名 --------------------------------------------------------------------------------------
  //   片仮名の並びは、語の並びを探す前に、今の綴りを決めておく(ニユース → ニュース・ラヂオ → ラジオ)。順に、変換の表(kata-table.js)、辞書の語、
  //   平仮名にすると辞書にある和語(チヨツト → ちょっと)、辞書に無い語の字の並び(KATA_SMALL)で決める。
  //   小さい仮名に直すのは、文章に小さい仮名が一つも無い時だけ。今の文の ドイツ・キヤノン や、小さい仮名を使う本の大きい仮名は、わざとそう書いてある。
  const SMALL_KANA = /[っゃゅょァィェォッャュョ]/, SMALL_OF = { ...KYA, ...KVOW, "ツ": "ッ" };
  const kataToHira = (s) => SK.kataToHira(s), hiraToKata = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  // 旧仮名で書いた文章。ヂ・ヰ・ヱ を辞書に無い語でも直すのは、この時だけ(今の文にも ケンヂ・マヂ がある)
  const OLD_TEXT = /[ゐゑ]|ヰ[ルタテ]|[ぁ-ゖ一-鿿々]つ[てた](?![えわなう])|[やさせらか]う|[一-鿿](?:ふ[。、」とのがをにはも]|ひ[まてたつ、]|へ[てたるれ])|[いあ]ふ[。、」とのがをにはも]/;
  const OLD_LINE = /[ヰヱ]|ツ[タテ](?:$|[ヰイカラノトヨデガ。、])|ヤウ[ナニデダ]|[サカ]ウ[イダデシ]|[ダセ]ウ$|[一-鿿々][ハヒフヘ][ルレタテマズヌバ]|[トフ]イ[フヒヘハ]|[イフ]フ[モノコトヤカ]/;      // 上と同じ。仮名がみな片仮名の文
  // 今もこの綴りで書く名前など
  const KATA_KEEP = /ブリヂストン|クロマニヨンズ|イツキ|アリヤ|アヲハタ|ヱビス|ヱヴァ|ヱヴア|ヲタ|チヂミ|ニッカウヰスキー|キヤノン|キユーピー|シヤチハタ|キヨスク|オンキヨー/;
  // 下の規則(KATA_SMALL)に当たるが、大きい仮名で読む所
  const KATA_BIG = [
    /サチヨ$|^(?:テツ|カツ|タツ|ミツ|アツ|マツ)(?=(?:ジ|ジロウ|タロウ|サブロウ|トシ|ヒコ|クニ|シゲ|トモ|テル|ド|サカ)$)/g,
    /ドイツ|スポーツ|ライツ|シヤツ(?=[^トキ])|バケツ|キヤベツ|ドーナツ|ポンコツ|バツグン|カツ(?=サンド|カレー|ドン)|オミオツケ|ハツラツ|オホツク|(?:カグ|イカ|ヤマ)ツチ|(?:ムカ|イラ|ザラ|チラ|グラ|フラ|ベタ|ドネ|ポロ|キズ|カミ)ツク|ブツクサ|キツツキ|ツツジ|ヒツジ|ウツツ/g,
    /ヒトツ|フタツ|(?:アツ|マサツ|カツ|タケツ)シ$|[マカ]ツシ[タマロカゲ]|[ミナ]ツスイ|ゲツセマネ|マツタケ|(?<![ァ-ヺ])[タアオ]ツタ|(?:ポツ|ボツ|コツ|ガツ|ブツ|ツブ|プツ|ゴツ|カツ|フツ|グツ|クツ|ツク){2}|フイツツ(?=ジ)|トロツキ/g,
    /チヤホヤ|ヨチヨチ|チヨダ|[タミヤ]チヨ|ロシヤ|アカシヤ|メシヤ|ペルシヤ|ガラシヤ|アジヤ|フジヤ|スキヤ|ギヤ(?=マ|ボ|ケ|モ|ード)|[ミオ]ユリ|スカシユリ|[イニ]チヤク|ミユ[キカ]|[シズ]ミユ|シユキ|サミユル|マリユス|リユ(?=ース|ニオ)|テレビユ|ニヨン|ビヨン(?=ド|セ)|ピヨピヨ|ヒヨコ(?=$|マメ)|ヒヨツコ$/g,
    /フアン(?=ニ|・|＝)|フア(?=ニ|レ|ナ)|^フイ(?=$|イ|ゴ|フ|ツ$)|エフエム|^フエ(?=$|キ|ル)|[ヤオ]フオ|ライフオ|チーフ[アエイ]|アルフオンゾ|^ヴイ$|(?:ライ|オリー|テイ)ヴ[アイエオ]|シエスタ|シエーナ|チエホフ|アンチエ|ツエツエ|ジエ(?=チ|ゴ)|[ラペ]ジエ|デイアンド/g];
  // 小さい仮名に直す所(当たった所の初めの 1 字)。外来語の綴りで、大きい仮名では読まない並びだけを挙げる
  const KATA_SMALL = [
    /(?<=[^ーンツヲ])ツ(?=[トドプピペポズヂテパタソサセクグチシジ]|ス.|フ[アイエオ]|フ$|ケ[ーンツト]|キ(?:ング|リ|オ|ユ)|カ[ーラ]|コ[リロ]|デイ|ビ[ーイ]$|ブ$)/g, /(?<=[^ーンツ])ツ(?=ツ(?:$|[アエオリコ]))|(?<=ヤ)ツ(?=ツケ)/g,
    /(?<=[ヘベエネレデメゼニリ])ツ(?=ケル)|(?<=[シウスガポサバコ])ツ(?=カリ)|(?<=デ)ツ(?=ガー|ゲル)|(?<=[ロレ])ツ(?=ス$)|(?<=[ニリチイ])ツ(?=ヒ$)|(?<=[マバ])ツ(?=ハ(?:$|ー))|(?<=ボ)ツ(?=カ[チツ])|(?<=エ)ツ(?=キス)|(?<=ブリ)ツ(?=キ)|(?<=コケコ)ツ|(?<=ガ)ツ(?=コウ)|(?<=ヤ)ツ(?=カイ)/g,
    /(?<=([ハヒヘホ]))ツ(?=\1)|(?<=^[アウエオワガグクムフ])ツ(?=[ハヒフヘホ])/g,
    /(?<=[シチジヂ])[ユヨ]|(?<=[シチジヂキギ])ヤ(?=[^ウ])|(?<=..チ|[ピペゴガクメム]チ|[グフコム]ニ)ヤ|(?<=^ニ)ヤ(?=[ンーアオゴ])|(?<=[ヒビピ])ヤ(?=ク)/g,
    /(?<=[キギニヒビピミデヴ])ユ|(?<=リ)ユ(?=[ツーウクズシドン]|$)|(?<=[フテ])ユ(?=ー|ジ|ゼ|ア)/g,
    /(?<=キ)ヨ(?=[ロトウツク])|(?<=ホケキ)ヨ|(?<=ギ)ヨ(?=[ツロエウクーソ])|(?<=ニ)ヨ(?=[ロキツ])|(?<=ヒ)ヨ(?=[ロイウーンツクコ])|(?<=^ビ|^ピ)ヨ(?=[ーウンコツイ])|(?<=リ)ヨ(?=[ウクコ])/g,
    /(?<=ヴ)[ヤヨアイエオ]|(?<=フ)[アイエオ]|(?<=[スクル]ウ)エ|(?<=ト)ウ(?=ール|ス$)|(?<=[ルン]ド)ウ(?=ス$)/g,
    /(?<=テ)イ(?=ー|ング|ツ[シクプ]|ヌ|ア|ウス|ズム|シズム)|(?<=[^ス]テ)イ(?=[ブヴ]$)|(?<=[リニビエーツンパ]テ)イ$|(?<=[ンレゴ]テ)イ(?=ク|メンタ)|(?<=ン[テデ]|マテ)イ(?=ス[トム]|ズム)/g,
    /(?<=デ)イ(?=ー|ング|ア|オ|ス[コプクカタトペ]|ツ[クケ]|ナー|レ|ルタ)|(?<=[ボメロレ]デ)イ|(?<=[バ]デ)イ$/g,
    /(?<=^シ|[ツー]シ)エ(?=[ークフパイアスンツリレ])|(?<=ツシ)エ|(?<=ジ)エ(?=[ネントフースイロリクツラ])|(?<=ージ)エ$|(?<=チ)エ(?=[ースツリロアイル])|(?<=[ーイオナトレンリツ]チ)エ$/g,
    /(?<=ツ)エ(?=[ツーペル])|(?<=.[ンツ]ツ)[アエオ]$|(?<=モツ)ア|(?<=^ツ)ア(?=ラ)/g];
  // 音や声(ハツと・ガラツと・アツ！)の終わりの ツ。ツ の前の、今の綴りで見る
  const CRY = /^(?:[アエオハワヘホヒムウフ]|キャ|ギャ|ヒャ|チェ|チョ|ウ?ワー|ウォー|ウオー|[キギヒ]ャー|エー|ヒー|コラ|アラ|アレ|エイ|ソレ)$/;
  const SOUND = /^(?!ハツラ$)(?:[サパグドヌゾジヂザスズキポニペトシギ]|[キギチシヒピ]ュ|[ピヒギ]ョ|[ボワポズヌサゴザジフソゾドグプムウ]ー|[シヒピキギ]ュー|(?:ザザ|ズズ|ボヤ|グウ|ホ|ヘ|カ|ヤ|ツ)ー|[ァ-ヺ]{1,2}ラ|グサ|カプ|ズブ|ポチ|ドテ|テヘ|[カガサザタダハバパワャ]ア|[クグスズツブプフヌムュ]ウ|[キギシジチビピヒ]イ|[ピグ]シャ|(?:[ハヒヘホ]ッ)+[ハヒヘホ])$/;

  const NOUN_HA = /^$|[をがにのではへもやかと、。」　さだ]/;                                       // 庭・川・団扇(には・かは・うちは)の後に来る字
  const O_WORD = /^(さお|うお|あお|みさお|かつお|とお|いさお|めお)$/;                       // 旧仮名が を で終わる語

  // ---- 手で選んだ語 --------------------------------------------------------------------------------
  // 表にも辞書にも無いか、辞書引きだけでは切れ目を誤る語。同じ綴りの語(おひさま)も、ほかの語(おい)に読み替えないように並べる
  const HAND = {
    // 名詞。いへ は 家 でも 言へ でも いえ
    n: ["はつか", "はつかねずみ", "行きかう", ["行きかう", "行きかふ"], "飛びかう", ["飛びかう", "飛びかふ"], "往きかう", ["往きかう", "往きかふ"], "鳴きかう", ["鳴きかう", "鳴きかふ"], "散りかう", ["散りかう", "散りかふ"], "呼びかう", ["呼びかう", "呼びかふ"], "みぞれ", "いろはにほへと", ["ちゅうちゅう", "ちうちう"], ["ぎゅうにゅう", "ぎうにう"], "おやつ", "ちくわ", ["あらすじ", "あらすぢ"], "あらすじ", "ほたる", "ほとけ", "はなび", "はさみ", "ほね", "おひさま", "おひさん", "おひめさま", "おひめさん", "おひる", "おひるね", "おひるごはん", "おほしさま", "おほしさん", "おふとん", "おふね", "おふだ", "おへや", "おへそ", "おひざ", "おひげ", "おひな", "おひなさま", "はらぺこ", "ひよこ", "ひだまり",
      // 今も ぢ・づ で書く語で、辞書に無い物(「現代仮名遣い」の例)
      "はなぢ", "そこぢから", "ちりぢり", "みかづき", "たけづつ", "たづな", "ともづな", ["にいづま", "にひづま"], "ひづめ", "けづめ", "ひげづら", "あいそづかし", "わしづかみ", "こころづくし", "てづくり", "こづつみ", "はこづめ", "みちづれ", "くちづけ", ["きづかい", "きづかひ"], ["いれぢえ", "いれぢゑ"], "うつつ", "つづみ", "ことづて", "まほう", "まほうつかい", "みづあさぎ",
      ["いえ", "いへ"], "まくわ", ["おかしみ", "をかしみ"], ["おけ", "をけ"], ["けはい", "けはひ"], ["さいわい", "さいはい"], ["とうじん", "たうじん"], ["おとこ", "をとこ"], ["おんな", "をんな"], ["つごう", "つがふ"], ["ふじわら", "ふぢはら"], ["じろう", "じらう"], ["さぶろう", "さぶらう"], ["さんしろう", "さんしらう"], ["そうじ", "さうぢ"], ["そうじ", "そうぢ"], ["おひっこし", "おひつこし"], "たてふだ", ["ほのお", "ほのほ"], "ほのお", "とほう", "ふね", "すきま", ["しずけさ", "しづけさ"], ["あお", "あを"], ["みっつ", "みつつ"], ["よっつ", "よつつ"], ["むっつ", "むつつ"], ["やっつ", "やつつ"]],
    // 副詞・擬態語の、小さい仮名
    a: [..."ひょろ きょろ ちょろ ひょい ぴょん ちょん にょろ にょき ぴしゃ びしゃ ぴちゃ ぺちゃ くしゃ ぐしゃ がちゃ ぎょろ ぎょっ ひゅう ぴゅう びゅう しょんぼり ひょっこり ちょっぴり ちょこん ひょこん ひょこひょこ きょとん ひょうひょう しゃんと じゃぶじゃぶ ごうごう".split(" "), ["ごわごわ", "ごはごは"], ["ひゃあ", "ひやあ"], ["ぎゃあ", "ぎやあ"], ["きゃあ", "きやあ"], ["ぎゃはは", "ぎやはは"], ["きゃはは", "きやはは"], ["ぎゅっ", "ぎゆつ"], ["きゅっ", "きゆつ"], ["ちゅんちゅん", "ちゆんちゆん"], ["ひゅるる", "ひゆるる"], ["ふわふわ", "ふはふは"], ["ふわり", "ふはり"],
      ..."もふもふ がっつり ぎっちり さっくり ばっちり ぺっこり ほっこり ぽっこり ぽっちゃり もっちり ごっつい ゆるっと とろっと かりっと".split(" ")],
    // 感動詞
    i: ["ふふ", "んふふ", "へえ", "へええ", "へへえ", "ふうん", "ふふん", "あはは", "あははは", "わはは", "うふふ", "えへへ", "いひひ", "はっはっは", "はっはっはっ", "わっはっは", "わっしょい", "えっへっへ", "うっふっふ", "へっへっへ", "ふっふっふ", "ほっほっほ", ["さっさ", "さつさ"], ["ちぇっ", "ちえつ"]],
    // 漢語 1 字。ほかに読みようの無い綴りだけ(二くわい・その じやう)
    s: [["かい", "くわい"], ["かん", "くわん"], ["がい", "ぐわい"], ["がん", "ぐわん"], ["じょう", "じやう"], ["じょう", "ぢやう"], ["ちょう", "ちやう"], ["きょう", "きやう"], ["ぎょう", "ぎやう"], ["ひょう", "ひやう"], ["びょう", "びやう"], ["みょう", "みやう"],
      ["りょう", "りやう"], ["ちゅう", "ちゆう"], ["じゅう", "ぢゆう"], ["じゅう", "じふ"], ["ぎょう", "げふ"]],
    // 今も づ で書く、語の後半(三人づれ)。くろずくめ・うでずく は ず が本則
    x: ["づれ", ["ずくめ", "づくめ"], "づくし", "づて", "づと", ["づたい", "づたひ"], "づつみ", ["づくろい", "づくろひ"]],
  };

  // ---- 辞書引き ------------------------------------------------------------------------------------
  // IPADIC にも古い綴りの語が少しある(四段・ハ行、やう、考へる)。使うと、そのまま残ってしまう
  function oldEntry(f) {
    const w = f[0];
    if (/^(四段・ハ行|下二・ハ行|上二・ハ行|文語)/.test(f[5]) || /[ゐゑ]/.test(w)) return true;
    if (/^(今わ|とわ|やう|やうやう|ちやう|やまう|らいてう|とかいふ|といふ|いふ)$/.test(w) || /^(思ひ寄|言ひ現|追ひ廻|おもひよ|おほけな|とほしろ|おほとのごも)/.test(w)) return true;
    if (/^(さしづめ|なかんづく|いづくんぞ|あぢきない|きむづかしい|うなづく|うなづける|おぢゃる|あづかる|ぬかづく|めづらい)$/.test(f[7])) return true;    // 今の本則は ず・じ
    if (f[1] === "助詞" && !/[ひふへほ]./.test(w)) return false;
    const t = /[ぁ-ゖ]*$/.exec(w)[0], pr = SK.kataToHira(f[9] || ""), pt = pr.slice(-t.length);
    if (pt.length === t.length && pr !== "*") for (let k = 0; k < t.length; k++) {
      if (w.length === t.length && k === 0) continue;
      if ("ひふへほ".includes(t[k]) && /[いうえおー]/.test(pt[k])) return true;
      if (t[k] === "は" && pt[k] === "わ" && k < t.length - 1 && !/(なくとも|いる)$/.test(w)) return true;
    }
    return false;
  }
  const token = (f) => ({ word_id: 0, word_type: "KNOWN", word_position: 1, surface_form: f[0], pos: f[1], pos_detail_1: f[2], pos_detail_2: f[3], pos_detail_3: f[4], conjugated_type: f[5], conjugated_form: f[6], basic_form: f[7], reading: f[8], pronunciation: f[9] });

  // 解析器 1 つに付き 1 つ。語ごとの判定は、初めて出た時に覚える
  function Reader(tok) {
    const vb = tok.viterbi_builder, trie = vb.trie, tid = vb.token_info_dictionary, unk = vb.unknown_dictionary, cc = tok.viterbi_searcher.connection_costs, P = COST;
    const code = new Map(), te = new TextEncoder(), feats = new Map(), banned = new Map(), hist = new Map();
    const walk = (node, s) => { let b = code.get(s); if (!b) code.set(s, (b = te.encode(s))); for (const x of b) { node = trie.traverse(node, x); if (node < 0) return -1; } return node; };
    const feat = (id) => { let f = feats.get(id); if (!f) feats.set(id, (f = tid.getFeatures("" + id).split(","))); return f; };
    const ban = (id) => { let b = banned.get(id); if (b === undefined) banned.set(id, (b = oldEntry(feat(id)))); return b; };
    // 辞書の語を変換エンジンで旧仮名(大書き)にした形
    const histOf = (id) => {
      let x = hist.get(id);
      if (x !== undefined) return x;
      const f = feat(id);
      if (f[7] === "おる" && f[1] === "動詞") x = big("を" + f[0].slice(1));
      else if (f[7] === "いる" && f[1] === "動詞" && f[5] === "一段") x = big("ゐ" + f[0].slice(1));
      else if ((f[6] === "未然ウ接続" || (f[6] === "未然形" && /^特殊・(タ|ダ|デス)/.test(f[5]))) && !/^(一段|カ変|サ変)/.test(f[5])) x = big(f[0].replace(/しょ$/, "せ").replace(/[おこごそぞとどのほぼぽもろよ]$/, (c) => c === "お" ? "は" : c === "よ" ? "よ" : ROW[c][0]));
      else x = big(SK.analyze(f[0], { tokenize: () => [token(f)] }, true, false, false, false, true).map((q) => q.conv).join(""));
      hist.set(id, x);
      return x;
    };

    // 片仮名の今の綴り → [位置: 今の字, …](片仮名の所だけ)
    const T = new Map((SK.KATA || "").split("\n").map((l) => l.split("\t").reverse()));      // ラヂオ → ラジオ
    const idsAt = (w) => { const v = trie.lookup(w); return ((v >= 0 && tid.target_map[v]) || []).map(Number); };
    const isAdverb = (w) => idsAt(w).some((id) => feat(id)[1] === "副詞"), proper = (ids) => ids.every((id) => feat(id)[2] === "固有名詞");
    // w の i 字目からの、読み替えて引ける語 → [{ e: 終わり, parts: 字ごとの今の字, m, ids }, …]。small: 小さい仮名に直してもよい
    function hits(w, i, small) {
      const out = [];
      const rec = (p, node, parts) => {
        for (const [k, t, cl] of edges(w, p, i)) {
          if (cl === "kata" && !small && !/[ヂヅヰヱヲ]/.test(w[p])) continue;
          const nd = walk(node, t);
          if (nd < 0) continue;
          const now = [...parts, t, ...Array(k - 1).fill("")], leaf = trie.traverse(nd, 0), base = leaf >= 0 ? trie.bc.getBase(leaf) : 1;
          if (base <= 0 && !/ヂ[ャュョ]/.test(now.join(""))) out.push({ e: p + k, parts: now, m: now.join(""), ids: tid.target_map[-base - 1].map(Number) });
          if (p + k < w.length) rec(p + k, nd, now);
        }
      };
      rec(i, 0, []);
      return out;
    }
    // 平仮名にすると辞書にある和語(チヨツト・ハツキリ・ヅボン)。動詞は、名前と紛れる(イリヤ・入りゃ)ので使わない
    function native(w, old) {
      const h = kataToHira(w), all = h.length > 2 && /^[ぁ-ゖー]+$/.test(h) ? hits(h, 0, true).filter((x) => x.e === h.length) : [];
      if (all.some((x) => x.m === h && !x.ids.every(ban))) return null;
      const x = all.find((y) => y.ids.some((id) => !ban(id) && /^(名詞|副詞|感動詞|形容詞|連体詞|接続詞)$/.test(feat(id)[1]) && feat(id)[2] !== "固有名詞" && (old || big(y.m) === h) && histOf(id) === h));
      return x ? x.parts.map(hiraToKata) : null;
    }
    // 片仮名の並び w → 字ごとの今の字。whole: 小さい仮名の無い行。old: 旧仮名の文章。a: 前の 3 字、z: 後の 2 字(後の字を見ない時は null)
    function kataWord(w, whole, old, a, z) {
      const n = w.length, asIs = [...w], last = a.slice(-1), next = (z || "")[0] || "";
      const spell = (h, m) => { let j = 0; return [...h].map((c) => { const t = m.startsWith("ディ", j) && c === "ヂ" ? "ディ" : m[j]; j += t.length; return t; }); };
      if (T.has(w)) return spell(w, T.get(w));
      if (whole && w[0] === "ツ" && /[ぁ-ゖ一-鿿々]/.test(last) && !/(?:[一二三四五六七八九十何幾]|ひと|ふた|いく|ここの)$/.test(a)) {      // 行ツて・さツと・江戸ツ子(一ツ・四ツ谷 は つ)
        const k = !/[ぁ-ゖ]/.test(last);
        if (n === 1 ? /[てたちきけこぱぷぺぽ、。！？」返面]/.test(next) || (k ? /[子児兒先原柱込張切か]/ : /[とかさしすせそ母腹]/).test(next) : k && /^ツ[コポパペテタ]/.test(w)) return ["ッ", ...asIs.slice(1)];
      }
      if (whole && w === "ヤ" && /[りちじしぢ]/.test(last)) return ["ャ"];                                               // なけりヤ
      if (n === 2 && old && /[ヂヅ]/.test(w) && w[1] !== "ツ" && w !== "ヅラ") return asIs.map((c) => ({ "ヂ": "ジ", "ヅ": "ズ" })[c] || c);             // ヒヂ・サヂ・キヅ
      if (n < 2 || (n === 2 && w[1] !== "ツ") || (w === "フアン" && /[・＝]/.test(next))) return asIs;
      // 終わりの ツ: ハツと・ガラツと・ピカツて・「アツ！」(ハツとレバー は つ)
      if (whole && w[n - 1] === "ツ" && z !== null) {
        const parts = n > 2 ? kataWord(w, whole, old, a, null).slice(0, -1) : [w[0] === "ヂ" ? "ジ" : w[0]], stem = parts.join(""), h = kataToHira(stem);
        const twice = n > 2 && stem !== "ガサ" && isAdverb(h + h);
        if (/^と(?![ァ-ヺ])/.test(z) ? SOUND.test(stem) || CRY.test(stem) || (n > 4 && isAdverb(h)) || (!/^(ヤ|モ|マ|ク|ナイ|ワイ|ウカ)$/.test(stem) && (twice || isAdverb(h + "っと")))
          : /[てた]/.test(next) || (/^$|[、。！？!?…―」』]/.test(next) && !/[ぁ-ゖ一-鿿々]/.test(last) && (twice || CRY.test(stem)))) return [...parts, "ッ"];
      }
      // 重ねた音(ピシヤピシヤ・ハツハツハツ)は、一つ分を直して並べる
      const u = whole && (/^(..+?)\1+$/.exec(w) || [])[1];
      if (u) {
        const parts = kataWord(u, whole, old, a, null);
        if (/[^アブコポボガゴグカクフツミー]ツ$/.test(u) && u !== "シヤツ") parts[u.length - 1] = "ッ";
        if (/.[シチニ]ヤ$/.test(u)) parts[u.length - 1] = "ャ";
        if (/^[ヒピ]ヨコ$/.test(u)) parts[1] = "ョ";
        return asIs.map((c, k) => parts[k % u.length]);
      }
      // 一つの語。ヂ・ヅ・ヰ・ヱ・ヲ と、今も両方ある ウエ・ウエア は、旧仮名の文章でだけ直す(表の語は別)。名前の カヲル・ケンヂ はいつもそのまま
      const ok = (x) => x.m === w.slice(x.e - x.parts.length, x.e) || (old || (/[ヂヅヰヱヲ]/.test(w) ? n > 2 && !proper(x.ids) : !/ウ[ィェォ]/.test(x.m))) && !(feat(x.ids[0])[3] === "人名" && !/[ァィェォッャュョ]/.test(x.m));
      const same = idsAt(w), one = n > 2 ? hits(w, 0, whole).find((x) => x.e === n && x.m !== w && ok(x)) : null;
      if (one && (!same.length || (proper(same) && !proper(one.ids)) || /[ヂヅヰヱヲ]|フ[アエ]/.test(w) || (old && /^ウオー/.test(w)))) return one.parts;
      if (same.length && !/[ヂヅヰヱヲ]/.test(w)) return asIs;
      const line = whole && n > 6 && !/ヱ[フヴ]/.test(w) && allKata(w);                                   // ドストヱフスキイ は、文ではない
      if (line) return line.flatMap((q) => q.h.length === q.m.length ? [...q.m] : [q.m, ...Array(q.h.length - 1).fill("")]);
      const nat = whole && native(w, old);
      if (nat) return nat;
      // 辞書の語(3 字以上)と、それ以外の字に分ける。それ以外の字は、規則で直す
      const best = [{ c: 0 }], out = [...w], fixed = new Set(), small = new Set();
      for (let i = 0; i < n; i++) {
        const put = (e, c, parts) => { if (!best[e] || best[i].c + c < best[e].c) best[e] = { c: best[i].c + c, i, parts }; };
        const H = hits(w, i, whole).filter((x) => x.e - i > 2 && ok(x));
        for (const x of H) if (!(x.m === w.slice(i, x.e) && proper(x.ids) && H.some((y) => y.e === x.e && !proper(y.ids)))) put(x.e, (x.e - i === 3 ? 14 : 10) + (x.m === w.slice(i, x.e) ? 0 : 0.5), x.parts);
        for (const [h, m] of T) if (h.length > 2 && w.startsWith(h, i)) put(i + h.length, 9, spell(h, m));
        for (let e = i + 1; e <= n; e++) put(e, 6 + 4 * (e - i), null);
      }
      for (const re of KATA_BIG) for (const m of w.matchAll(re)) for (let k = 0; k < m[0].length; k++) fixed.add(m.index + k);
      if (whole) for (const re of KATA_SMALL) for (const m of w.matchAll(re)) small.add(m.index);
      for (let e = n; e > 0; e = best[e].i) {
        const { i, parts } = best[e];
        for (let k = i; k < e; k++) {
          const f = /[フヴ]/.test(w[k - 1] || "");
          if (parts) out[k] = parts[k - i];
          else if (small.has(k) && !fixed.has(k) && k > i) out[k] = SMALL_OF[w[k]];
          else if (old && w[k] === "ヂ" && !/[チナ]/.test(w[k - 1] || "")) out[k] = "ジ";
          else if (old && w[k] === "ヱ") out[k] = f ? "ェ" : "エ";
          else if (old && w[k] === "ヰ" && k) out[k] = f ? "ィ" : "イ";
        }
      }
      return out.map((c, k) => (c === "ヂ" && /[ャュョ]/.test(out[k + 1] || "") ? "ジ" : c));      // ヂヤン を、半分だけ直さない
    }
    const kataSeen = new Map(), count = (s, re) => (s.match(new RegExp(re, "g")) || []).length;
    function katakana(text) {
      const K = [], oldText = 3 * count(text, OLD_TEXT) > count(text, SMALL_KANA);      // 旧仮名の文章なら、短い会話の行にも同じように当てる
      for (const l of text.matchAll(/[^\n]+/g)) {
        const whole = 8 * count(l[0], SMALL_KANA) <= count(l[0], /[つやゆよツヤユヨ]/) && (!SMALL_KANA.test(l[0]) || OLD_TEXT.test(l[0])), old = oldText || OLD_TEXT.test(l[0]);
        for (const r of l[0].matchAll(/[ァ-ヺー]+/g)) {
          const w = r[0], p = r.index, a = l[0].slice(Math.max(0, p - 3), p), z = l[0].substr(p + w.length, 2), keep = KATA_KEEP.test(w) || (w.startsWith("フイルム") && a.endsWith("富士")), key = [w, whole, old, keep, w.length < 4 || w.endsWith("ツ") ? a + "|" + z : ""].join("|");
          if (!kataSeen.has(key)) kataSeen.set(key, !/[ツヤユヨアイウエオヂヅヰヱヲ]/.test(w) || keep ? [...w] : kataWord(w, whole, old, a, z));
          kataSeen.get(key).forEach((t, k) => { K[l.index + p + k] = t; });
        }
      }
      return K;
    }

    // 変換の表(仮名で書いた語 → 旧仮名)を逆に引く
    const words = new Map(); let longest = 0;
    {
      const idsOf = (w, re) => { const v = trie.lookup(w); for (const id of (v >= 0 && tid.target_map[v]) || []) if (re.test(feat(+id).slice(1, 3).join(","))) return [tid.dictionary.getShort(+id), tid.dictionary.getShort(+id + 2)]; };
      const N = idsOf("いす", /^名詞,一般/) || idsOf("机", /^名詞,一般/), A = idsOf("すぐ", /^副詞/) || N;
      const put = (m, h, ids) => {
        if (/^(とわ|かって|いっか|まとうど|まえにわ|うちにわ|こじんまり)$/.test(m)) return;            // とは・かつて・いつか・目のまへに|は・こぢんまり のまま、また|うどん
        h = big(h);
        if (h.length < 2 || (h === big(m) && !/[っゃゅょ]/.test(m))) return;
        const l = words.get(h) || words.set(h, []).get(h);
        if (!l.some((q) => q.m === m)) l.push({ m, ids });
        longest = Math.max(longest, h.length);
      };
      for (const k in SK.KANA) { const [w, p] = k.split("|"); put(w, SK.KANA[k], p === "a" ? A : N); }
      for (const k in SK.FALLBACK) put(k, SK.FALLBACK[k], N);
      for (const k in SK.LEXICON) put(k, SK.LEXICON[k], N);
      for (const l of SK.LONE.split("\n")) { const [m, h] = l.split("\t"); if (h && h.length >= 4) put(m, h, N); }
      for (const p of SK.PHRASE) if (p[1] && !p[2] && !p[3] && /^[ぁ-ゖ]+$/.test(p[0]) && p[1].length >= 4) put(p[0], p[1], N);
      for (const l of SK.RUBY.words.split("\n")) { const [, m, h] = l.split("\t"); if (h && h.length >= 3 && /^[ぁ-ゖ]+$/.test(m)) put(m, h, N); }
      const I = idsOf("へえ", /^感動詞/) || N, X = idsOf("方", /^名詞,接尾/) || N;
      for (const [p, ids] of [["n", N], ["a", A], ["i", I], ["x", X], ["s", X], ["s", N]]) for (const w of HAND[p]) {
        const [m, h] = typeof w === "string" ? [w, big(w)] : w;
        words.set(h, [{ m, ids, c: p === "s" ? P.on1 : P.hand }].concat((words.get(h) || []).filter((q) => q.m !== m || q.c)));
        longest = Math.max(longest, h.length);
      }
    }

    // 旧仮名では有り得ない読み替え: 香を → 香お(う)、行き|づ → 打ち消しの ず、まっ赤|な → 助詞の の、よろこび|やう → よろこびゃ|う
    const never = (id, h, m, before, after) => h !== m && ((h.endsWith("を") && feat(id)[6] === "未然ウ接続") || (h === "な" && m === "の") ||
      (h === "づ" && /動詞/.test(feat(id)[1]) && (isKanji(before) || /[きいやんと]/.test(before))) || (h.endsWith("や") && after === "う" && /^仮定縮約/.test(feat(id)[6])));
    // 辞書に、活用の種類が re に合う動詞 w があるか(云う・考える)
    const verb = (w, re) => { const v = trie.lookup(w); return v >= 0 && (tid.target_map[v] || []).some((id) => { const f = feat(+id); return f[1] === "動詞" && re.test(f[5]); }); };
    // 仮名 1 字 + は の名詞(皺・琵琶・鶸・際)は、語の途中からは始まらない: 辞しまつらざり|し|は・わるとび|は・親|み|は。の・を・が・に などの後だけ
    const tailHa = (w, m, a) => /^[ぁ-ゖ]は$/.test(w) && /わ$/.test(m) && !/[がぎざばぢじ]/.test(w[0]) && /[ぁ-ゖ一-鿿々]/.test(a) && !/[のをがにはもい]/.test(a) && !(w === "きは" && a === "る");
    const ZUKU = /(?:[腕力金友慾欲権權得]|うで|相談|納得|計算|承知|意地|合点|算盤|面白|しろ)$/;                       // 今は ずく と書く 〜づく。もとづく・紐づく・色づく は づく
    // どうか|は|いい・猫とか|は|いい・行くか|は|いいとして
    const kahaii = (h, i) => /(?:いつ|どう|だれ|どれ|どちら|どこ|いくら|なに|[何誰]|[^っつん]と)$/.test(h.slice(Math.max(0, i - 3), i)) || (/[るたいく]/.test(h[i - 1] || "") && /^(?:として|加減)/.test(h.substr(i + 4, 3)));
    // 表の語 m(元の字 w)が、h の i 字目からは使えない所(物音づれ・云ひやう・食べちやう・さうぢやらう・飛びしふし)
    function misfit(m, w, h, i) {
      const a = h[i - 1] || "", b = h[i + w.length] || "", VERB_END = /[っつしべれせけげてねめびみりぎき見寝出来]/;
      if (tailHa(w, m, a) || w === "いとは") return true;
      if (w === "ときは") return HIRA.test(a) || !/[のな木]/.test(b);                         // 其等の歌のごときは、
      if (/^(うつっ|おくっ|うなっ)$/.test(m)) return !/[てた]/.test(b);                       // うつつ(現)・おくつ(お靴)
      if (/^(さお|いさお)$/.test(m)) return /[ぁ-ゖ一-鿿々]/.test(a) && !/[のをがにはもと]/.test(a);      // 大いさ|を
      if (/^て[うふ]/.test(w) && /[くっつ]/.test(a)) return true;                             // 安くて|うまい
      if (w === "おやつ") return h.startsWith("さん", i + 3);                                // おやっさん
      if (m === "づれ") return /[音何端外くいは]/.test(a) || b === "ば";
      if (m === "づくし") return a === "し";
      if (/^と?づく$/.test(w)) return !ZUKU.test(h.slice(Math.max(0, i - 2), i));
      if (m === "ひょう") return /[い云言思使会逢買笑違習]/.test(a);
      if (m === "ちょう") return w === "ちやう" && VERB_END.test(a);
      if (w === "ぢやう") return a === "ん";                                                 // 死んぢやう
      if (w === "さうぢ") return /[やゃ]/.test(b);
      if (m === "しゅう") return w === "しふ" && (/[ひいし少]/.test(a) || (isKanji(a) && /[^にをがはのでとも、。く]/.test(b)));
      if (m === "かわいい") return kahaii(h, i);
      if (m === "たわし") return HIRA.test(a);
      if (m === "うつっ") return !/[てたち]/.test(b);                                        // うつゝを抜かす
      if (m === "みっつ" && isKanji(a) && !/[年今]/.test(a)) return true;                    // 微笑みつゝ
      if (/^[みよむや]っつ$/.test(m)) return m === "みっつ" ? (HIRA.test(a) || isKanji(a)) && !/[がはにと]/.test(a) : HIRA.test(a) && !/[がをはもにとの]/.test(a);      // 様子をみつつ・お茶をのみつつ・手をもみつつ・微笑みつつ は、つつ
      if (m === "あお") return /[まさなやらわかた]/.test(a);
      return (/を$/.test(w) && !O_WORD.test(m)) || (w.length <= 4 && /[^ぎ]は$/.test(w) && /わ$/.test(m) && !NOUN_HA.test(b));
    }
    // a と z の間の 向かう が、名詞の 向こう と読める所か(彼らが|向かう|先・これから|向かう|。 は動詞)。振向かうと は 振向こうと
    const beyond = (a, z) => !/[にへを]$/.test(a) && ((/[振見]$/.test(a) && z[0] === "と") || /^(?:側|が[はわ]|岸|三軒|隣|[つっ]気|さん|さま|[へを]|で(?![しせあ]|はな|はあ)|の(?!$|[はがもをだでにかよねさ、。？！」])|に(?:見|あ[るりっつ]|[ゐ居立渡住行着坐座滞留]|すわ)|から(?:[来聞人歩走誰呼声見]|や[つっ]て)|行[かくけこつっ]|向[いかきくけこ])/.test(z) ||
      (/(?:[の筋]|ず[つっ]と|るか|[遥遙]か|も[つっ]と)$/.test(a) ? /^(?:$|[にがはも、。」』！？…]|と(?!、|ころ|き)|から|まで|より)/.test(z) : /(?:^|[、。「『（　])$/.test(a) && /^(?:[にがも]|は(?!、)|と(?!、|ころ|き)|から(?![、。ねよな待]|$))/.test(z) && !(a.endsWith("、") && z[0] === "は")));
    // 形容詞の終わりの い・な から始めて、次の語を読み替えない(赤|いほね・大き|なほし は いお・なお ではない)
    const adjective = (w) => idsAt(w).some((id) => feat(id)[1] === "形容詞" && feat(id)[6] === "基本形");
    const tail = (src, h, i) => src[0] === "な" ? /(?:大き|小さ|おほき|ちひさ|きれい)$/.test(h.slice(Math.max(0, i - 3), i)) :
      src[0] === "い" && (/(?:きれ|(?<!に)しろ|くろ|あか|あを|まる|らし)$/.test(h.slice(Math.max(0, i - 3), i)) || [1, 2, 3].some((k) => k <= i && isKanji(h[i - k]) && adjective(h.slice(i - k, i) + "い")));
    // 読み替えて引けても、ここでは使えない語(h の i〜e 字目を m と読んだ時)
    function unfit(id, m, h, i, e) {
      const f = feat(id), src = h.slice(i, e), nx = h[e] || "";
      if ((src === "はかつ" && /[でにと]/.test(h[i - 1] || "")) || (/^(向|む)こう?$/.test(m) && !beyond(h.slice(Math.max(0, i - 3), i), h.slice(m.endsWith("う") ? e : e + 1)))) return true;      // 病院ではかつて・駅に向かう
      if (src.startsWith("さつき") && f[2] === "固有名詞" && !/^(さん|ちゃん|ちやん|くん|君|様|さま)/.test(h.substr(e, 3))) return true;    // 名前よりは さっき
      if ((src === "かしい" && h[i - 1] === "を") || src === "くわい") return true;             // をかしい・運動くわい(慈姑 の旧仮名は くわゐ)
      if (m === src) return m === "ひっ" && h[i - 1] === "は" && /^(?:て|た(?!く|まげ|りと)|ちゃ(?!か|ぶ))/.test(h.substr(e, 3));      // 小さい仮名で書いた はひった
      if (src === "うはつか" && h[i - 1] === "も" && !/[なずぬねせ]/.test(nx)) return true;                                         // もう|はつか(二十日)過ぎた
      const a = h[i - 1] || "", in1 = /[ぁ-ゖ一-鿿々]/.test(a);                                // 前の字 / 句の途中か
      if (f[1] === "名詞" && tailHa(src, m, a)) return true;
      if (in1 && src[0] === "を" && /^をや(?:$|[。、！？!?」』…])/.test(h.slice(i, i + 3))) return true;                    // 恋愛に於て|をや
      if (/^(よしや|もしや)$/.test(src) || (src.startsWith("ゐは") && m.startsWith("いわ"))) return true;             // 縦しや・若しや。して|ゐ|は|しない
      if (in1 && src === "かふ" && m === "こう" && !/[いしやなせ云言申]/.test(nx)) return true;                                   // 飴を|かふ|銭・飛び|かふ
      if (f[6] === "基本形" && /[^は]ふ$/.test(src) && COL[src.slice(-2, -1)] === 0 && COL[big(m).slice(-2, -1)] === 4) return true;      // また|ふと(纏ふ は まとふ)
      if (in1 && src === "ほの" && !/[尚猶直]/.test(a)) return true;                                                       // 夜|ほの|白く
      // あり・なり・し に付く や は、問いの や(道ありや・何者なりや・何をなせしや)か、あれば・なれば・すれば の ゃ。ゃ と分かる続き方の時だけ
      if (m.endsWith("ゃ") && src.endsWith("や")) {
        const z = h.slice(e, e + 2), end = /^(?:$|[。？?」』否])/.test(z);
        if (/^[あな]りや$/.test(src) && !/^(?:[あぁアァ]|し[なまねめや]|仕|せ[んぬ]|こそ)/.test(z) &&
            (src[0] === "な" ? !/[うにくとも]/.test(a) : (in1 && (end || !/[がへとはな]/.test(a))) || /^(?:な[しき]|無し)/.test(z))) return true;
        if (in1 && /しや$/.test(src) && (end || (src === "しや" && z[0] === "、")) && !/[んつっい]/.test(a)) return true;
      }
      if (src === "うか" ? h.substr(e, 2) === "うか" : m.endsWith("こう") && h[e] === "か" && h.slice(0, e).endsWith("うかう")) return true;      // うかうか は 浮こう+か ではない
      if (/^しょうも/.test(m) && src.startsWith("しよう") || (m === "しょっ" && !/[てたち]/.test(nx))) return true;      // どうしようもない・どうしよっか(背負って は しょって)
      if (f[6] === "基本形" && src.endsWith("う") && m.endsWith("う") && big(src).slice(-2) !== big(m).slice(-2)) return true;      // 纏う の旧仮名は まとふ(また|うどん)
      if (src === "づく" && !ZUKU.test(h.slice(Math.max(0, i - 2), i))) return true;
      if (m === "かわいい" && kahaii(h, i)) return true;
      if (tail(src, h, i)) return true;
      if (nx === "う" && /^(もら|はら|わら|たたか|つか)$/.test(src)) return true;                 // 今の もらう・笑う・使う(旧仮名の 洩らう・割らう は、まず無い)
      if (/^[じちぢ]やう$/.test(src) && m.endsWith("ゃう") && !(src === "ちやう" && /[っつしべれせけげてねめびみりぎき見寝出来]/.test(h[i - 1] || "")) && !(src === "ぢやう" && h[i - 1] === "ん") || (m === "ひっ" && h[i - 1] === "は")) return true;     // 漢語の じやう・ちやう、はひつた(入った)
      // いつ来た・いつから は 行っ・言っ ではない。促音便の後は た・て だけ(障子へ寄つかかる・引つ越す・余つ程 は残す)。打つ音 は 打っ ではない
      if (m.endsWith("っ") && !src.endsWith("っ")) {
        if (m === "いっ" ? !/^([たてち]|と[くけかきい])/.test(h.substr(e, 2)) : f[6] === "連用タ接続" && !(/[ぁ-ゖ]{2}$/.test(m) ? /[たてだでちと]/ : f[5] === "五段・タ行" || m === "撲っ" ? /[ぁ-ゖ倒払捨棄放殺飛込切潰]/ : /./).test(nx)) return true;
        if (f[6] === "連用テ接続" && !/[てたち]/.test(nx)) return true;
        if (f[6] === "連用タ接続" && !/[てた]/.test(nx)) {
          // 待つ|と云ふ・立つ|けれども・保つ|は。っと は、待つとる・放つといて・持つとくれ・待つとかない など、おく・おる・くれる の約まった形だけ
          if ((f[5] === "五段・タ行" || /^(?:有|断|落|抛|わか)っ$/.test(m)) && HIRA.test(nx) && !(/^[打撲ぶ勝発]っ$/.test(m) && /^(?:か(?:[るりれつっ]|ら[なずぬ])|[つく])/.test(h.slice(e, e + 3))) &&
              !/^(?:ち[まやゃ]|と(?:[くけるりれらん]|い[たてで]|お[いきく]|[つっ]|か[なにん]|き[まなやた]|こ[うか]))/.test(h.slice(e, e + 3))) return true;
          // 漢字が続くのは、突つ立つ・余つ程・切つ端 など決まった動詞だけ(有つ|特殊な・向つ|山・上つ|毛)
          if (isKanji(nx) && nx !== "放" && /^[一-鿿]っ$/.test(m) && !/^[突引切追取酔余寄乗掻打撲吹踏蹴喰食迂]/.test(m) && !/^(上っ張|向っ腹)$/.test(m + nx)) return true;
        }
        if (/^(おやつ|はつ)$/.test(src) && (src[0] === "は" ? /[夏春秋冬恋雪孫霜鰹空]/ : /[はをのにもが]/).test(nx)) return true;        // 三時の|おやつ|は・はつ夏
      }
      // 助詞の を の前までを 1 語の名前(はなお・かずお)と見ない。旧仮名の語の中の を は、決まった語だけ
      if (/.お$/.test(m) && src.endsWith("を") && !O_WORD.test(m)) return true;
      if (m === "お" && src === "を") return true;
      if (m === "のう" && (src !== "なう" || /[ちつしえそたまみすごれでわ]/.test(nx))) return true;     // まっ赤なうちわ・紙のふね(のうて・のうなる は残す)
      // う の前で あ・え段 → お・よ と読むのは、行かう・でせう のように、用言と助動詞の終わりだけ(まっ赤な|うつくしい)
      if (/[うふ]/.test(nx) && /[おこごそぞとどのほぼぽもよろょゅ]$/.test(m) && big(m).slice(-1) !== big(src).slice(-1) && !/^(動詞|形容詞|助動詞)$/.test(f[1])) return true;
      const end = src.slice(-1);
      if (end === "は" && m.endsWith("わ")) {
        // うちは親父が: 名詞の終わりの は(団扇・川)は、助詞などが続く時だけ。気遣はある: 未然形の は は、打ち消しなどが続く時だけ
        if (f[1] === "名詞" && f[2] !== "固有名詞" && !NOUN_HA.test(nx)) return true;
        if (f[1] === "助詞" && !/^$|[。、」』！？…―ねよいな]/.test(nx)) return true;                 // 悪くはない
        if (f[6] === "未然形" && !/[なずぬねれるせざんじしすさむばでまつっ無]/.test(nx)) return true;
        if (/(気遣|間違|疳違|勘違)わ$/.test((h[i - 1] || "") + m) && /^(な[いかけく]|あ|[無有])/.test(h.substr(e, 2))) return true;      // 気遣はない は 気遣いはない
      }
      if (end === "へ" && ((f[3] === "人名" && !/[一-鿿]/.test(m)) || (/^お?まえ$/.test(m) && nx === "ん") || (m === "数え" && /[日年月回人度]/.test(h[i - 1] || "")))) return true;    // 左りへ・しまへん・日数へて
      if (f[6] === "仮定縮約１" && (/^[とへの]$|[^ぁ-ゖ一-鿿、。」ア　―』]/.test(nx) || h.substr(e, 2) === "さん")) return true;                                                         // とりやへ・ありやと
      if ((m === "まっ" && h.substr(e, 2) === "さん") || (m === "しょ" && h.slice(Math.max(0, i - 2), i) === "どう")) return true;      // まつさん・どうしよ
      if (m === "っけ" && !/[ただしかえ]/.test(h[i - 1] || "")) return true;                         // 嘘つけ
      return /^(いっか|かって|けわい|とわ|扱こ)$/.test(m);                                     // いつか・かつて・けはい・とは・扱かふ(扱く ではない)
    }

    // 辞書の漢字の語(名詞)を、読みで引く: とうきやう → 東京(とうきょう)・いへ → 家(いえ)。仮名だけで書いた漢語は、読みを逆に引かないと、語の切れ目から崩れる。
    //   その漢字の旧仮名(ルビの表 SK.rubyHist)が元の字と全部合う時だけ使う。索引は、旧仮名らしい字が初めて出た時に作る(0.5 秒ほど)
    let yomiKeys = null; const yomiIds = new Map(), yomiHist = new Map(), yomiHead = new Map();      // yomiHead: 初めの 1・2 字 → [どこから, どこまで]
    function yomiInit() {
      const D = tid.dictionary, B = tid.pos_buffer.buffer, td = new TextDecoder(), kind = new Map();
      for (const k in tid.target_map) for (const x of tid.target_map[k]) {
        const id = +x, l = D.getShort(id), g = kind.get(l);
        if (g === false) continue;
        const a = D.getInt(id + 6); let z = a;
        while (B[z]) z++;
        const f = td.decode(B.subarray(a, z)).split(",");
        if (g === undefined) { const ok = f[1] === "名詞" && /^(一般|サ変接続|形容動詞語幹|副詞可能|固有名詞,(地域|一般|組織))/.test(f[2] + "," + f[3]); kind.set(l, ok); if (!ok) continue; }
        if (!f[8] || ![...f[0]].every(isKanji)) continue;
        const r = SK.kataToHira(f[8]), q = yomiIds.get(r);
        if (r.length < 2) continue;
        if (q) q.push(id); else yomiIds.set(r, [id]);
      }
      yomiKeys = [...yomiIds.keys()].sort();
      yomiKeys.forEach((r, i) => { for (const n of [1, 2]) { const q = yomiHead.get(r.slice(0, n)); if (q) q[1] = i + 1; else yomiHead.set(r.slice(0, n), [i, i + 1]); } });
    }
    // i 字目から始まる語 → [[終わり, 今の字, 語, 重さ], …]
    function yomiAt(h, i) {
      const out = [];
      if (!yomiKeys) yomiInit();
      const find = (s, lo, hi) => { while (lo < hi) { const c = (lo + hi) >> 1; if (yomiKeys[c] < s) lo = c + 1; else hi = c; } return lo; };
      const rec = (p, m, lo, hi) => {
        if (p >= h.length || !HIRA.test(h[p])) return;
        for (const [k, t] of edges(h, p, i)) {
          const m2 = m + t, e = p + k, r = m2.length < 3 ? yomiHead.get(m2) : null;
          if (r === undefined) continue;
          const a = r ? r[0] : find(m2, lo, hi), b = r ? r[1] : find(m2 + "\uffff", a, hi);
          if (a === b) continue;
          if (yomiKeys[a] === m2 && !(m2 === h.slice(i, e) && /.[はひふへほ]/.test(m2)) && !(h.startsWith("はう", i) && i && HIRA.test(h[i - 1] || "") === false && !/[、。「『　]/.test(h[i - 1])) && !/^(といふ|とはい|にほ|ねう|しより|によ|くは|をさ|をは|りたつ|はうち|だうかう)$/.test(h.slice(i, e)) && !/^(どうしよ|とは|くは|いつと|いつか|いつも|いつの|かつて)$/.test(h.slice(i, e)) && !(h[e - 1] === "を" && !O_WORD.test(m2)) && !(h[e - 1] === "は" && (!NOUN_HA.test(h[e] || "") || tailHa(h.slice(i, e), m2, h[i - 1] || "")))) {
            const hb = big(h.slice(i, e)), key = m2 + " " + hb;
            let w = yomiHist.get(key);
            if (w === undefined) {
              w = null;
              for (const id of yomiIds.get(m2)) { const c = tid.dictionary.getShort(id + 4); if ((!w || c < w[1]) && SK.rubyHist(feat(id)[0], m2, false, true) === hb) w = [id, c]; }
              yomiHist.set(key, w);
            }
            if (w) out.push([e, m2, w[0], w[1] + Math.max(P.yomiMin, P.yomi - P.yomiLen * (e - i))]);
          }
          rec(e, m2, a, b);
        }
      };
      rec(i, "", 0, yomiKeys.length);
      return out;
    }

    // 文 h の、一番もっともらしい語の並び → [{ h: 元の字, m: 今の字, cls: 読み替えの種類, id: 辞書の語(無ければ -1、表の語は -2、読みで引いた語は -3) }, …]
    //   cut(省略可): この位置をまたぐ語は使わない。one なら、cut から後ろは 1 語。返り値の cost は並び全体の費用(くの字点の繰り返す長さを選ぶ時に使う)
    //   K: 片仮名の今の綴り(katakana)。h は、その文章の from 字目から
    function lattice(h, K, from, cut, one) {
      const n = h.length, ends = new Array(n + 1);
      ends[0] = [{ s: 0, e: 0, r: 0, best: 0, prev: null }];
      const add = (s, e, l, r, c, m, id, cls) => {
        if (s < cut ? cut < e : one && (s > cut || e < n)) return;
        let best = Infinity, prev = null;
        for (const q of ends[s]) { const v = q.best + cc.get(q.r, l); if (v < best) { best = v; prev = q; } }
        (ends[e] || (ends[e] = [])).push({ s, e, r, best: best + c, prev, m, id, cls });
      };
      const D = tid.dictionary, U = unk.dictionary;
      for (let i = 0; i < n; i++) {
        if (!ends[i]) continue;
        let any = false;
        const rec = (p, node, m, cost, cls) => {
          for (const [k, t, cl] of K[from + p] !== undefined ? [[1, K[from + p], "id"]] : edges(h, p, i)) {
            const nd = walk(node, t);
            if (nd < 0 || (!t && p === i)) continue;
            const e = p + k, m2 = m + t, c2 = cost + P[cl], cls2 = cl === "id" ? cls : cls + " " + cl, leaf = trie.traverse(nd, 0), base = leaf >= 0 ? trie.bc.getBase(leaf) : 1;
            if (base <= 0) for (const id0 of tid.target_map[-base - 1] || []) {
              const id = +id0;
              if (ban(id) || never(id, h.slice(i, e), m2, h[i - 1] || "", h[e]) || unfit(id, m2, h, i, e)) continue;
              let pen = c2;
              if (/[ぁ-ゖ]/.test(m2)) {
                const b = big(h.slice(i, e));
                if (cls2.includes("fuo") && histOf(id) !== b) continue;                          // 伴|なふ は なお ではない(たふれる・あふぐ だけ)
                if (histOf(id) === b) pen = P.lexOk + (cls2.includes("ha0") ? P.ha0 : 0) + (cls2.includes("idtsu") ? P.idtsu : 0) + (cls2.includes("idvu") ? P.idvu : 0);
                else if (big(m2) === b) pen = P.lexId + (cls2.includes("idvu") ? P.idvu : 0);
                else pen = P.lexMis + c2;
                if (cl === "havu") pen += P.idvu;                                                // 言はう は 言わ+う ではなく 言お+う
                if (/う$/.test(m2) && m2 === h.slice(i, e) && /^五段・ワ行/.test(feat(id)[5]) && /^(ん[だでじ]|よう[なに])/.test(h.substr(e, 3))) pen = P.lexId;      // わらうように・あらうんだ は、今の綴りの動詞
                if (cl === "idvu" && /^[はがてでねへ]$/.test(m2) && feat(id)[1] === "助詞") pen -= P.idvu;                      // 私は|うしろを
                if (heavy) pen += heavy(h.slice(i, e), m2);
              }
              any = true;
              add(i, e, D.getShort(id), D.getShort(id + 2), D.getShort(id + 4) + pen, m2, id, cls2);
            }
            if (e < n) rec(e, nd, m2, c2, cls2);
          }
        };
        rec(i, 0, "", 0, "");
        for (let L = 2; L <= longest && i + L <= n; L++) {
          const w = h.substr(i, L);
          if (!/[ぁ-ゖ]$/.test(w)) break;
          for (const q of words.get(w) || []) {
            if (misfit(q.m, w, h, i) || (q.m !== w && tail(w, h, i))) continue;
            any = true;
            add(i, i + L, q.ids[0], q.ids[1], (q.c || P.word - P.wordLen * L) + (heavy ? heavy(w, q.m) : 0), q.m, -2, " table");
          }
        }
        if (HIRA.test(h[i])) for (const [e, m, id, c] of yomiAt(h, i)) if (m === h.slice(i, e) || !tail(h.slice(i, e), h, i)) { any = true; add(i, e, D.getShort(id), D.getShort(id + 2), c + (heavy ? heavy(h.slice(i, e), m) : 0), m, -3, " yomi"); }
        const cl = unk.lookup(h[i]);
        if (any && cl.is_always_invoke !== 1) continue;
        const most = cl.class_name === "HIRAGANA" ? 3 : 0;      // kuromoji の三つ目のパッチと同じ
        let e = i + 1;
        if (cl.is_grouping === 1) while (e < n && e - i !== most && unk.lookup(h[e]).class_name === cl.class_name) e++;
        for (let x = most ? i + 1 : e; x <= e; x++) {
          const m = h.slice(i, x).replace(/ゐ/g, "い").replace(/ゑ/g, "え").replace(/(?<!ち)ぢ/g, heavy ? "ぢ" : "じ").replace(/[ァ-ヺ]/g, (c, k) => K[from + i + k] ?? c);
          for (const id0 of unk.target_map[cl.class_id]) { const id = +id0; add(i, x, U.getShort(id), U.getShort(id + 2), U.getShort(id + 4) + P.unk, m, -1, "unk"); }
        }
      }
      if (!ends[n]) return null;                                       // cut をまたぐ語しか無い
      let best = Infinity, q = null;
      for (const x of ends[n]) { const v = x.best + cc.get(x.r, 0); if (v < best) { best = v; q = x; } }
      const path = [];
      for (; q && q.prev; q = q.prev) path.push({ h: h.slice(q.s, q.e), m: q.m, cls: q.cls, id: q.id, cj: q.id >= 0 ? feat(q.id)[5] : "" });
      path.cost = best;
      return path.reverse();
    }
    // h の全体が 1 つの語か(いろいろ・とうとう・それぞれ)→ その語の一覧
    function whole(h) {
      const out = (words.get(h) || []).map((q) => ({ m: q.m, id: -2 }));
      const rec = (p, node, m) => {
        for (const [k, t] of edges(h, p, 0)) {
          const nd = walk(node, t);
          if (nd < 0) continue;
          if (p + k < h.length) { rec(p + k, nd, m + t); continue; }
          const leaf = trie.traverse(nd, 0), base = leaf >= 0 ? trie.bc.getBase(leaf) : 1;
          if (base <= 0) for (const id of tid.target_map[-base - 1]) if (!ban(+id)) out.push({ m: m + t, id: +id });
        }
      };
      rec(0, 0, "");
      return out;
    }
    // 表記 w の、辞書にある読み(平仮名)
    const reads = (w) => { const v = trie.lookup(w), out = new Set(); for (const id of (v >= 0 && tid.target_map[v]) || []) { const r = SK.kataToHira(feat(+id)[8] || ""); if (/^[ぁ-ゖー]+$/.test(r)) out.add(r); } return out; };
    // 仮名がみな片仮名の文(サウイフモノニワタシハナリタイ・之ヲ行フ)は、平仮名にして読み、片仮名に戻す。助詞の ヲ があるか、旧仮名の綴りがあって助詞・助動詞が読めた時だけ
    function allKata(h) {
      const wo = /[ァ-ヺー一-鿿々]ヲ/.test(h);
      if (/[ぁ-ゖァィゥェォッャュョ]/.test(h) || (h.match(/[ァ-ヺ]/g) || []).length < (wo ? 3 : 6) || KATA_KEEP.test(h)) return null;
      if (!wo && (h.includes("ー") || !OLD_LINE.test(h) || h.match(/[ァ-ヺ]+/g).some((w) => w.length > 2 && idsAt(w).length))) return null;
      let s = h;
      for (const [old, m] of T) if (old.length > 2 && old.length === m.length) s = s.replaceAll(old, m);                    // ラヂオヲ聴ク
      const x = post(lattice(kataToHira(s), [], 0)), words = x.filter((q) => q.id >= 0 && /^助(詞|動詞)$/.test(feat(q.id)[1])).length;
      if (!(wo ? words : words > (/[ヰヱ]/.test(h) ? 0 : 1) && !x.some((q) => q.id === -1 && /[ぁ-ゖ]{2}/.test(q.h)))) return null;
      let at = 0;
      for (let i = 1; i < x.length; i++) if (x[i].h[0] === "づ" && x[i - 1].h.endsWith("出")) x[i].m = "づ" + x[i].m.slice(1);      // 日出ヅル(平仮名の文では okurigana が残す)
      return x.map((q) => { const o = h.substr(at, q.h.length); at += q.h.length; return { ...q, h: o, m: [...q.m].map((c, k) => (q.h.length === q.m.length && o[k] === q.h[k] ? c : hiraToKata(c))).join("") }; });
    }
    let heavy = null;                          // 今の文と見た時に足す重さ (元の字, 今の字) → 数
    // もう今の仮名遣いの文(まちがって入れた文・新旧の混ざった文)では、読み替えを重くして、もう一度読む。今の綴りでしか書かない語(という・ように・だろう)が、
    //   旧仮名の語より多ければ今の文。小さい仮名(っゃゅょ)を使う文では、大きい つやゆよ は大きいまま読む
    function mood(path) {
      let now = 0, old = 0, small = 0, large = 0, sure = 0;                              // sure = 答へ・思ふ。今の文には無い
      for (let i = 0; i < path.length; i++) {
        const q = path[i];
        for (const c of q.h) if ("っゃゅょ".includes(c)) small++;
        if (q.h !== q.m && big(q.h) === big(q.m)) large++;
        if (q.id < 0 && q.id !== -3 || !HIRA.test(q.m)) continue;
        const b = big(q.h), m = big(q.m), t = q.id >= 0 ? histOf(q.id) : b, nx = path[i + 1] ? path[i + 1].h : "";
        if (/[ゐゑ]/.test(q.h) || (b !== m && t === b)) { old++; if (/[一-鿿][ひふへ]/.test(q.h)) sure++; }
        else if (b === m && t !== m && !(q.m === "い" && isKanji((path[i - 1] || q).h.slice(-1))) && !/^(そも|めそ|のそ|こう|じゃあ|ちゃう|ましょ|向う)$/.test(q.m) && !(m.endsWith("う") && /^[てたつ]/.test(nx))) now++;    // 行うて は旧仮名でも同じ
      }
      return [now > old + large || (small > large && (sure ? now > old : now >= old) && now > 0), small > large];
    }
    function read(s) {
      const K = katakana(s), go = () => { let at = 0; return s.split(/(?<=[。」])/).filter(Boolean).flatMap((h) => { at += h.length; return allKata(h) || lattice(h, K, at - h.length); }); };
      const path = go(), [now, small] = mood(path);
      if (!now && !small) return path;
      heavy = (h, m) => (now && big(h) !== big(m) ? P.now : 0) + (small && h !== m && big(h) === big(m) ? P.small : 0);
      const again = go();
      again.now = now; again.small = small;
      heavy = null;
      return again;
    }
    return { feat, verb, whole, reads, read, lattice: (h, cut, one) => lattice(h, [], 0, cut, one) };
  }

  // ---- 小さい仮名などの、前後の字で決まる物 --------------------------------------------------------
  // [元の字の並び, 当たった所の何字目を, 何にするか]。その字がまだ元のままの時も、別の字にしてしまった時も、その字に直す
  const AROUND = [
    [/[つっツッ仰]しや(?=[るらりれいつっ])/g, 2, "ゃ"],                                            // 仰しやる・いらつしやる
    [/[」』）)”]つ(?=て(?![をもが])|たら)/g, 1, "っ"], [/^つ(?=て(?:言|云|い[ふつはひ]|こと|感じ))/g, 0, "っ"],                  // 「行く」つて言ふ(つてを頼る は 伝手)
    [/にかほ(?=市)|かほ(?=く市)/g, -1, "ほ"], [/ぬまづ/g, 2, "づ"], [/あづみ(?=の)/g, 1, "づ"],                         // 今も仮名でこう書く市の名と、沼津・安曇野
    [/りや(?=しな|しま)/g, 1, "ゃ"],                                                            // ありやしない
    [/[^一二三四五六七八九十]つ(?=しや[いるられつっ]|(?:(?<!ぱつ)ぱ|(?<!ぴつ)ぴ|(?<!ぷつ)ぷ|(?<!ぺつ)ぺ|(?<!ぽつ)ぽ))(?<!(?:ひと|ふた|みっ|よっ|いく)つ)/g, 1, "っ"],              // のつぺらぽう(ぽつぽつ は つ)
    [/[見みも]つ(?=とも[なね])/g, 1, "っ"],
    [/(?:[あかがさざただなはばぱまやらわ]あ|[いきぎしじちにひびぴみり]い|[うくぐすずつぬふぶむゆる]う|[えけげせぜてでねへべぺめれ]え|[おこごそぞとどのほぼぽもよろ]お)つ(?=[！？!?」])/g, -1, "っ"],      // うわああつ！
    [/すつ(?=[げご][ーえい])/g, 1, "っ"], [/ひつ(?=そと)/g, 1, "っ"],
    [/をかへ(?=$|[。、」』　])|[ひいし]かへ(?=どき|時)/g, -1, "え"], [/(?:[うわ][あぁ]+|[きぎ]や|ふふ|はは|ほほ|へへ|ひひ)つ(?=[、。」！？!?…])/g, -1, "っ"], [/(?<=「)[きぎ]や(?=つ[。！!」…])/g, -1, "ゃ"], [/(?:^|[「『])くつ(?=…)/g, -1, "っ"],
    [/[恥耻怖怯閉]ぢ/g, 1, "じ"],
    [/(?:^|[、。「『　はも])やつ(?=と)/g, -1, "っ"],                                                 // やつとのところで
    [/(?:[はほぷぐむじぢぬすぞさどぽぱざふそ]|(?<![りつ一-鿿])ず|ぴ[くたか]|ど[きう]|ぷ[いう]|[わさかはき]あ|[すずごぼふ]う|のく|ちら|にや|ひそ|ひら|すき|くる|ふら|さら|きら|がら|ころ|ぽろ|ぽき|ぱち|ぱら|ちく|むか|どか|ばた|ぱた|びく|ぎく|むく|ひやり?)つ(?<!\1(..)|あいさつ|おはつ)(?=と(?![もめまに]))/g, -1, "っ"],      // どきつとする
    [/[可好善良宜能佳無]かつ(?=た)/g, 2, "っ"],
    [/(?:[らかたなさまばが]うつ|ないつ|らしつ)(?=た(?:つて|ら|り))/g, -1, "っ"],                  // 帰らうつたつて・居らしつたつて
    [/たつ(?=け[のな、。」？])|もつ(?=けの幸)/g, 1, "っ"],
    [/よつ(?=かか[るらりれつっ])|でつ(?=け[えー])/g, 1, "っ"],                                            // よつかかる・でつけえ
    [/(?:(?:[^っつ]|[なま]つ)て|まだ|ばかり|[はがをもに頃時]|——|―)やつ(?=と(?![はもがをにめ]))|やつ(?=との(?:こと|事|思))/g, -1, "っ"],       // まだやつと・やつとの事で(うちの やつとは、は 奴)
    [/だからつ(?=て)|[いただるんぬ]からつ(?=て(?![をがも]))|でもつ(?=て(?![をがも]))|[一-鿿]らつ(?=[たて])|できつ(?=と(?![かこりめ]))|どつ(?=せ[。、]|せえ)|矢つ(?=張)|父つ(?=[あァぁ])|[りきけせえべめ]つ(?=放)|(?:江戸|ひよ|根|売れ)つ(?=子)|くつ(?=付|つ[いかきくけ])|ひつ(?=[張掻込])|れつ(?=ち[まやゃ])|ぽつ(?=ち)|年とつ(?=[てた])/g, -1, "っ"],
    [/(?:でし|(?<!い|ばし|さり)まし)よ(?=[、。！？」　]|$)/g, -1, "ょ"], [/(?:い|ばし|さり)ましよ(?=[、。！？」　]|$)/g, -1, "よ"],               // 行きましよ。いらつしやい|まし|よ・遊ばし|まし|よ
    [/(?<=[^あ、。])たまひ(?=[しぬきけてたつ、。」]|$)/g, 2, "い"], [/(?<=[^あ、。])たまは(?=[ずざねむれ])/g, 2, "わ"], [/(?<=[^あ、。])たまへ(?=[りるばど])/g, 2, "え"],      // 帰りたまひぬ
    [/(?<=[とも])いは(?=る[るゝ]|れ[るたし])|ともいは(?=ず(?:[、。人]|$))/g, -1, "わ"], [/しづ(?=け[きしく]|も[るり])/g, 1, "ず"],
    [/(?:[くら]|とかい)は(?=う(?:と(?:[すし思]|も)|ものなら))/g, -1, "お"], [/[一-鿿]むや(?=う[なにだで])/g, -1, "よ"], [/な(?=うござ)/g, 0, "の"], [/あふ(?=の(?:け|いて))/g, 1, "お"],      // つくらはうとする・誦むやうな・危なうございます
    [/小づ(?=か[いひ])|(?:口|くち)づ(?=け)|名づ(?=[くけか])|(?<![一-鿿])本づ(?=[くいかけき])/g, -1, "づ"], [/[一-鿿]ぢ(?=か[いくけ])|[間手身]ぢ(?=か[にな])/g, 1, "ぢ"],      // 名づくる・百ぢかく
    [/有つ(?=[^てたち])/g, 1, "つ"], [/(?<=つ[一-鿿]{1,2}[ぁ-ゖ]{0,2})つ(?=し[つてた])/g, 0, "つ"],                                // 見えつ隠れつして
    [/緩つ(?=くり)/g, 1, "っ"], [/[もおぶ]つ(?=たて[てた])/g, 1, "っ"],
    [/[りきひみけれせえしちにびぎ]つ(?=こ(?:な[いくか]|あり|ねえ))/g, 1, "っ"],                 // 行きつこない
    [/[にしちき]や(?=あ[、。　])|にや(?=あ(?!ら))/g, 1, "ゃ"],
    [/しや(?=がて)/g, 1, "や"], [/[ど何斯か]うしや(?=う)/g, 3, "よ"], [/しや(?=う[がも](?:な[いくか]|無|ね))/g, 1, "よ"],      // どうしやう・しやうがない は しよう
    [/(?:[打持立待]ち|[有在取成切振]り|[行書聞置無]き|[読飲積]み|なき|やり|[つまかお]わり|よろこび|[込飛])や(?=う)/g, -1, "よ"],                  // 打ちやう(打ちよう)・なきやう
    [/[了喫問云言逢会遣貰買笑救誘疑願伺窺嫌拾拭舞酔養失償違追縫沿添襲]は(?=う(?:[とか、。」]|ぢや|じや|にも|では))/g, 1, "お"],      // 了はう(方 ではない)
    [/[さらかは]つ(?=せ[るい])/g, 1, "っ"],                                                     // 居さつせる
    [/ちつく(?=[なにでだ])/g, 1, "っ"],                                                         // ろまんちつく
    [/(?:^|[、。「『　にとをがは履駄]|(?<![撫奏愛茹な])で)つつ(?=[立伏走込]|かけ)/g, -1, "っ"],                       // つつ立つ(見つつ立つ は つつ)
    [/(?:^|[「『（、。…―─　！？])(?:[あえうおはへほふひげぎぐわ]|ちえ)つ(?=[、。」』！？…―─　]|と[^も])/g, -1, "っ"],
    [/(?:[一-鿿々](?<![一二三四五六七八九十])|[きぎだすぢ])つ(?=た(?![ふへはひうめび]|な[くいきけ])|て)/g, -1, "っ"],                                 // 群つた・嗜きだつた
    [/[きり]や(?=が[るつっられ]|ん[でだ])/g, 1, "や"],                                          // 吹きやんで・行きやがる
    [/しや(?=が[るつっら]|しな)/g, 1, "や"],                                                    // 何もしやしない
    [/(?:[一-鿿]|[ぁ-ゖ])(?<![をがはもにのとへやな])む(?=で(?!せ|す|し|あ|も|は|[。」！？]|$))/g, -1, "ん"], [/[飲読呑済住頼休沈込進組踏積包含恨悩望掴噛編染挟畳産悔歪停佇惜悲楽苦盗憎睨笑羞ば]む(?=だ(?!け|ら|ろ|と|つ|な|の[^はがをにでも]))/g, 1, "ん"],                  // 臥むで
  ];
  function smallKana(x) {
    const H = x.map((q) => q.h).join(""), at = [];
    x.forEach((q, i) => { for (let k = 0; k < q.h.length; k++) at.push([i, k]); });
    for (const [re, k, to] of AROUND) if (!x.small || !/[っゃゅょ]/.test(to)) for (const m of H.matchAll(re)) {
      const [i, j] = at[m.index + (k < 0 ? m[0].length - 1 : k)], q = x[i];
      if (q.h.length === q.m.length) q.m = q.m.slice(0, j) + to + q.m.slice(j + 1);
    }
    x.forEach((q, i) => {
      const nx = x[i + 1] ? x[i + 1].h : "", c = q.m.slice(-1);
      // 云はれう・建てう → 云わりょう・建ちょう(下一段・下二段に う の付いた形)
      if (nx === "う" && q.id >= 0 && /[一-鿿]/.test(q.h[0]) && /^(れ|け|て|め|べ|せ|げ|ね)$/.test(c) && E2YO[c] && /^(一段|五段)/.test(q.cj || "") && /^[とかがぞ、。」？！人]/.test(x[i + 2] ? x[i + 2].h : "")) q.m = q.m.slice(0, -1) + E2YO[c];
    });
  }

  // ---- 後の直し ------------------------------------------------------------------------------------
  // 送り仮名の表の活用の種類に合う字が続くか(横は|つて。香|を取る は 香を|る ではなく、露|はすつかり は 露は|す ではない)
  const NEXT = { "る": "らりるれろつ", "す": "さしすせそ", "く": "かきくけこい", "ぐ": "がぎぐげごい", "む": "まみむめも" };
  const follows = (s, h, cj) => !NEXT[cj] || ((NEXT[cj].includes(s[h.length] || "。") || (cj === "る" && /^[^をほ]っ[てた]/.test(s.slice(h.length - 1)))) && !/^は(す[つっぐこでべ]|し[だづばきんっ]|しつ(?!つ)|つ[いひづぎくま])/.test(s) && !(cj === "る" && /^はら[つっ]て/.test(s)));
  function post(x) {
    // 笑ひ声(ふふ・あはは・くははは・おほほ・へへへ・えへへぇ・あははつ)は、語中のハ行ではない
    {
      const t = x.map((q) => q.h).join("");
      for (const g of t.matchAll(/(?<![ぁ-ゖ])(?:[うお]?ふふ+|[あうくかふなたぶ]?はは+|おほほ+|[えう]?へへ+|い?ひひ+|ほほ+)[っつぁぇ]?(?![ぁ-ゖ])/g)) { let p = 0; const end = g.index + g[0].length; for (const q of x) { if (p >= g.index && p + q.h.length <= end) q.m = p + q.h.length === end ? q.h.replace(/つ$/, "っ") : q.h; p += q.h.length; } }
    }
    for (let i = 0; i + 1 < x.length; i++) {
      const a = x[i], b = x[i + 1];
      if (a.m === "つ" && a.h === "つ" && i && /^[てた]/.test(b.h) && !/^[ひふみよむやここの]$/.test(x[i - 1].h)) a.m = "っ";
      // 美しさへ・静かさへ と、便利さへの・豊かさへと の さ は、名詞を作る さ
      if (/^(たま|さ|.*給|呉れ給)$/.test(a.h) && b.h === "へ" && !(a.h === "さ" && i && ((/^形容詞/.test(x[i - 1].cj || "") && !/[くい]$/.test(x[i - 1].h)) || /^(?![何誰])[一-鿿].*か$/.test(x[i - 1].h) || /^(?:の(?!せ|[るっつび])|と(?:[向続繋流導至変傾進伸広移近誘]|つなが|ひろが))/.test(x.slice(i + 2, i + 4).map((q) => q.h).join(""))))) b.m = "え";
    }
    // どうせう・どうしやう は どうしよう(サ変の せう は、いつも しょう と読めてしまう)
    x.forEach((q, i) => { if (/^どう(?:せ|しや|しよ)う/.test(q.h) || (i && x[i - 1].h === "どう" && /^(?:せ|しや|しよ)う/.test(q.h))) q.m = q.m.replace("しょう", "しよう"); });
    if (!x.now && !x.small) smallKana(x);
    // 辞書に無い動詞の送り仮名(啣へる・顫へる)は、送り仮名の表(SK.OKURI)を逆に引く
    const hs = x.map((q) => q.h).join("");
    for (let i = 0, p = 0; i + 1 < x.length; i++) {
      const w = x[i].h;
      p += w.length;
      if (!isKanji(w[w.length - 1]) || x[i + 1].h.startsWith("ひと")) continue;               // 日本語|ひとつ は 語|ひ(語らひ)ではない
      let hit = null;
      for (let n = Math.min(3, w.length); n >= 1 && !hit; n--) {
        const k = w.slice(-n), t = Object.prototype.hasOwnProperty.call(SK.OKURI, k) ? SK.OKURI[k] : null;
        if (!t) continue;
        for (const [m, h, cj] of t) if (h && h.length === m.length && hs.startsWith(h, p) && !(k === "出" && h === "は") && (!hit || h.length > hit[1].length) && follows(hs.slice(p), h, cj)) hit = [m, h, cj];
        if (!hit) for (const [m, h, cj] of t) if (cj === "う" && hs.startsWith(h, p) && /^[はひふへ]/.test(hs[p + h.length] || "")) {
          const c = hs[p + h.length];
          if (c === "は" && (!/[れなずせぬ]/.test(hs[p + h.length + 1] || "") || /^はな(?:かなか|[^いくかけきん])/.test(hs.slice(p + h.length)))) continue;      // 敵は|なかなか・使は|なほ
          if (/^はな[いくかけ]/.test(hs.slice(p)) && (/[損害]$/.test(k) || /[ろ所処いるたのな]敵$/.test(hs.slice(0, p)))) continue;      // 損は|ない・向かうところ敵は|なかった
          hit = [m + HA[c], h + c];
        }
      }
      if (!hit || /^(?:ひろ[いくさ]|ひたすら)/.test(hs.slice(p)) || (w.endsWith("息") && /^ふ[かきく]/.test(hs.slice(p)))) continue;      // 一番|ひろい・場合|ひたすら・息|ふく
      // 勿論|ふと・結構|ひどい(論ふ・構ふ ではない)。工合|ひとつ(頃合|ひな は 頃合い|な、見合|ひける は 見合い|ける)
      if (w.length > 1 && (/(?:.論|結構)$/.test(w) || (/^ひ(?![けし])/.test(hit[1] + hs[p + 1]) && x[i + 1].id !== -1 && x[i + 1].h.length > hit[1].length + /[なのをにがはもで]/.test(hs[p + hit[1].length] || "")))) continue;
      // 通常とは・日常とは(常とはに は残す)・向かうところ敵はない・後へたふれる
      if ((hit[1] === "とは" && !(w.length === 1 && /^とは[にの]/.test(hs.slice(p)))) || (hit[1] === "はない" && /[ろ所処いるたのな]敵$/.test(hs.slice(0, p))) || (hit[1] === "へ" && /[後縦昔]$/.test(w))) continue;
      const sure = (w.length === 1 || w.endsWith("廻")) && (/[るす]/.test(hit[2]) || (hit[2] === "a" && /[いくかけさ]/.test(hs[p + 1] || "")) || (w === "古" && /^へ[のはもをにとよ、。]/.test(hs.slice(p))));      // 横は|る・見廻は|す・怖は|い・古へ|の
      if (/^[はへ]/.test(hit[1]) && !sure && !(w.length === 1 && (hit[1].length > 1 || (hit[1] === "へ" ? /^[てたるれずばぬ]/ : /^[れなずせしぬ]/).test(hs[p + 1] || "")))) continue;
      if (hit[1] === "を" && !/^(?:[るらりれろすさしせそっえ]|つ[てた](?![えへわはう]))/.test(hs.slice(p + 1)) || hit[1] === "ほ" && /^(?:[どとんぼ]|つ(?![てた]))/.test(hs.slice(p + 1))) continue;         // 塗香をとり・香をつける・正直ほど・正直ほつと
      const end = p + hit[1].length;
      for (let j = i + 1, q = p; j < x.length && q < end; q += x[j].h.length, j++) if (x[j].h.length === x[j].m.length) {
        const c = [...x[j].m];
        for (let k = 0; k < c.length && q + k < end; k++) c[k] = hit[0][q + k - p];
        x[j].m = c.join("");
      }
    }
    return x;
  }

  // 送り仮名としてしか は行の仮名が続かない漢字(云は・合ひ・貰ふ・違へ)。助詞や別の語が続くことは、まず無い
  const STEM = "云謂貰買払拂洗吸拾救縫追失養雇傭奪迷酔笑思違喰逢遇遭誘嫌匂嗤肯合拘狙扱繕掬攫顫啖慄匐咥啣銜拵誂做扣塞戯圧協擁給候";
  // 動詞の未然形・連用形・仮定形にだけ付く語。助詞の は・へ の後には来ない
  const TAIL = /^(ず|ぬ|ね|ん|ざる|ざり|た|たら|たり|て|ば|ど|ども|ながら|つつ|ます|まし|ませ|れ|れる|られ|られる|るる|るれ|せ|せる|させ|させる|しむ|しむる|しめ)$/;
  // 〜はしい の形容詞の漢字(痛はしい・相応はしい)
  const HASHII = /[痛饒憂疑呪煩嘆歎忌厭紛匂応慕願麗美芳詳精委細険嶮汚穢狂忙労香馨合適]/;

  // 語の切れ目によらず、字の並びで決まる物: [並び, 直す字の位置, 今の字]
  const CHARS = [
    [/(?<=[拵製捏])らへ|(?<=圧)さへ|(?<=行)くへ/g, 1, "え"], [/ごしらへ/g, 3, "え"], [/(?<=ごつた|問ひ)かへ(?=[しすさ])/g, 1, "え"],
    [/(?<=教)へ(?=給|られ|て|方|込|子)|(?<=[云言聞語申引受]り?伝)へ|(?<=[ぁ-ゖ]玉)へ(?=[り、。ばる]|と[て言云])/g, 0, "え"],      // 玉へ = 給へ
    [/(?<=とても|なかなか|なんて|大人|ちゃん|ちやん|[ァ-ヺー]な?|[ぐく]ら[いゐ]|しい|小さい|[赤白黒青丸若幼]い)かはい(?=い(?!加減|として)|く[てなはもつ]|かつ|さう|らし)|(?<=[ぁ-ゖ][たるて])かはい(?=い[お一-鿿ァ-ヺ])/g, 1, "わ"],       // とてもかはいい(どちらか|はいい は除く)
    [/(?<=着せ|入れ|付け|取り|塗り|張り|貼り|並べ|組み|置き|書き|切り|乗り|積み|詰め|模様|衣|きせ|とり|つけ)[かが]へ(?=[のをがはにもで、。」人る]|$)/g, 1, "え"], [/おこたへ(?=し[たてまな]|す[るれ]|下さ|ください|いた[しだ]|でき)/g, 3, "え"], [/(?<=卵|玉子|たまご|(?<![一-鿿お])袋)とぢ/g, 1, "じ"], [/(?<=(?<![一-鿿お御])伴)は(?=な[いくけか]|[ずぬれせ])/g, 0, "わ"],
    [/(?<=扱)かひ/g, 1, "い"], [/(?<=扱)かふ/g, 1, "う"], [/(?<=居ず)まひ/g, 1, "い"], [/(?<=[ぁ-ゖ]玉)ひ(?=[しきてつけたな])/g, 0, "い"],
    [/(?<=呼|(?<![一-鿿々])味)は(?=[つっ][てた]|せら|ひ(?![どとろっつ]))|(?<=現)は(?=るる|れ)|(?<=(?<![一-鿿々])[露現顕])は(?=に(?![はぬひほ])|な(?![いかくけほっど]))|(?<=居合|振り?舞)は(?=せ[るて])|(?<=疑が)は(?=[しれるつっ])/g, 0, "わ"],
    [/(?<=(?<![一-鿿])[能振])は(?=ず(?![つっゐい])|ざ(?!つ))|(?<=(?<![一-鿿])[言問云])は(?=む(?!づ)|つし)/g, 0, "わ"],
    [/(?<=[壁窓額戸波打岸水手川床枕襖縁椽軒橋塀垣山瀬生髪隅門口])ぎは(?=[にをがのでへもと、。]|から|まで)|ざはり/g, 1, "わ"],                                     // 壁ぎは・手ざはり
    [/(?<=[右左両内外裏表縁上下前後窓東西南北片向]|むかう)がは(?=[にをがのはもへ、。]|から|まで)|(?<![ぁ-ゖ一-鿿ァ-ヺー」』）])とはの/g, 1, "わ"],                  // 縁がは・とはの泉
    [/(?<![ぁ-ゖァ-ヺ一-鿿々…\w])をを/g, 0, "お"], [/(?<![ぁ-ゖァ-ヺ一-鿿々…\w])をを/g, 1, "お"],                                                                        // 「をを、寒い」
    [/[恥羞怯撫万閉攀慚愧慙耻捩愛怖綴]づ|訪づ(?=[ねれ])/g, 1, "ず"], [/(?<=稲)づま/g, 0, "ず"], [/(?<=行き)づまつ/g, 2, "っ"],
  ];

  // 漢字の語に続く は・ひ・ふ・へ などが、助詞や別の語に読まれた所を、前後の語から見て直す。R は Reader
  function okurigana(x, R) {
    const at = [], hs = x.map((q) => q.h).join(""), NONE = ["", "", "", "", "", "", "", ""], F = (q) => q && q.id >= 0 ? R.feat(q.id) : NONE;
    x.forEach((q) => { for (let k = 0; k < q.h.length; k++) at.push(q.h.length === q.m.length ? [q, k] : null); });
    const now = (p) => at[p] && at[p][0].m[at[p][1]];
    const put = (p, c) => { if (at[p]) { const [q, k] = at[p]; q.m = q.m.slice(0, k) + c + q.m.slice(k + 1); } };
    const wa = (k) => STEM.includes(k) || k === "味" || R.verb(k + "う", /^五段・ワ行/);                                                        // 云う
    const he = (k) => k === "伝" || k === "口答" || ((SK.VSTEM[k + "える"] || "").endsWith("へ") && !R.verb(k + "う", /^五段/));                // 考える(歌える は除く)
    for (let i = 1, p = 0; i < x.length; i++) {
      const a = x[i - 1], b = x[i], n = x[i + 1], z = x[i - 2], fa = F(a), fn = F(n), fz = F(z), zh = z ? z.h : "", nh = n ? n.h : "", c0 = b.h[0], K = a.h[a.h.length - 1], kan = isKanji(K);
      p += a.h.length;                                                                                                                          // b の始まり
      const rest = hs.slice(p, p + 6);

      // 直し過ぎを戻す
      if (b.h === "はう" && b.m === "ほう" && /^(名詞|接頭詞|)$/.test(fa[1]) && !/[両此其何先]$/.test(a.h)) {                                   // 逆|はう は おう、代助|はう|んと は そのまま
        if (kan && a.h.length === 1 && (wa(K) || a.id === -1 || /[了逆対損]/.test(K))) b.m = "おう";
        else if (/^はう(うん|ん|き|しろ|そ(?!う)|つ|な|れ|ま|ち|へ|け|ご[かい]|す|た|る)/.test(hs.slice(p, p + 5))) b.m = b.h;
      }
      if (c0 === "づ" && b.m !== b.h && (K === "出" || (/^づれ/.test(b.h) && fa[1] === "名詞" && !/[外端崩訪音何孰]$/.test(a.h)))) { b.m = "づ" + b.m.slice(1); continue; }      // 出|づる・三人|づれ は今も づ
      if (kan && ((b.h === "くは" && b.m === "くわ") || (/^はふ(?:[らりるつ]|れ(?!い))/.test(b.h) && /^ほう/.test(b.m) && b.h.length === b.m.length))) { b.m = b.h; continue; }      // 巧|くは・雨|はふる
      if (/^[損害会歌問願舞]は$/.test(b.h) && /^な[いくかけ]/.test(nh) && (/[損害]/.test(b.h) || fa[1] === "連体詞")) { b.m = b.h; continue; }      // 損は|ない・この|歌は|ない

      // 動詞の活用で決まる物
      if (/^(向か|むか)[うふ]$/.test(b.h) && /かう$/.test(b.m) && a.h === "の" && /^(から|に|で|を|へ|が|は|の|側|岸|も|、|。)/.test(nh)) { b.m = b.m.replace("かう", "こう"); continue; }      // 壁の|向かう|から
      if (b.h === "を" && ((/^つ[てた]$/.test(nh) && !kan) || (/^られる?$/.test(nh) && fn[2] === "接尾"))) { put(p, "お"); continue; }            // どうして|を|られる
      if (fa[5] === "五段・マ行" && fa[6] === "基本形" && (b.h === "で" || (/^だ[らり]?$/.test(b.h) && !/^だ(?:[けろの]|ら[うふ])/.test(rest))) &&
          !/^で(す|し[たょよ]|は[なあじ無]|も[な無あ]|き|[ながご]|あ[らろ]|[。！？!?」』]|$)/.test(rest)) { put(p - 1, "ん"); continue; }                  // 掴む|で(方言の 飲むで。 は除く)
      if (b.m[0] !== c0 || !HA[c0]) continue;
      if (fa[6] === "未然ウ接続" && c0 === "ふ") { put(p, "う"); if (/[住棲]も$/.test(a.m)) put(p - 1, "ま"); continue; }                        // 買は|ふ・向は|ふと。棲まふ は 棲まう
      const alone = b.h.length === 1;
      if (b.h === "へ" && a.h === "か" && (fz[1] === "動詞" || fz[2] === "サ変接続" || /[問折]$/.test(zh)) &&
          (/^へ(し[てたな、]|し$|す|さ[せなず]|せ)/.test(rest) || /^(ながら|て|た)$/.test(nh))) { put(p, "え"); continue; }                       // 見|か|へ|して・着|か|へ|ながら
      if (b.h === "へ" && !kan && /^(ちゃ|じゃ|ね)$/.test(a.m) && /^へ(と[云言い]|[、。！？」…])/.test(rest)) { put(p, "え"); continue; }         // 売つちや|へ・分らね|へ
      // 言い切りの形に続く は は、文の終わりなら終助詞(事だ|は。・行かぬ|は、)
      if (b.h === "は" && a.m === "じゃ" && zh !== "から" &&
          (/^は(?:[。！？!?」』…]|[なの]う|と[、云言])/.test(rest) || (rest[1] === "、" && /^(ぢや|じゃ|ぬ|です|ます|まする|だ|ない|無い|好い|いい|よい)$/.test(a.h)))) { put(p, "わ"); continue; }

      // 漢字に続く送り仮名
      if (!kan) continue;
      if (a.h === "玉" && fz[1] === "動詞" && fz[6] === "連用形" && (c0 !== "は" || nh === "ず")) { put(p, HA[c0]); continue; }                  // 住み|玉|ひ = 給ひ
      if (b.h === "はず" && fa[1] === "名詞" && wa(K)) { put(p, "わ"); continue; }                                                              // 一日会|はず
      const one = a.h.length === 1 && !(fa[2] === "接尾" && isKanji(hs[p - 2] || "")), rare = a.id === -1 && !/[扨偖其此]/.test(K);            // 漢字 1 字の語 / 辞書に無い漢字
      const suru = fa[2] === "サ変接続", tail = TAIL.test(nh) && (!/^(名詞|感動詞)/.test(fn[1]) || /^ざ/.test(nh)), w1 = one && wa(K);
      const stem = STEM.includes(K) && hs[p - 2] !== "所" && (one || rare || (suru && /^ざ[るり]/.test(nh)));
      let ok = false;
      if (b.h === "へ") {
        ok = stem || ((one ? K !== "代" && !(K === "事" && !/^[てたるれらずぬんばよまむしつ、奉]/.test(nh)) : a.h.length > 1) && he(a.h)) || (one && K === "関" && nh === "ない") ||      // 云|へ・考|へ(失つた|事|への は助詞)
          (tail && (rare || w1 || wa(a.h) || (suru && nh !== "ど") || /^(ず|ぬ|られ|られる)$/.test(nh))) ||                                       // 顫|へ|ながら
          (nh === "り" && one && (wa(K) || he(K))) || (/^[にがを]$/.test(nh) && !/^へに[こやたっつ]/.test(rest) && !/^へを[さどりつかめしは]/.test(rest));                          // 誓|へ|り・顫|へ|が(へ の後に が・を は来ない)
      } else if (c0 === "へ") ok = /^へ[るれりた]/.test(b.h) && (stem || rare || w1 || (one && he(K)) || wa(a.h) || suru);                       // 云|へる
      else if (c0 === "は") {
        ok = (HASHII.test(K) && /^は(しい(?![てたらるん])|しく(?![じし])|しき(?![りいた])|しげ(?![るみ])|しさ|しか[つっ]|しけれ|しう)/.test(rest)) ||  // 痛|はしい(彼|は|しくじる は除く)
          (alone && tail && !(K === "恋" && /^せ/.test(nh)) && !(rare && nh === "ん" && /^はん[がはにをのと、。]/.test(rest)) && (rare || stem || w1) && !(K === "味" && /^はせ[ずぬん]/.test(rest))) ||                                             // 肯|は|ぬ
          (alone && (stem || (one && K === "関") || (K === "敵" && /^[はもて]$/.test(zh))) && /^は(な(?:[いくけ]|か[つっらろ])|し(?:[てたつむ、]|ま[すしせ]|な(?!い|か|く|け|が))|す[るれ]|[ばずぬねんせりれ]|る[るれ])/.test(rest)) ||      // 云|は|ない
          (/^は([ずぬねんれせさるりつむ]|せる)$/.test(b.h) && (stem || rare || w1 || (one && /[関係坐承呼]/.test(K)) || (suru && /^は[れせる]/.test(b.h))));      // 関|はず・追放|はれ
      } else if (c0 === "ひ") {
        ok = alone ? !/[一二三四五六七八九十百千]/.test(K) && !/^ひ[げら]/.test(rest) && (rest[1] !== "た" || wa(K) || stem || rare)               // 類|ひ・匐|ひ|出す
          : !/^ひ[とろ]/.test(b.h) && ((one && (stem || K === "関")) || ((rare || w1 || (one && /[類香禍病]/.test(K))) && /^ひ([もでしたてつけさま]|たる)$/.test(b.h)));      // 類|ひも
      } else if (c0 === "ふ") {
        ok = (alone && (wa(K) || rare || !/^ふ[かがだ]/.test(rest))) || (suru && b.h === "ふて") || (b.h === "ふこ" && (rare || w1)) || stem || K === "関" ||                                      // 嗤|ふ・関|ふこ|と
          (/^ふ[るれ]/.test(b.h) && one && (he(K) || /[用強憂]/.test(K)));                                                                      // 答|ふれ|ば
      }
      if (ok) put(p, HA[c0]);
    }
    for (const [re, k, c] of CHARS) for (const m of hs.matchAll(re)) if (now(m.index + k) === hs[m.index + k]) put(m.index + k, c);
    return x;
  }

  // ---- 変体仮名・合略仮名・踊り字を開く ------------------------------------------------------------
  // 解析器はどれも読めないので、引く前にふつうの仮名にする。元の字は cells に残し、終わり(close)で h に戻す
  const VOICED = {}, PLAIN = {}, HANDAKU = {};
  [..."かきくけこさしすせそたちつてとはひふへほ"].forEach((c, k) => { const d = "がぎぐげござじずぜぞだぢづでどばびぶべぼ"[k], kata = (x) => String.fromCharCode(x.charCodeAt(0) + 0x60); VOICED[c] = d; PLAIN[d] = c; VOICED[kata(c)] = kata(d); PLAIN[kata(d)] = kata(c); });
  [..."はひふへほハヒフヘホ"].forEach((c, k) => { HANDAKU[c] = "ぱぴぷぺぽパピプペポ"[k]; });
  // 変体仮名は U+1B002 から五十音の順に並ぶ(仮名と、その字の数)。終わりの二つ(𛄝𛄞)は ん・む・も に使い、ふつうは ん。合略仮名 𛄣𛄤 は Unicode 18
  const SIGN = new Map([["𛀀", "エ"], ["𛀁", "え"], ["\u{1B11F}", "う"], ["\u{1B120}", "イ"], ["\u{1B121}", "エ"], ["\u{1B122}", "ウ"], ["ゟ", "より"], ["ヿ", "コト"], ["\u{1B123}", "こと"], ["\u{1B124}", "トキ"], ["\u{2A708}", "トモ"]]);
  {
    let at = 0x1B002;
    for (const [, k, n] of "あ4い4う5え5お3か12き8く7け6こ4さ8し6す8せ5そ7た4ち7つ5て9と7な9に8ぬ3ね7の5は11ひ7ふ3へ7ほ8ま7み7む4め3も6や6ゆ4よ6ら4り7る6れ4ろ6わ5ゐ5ゑ4を7ん2".matchAll(/(\D)(\d+)/g)) for (let i = 0; i < +n; i++) SIGN.set(String.fromCodePoint(at++), k);
  }
  const ODD = /[ゝゞヽヾ〻〱〲〵＼ゟヿ\u3099\u309A\u{2A708}\u{1B000}-\u{1B124}]|[ぁ-ゖ]々々/u;
  // 1 = くの字点(濁らない)、2 = 濁るくの字点、3・4 = 字と濁点
  const ATOM = /(〳〵|〱|／＼|(?<=[ぁ-ゖゝゞ])々{2,})|(〴〵|〳[゛\u3099]〵|〲|／[″゛゙〃]＼)|([ぁ-んァ-ヶ])([\u3099\u309A])|([\u{1B000}-\u{1B122}])([\u3099\u309A゛゜]?)|[^]/gu;
  const BREAK = /[^ぁ-ゖァ-ヺー一-鿿㐀-䶿々〆ヶ]/;

  // ゝゞヽヾ〻 の 1 字。a = 前の字、next = 後ろの字。決まらなければ null
  function single(ch, a, next) {
    if (isKanji(a)) {
      if (ch === "〻") return "々";
      if (ch !== "ゝ" && ch !== "ヽ") return null;
      if (/[斯掛懸描画畫書]/.test(a) && /[るられりろつっしせさん]/.test(next)) return "か";          // 斯ゝる・掛ゝつて・書ゝした: 漢字の読みの終わりを繰り返す
      if (/[出宛]/.test(a) && !/[、。]/.test(next)) return "て";
      return /[各愈益稍屡屢時唯只略好却昨人国國夫其偶度段様樣種色]/.test(a) ? "々" : null;                    // 二の字点(〻)の代わり
    }
    if (!/[ぁ-ゖァ-ヺ]/.test(a) || /[ゃゅょぁぃぅぇぉャュョァィゥェォ]/.test(a)) return null;
    if (ch === "ゞ" || ch === "ヾ") return VOICED[a] || a;
    if (a === "ぢ" || a === "べ" || ({ "だ": /[つっけをこ子]/, "で": /[すしせ]/, "じ": /[いつっ]/, "ぐ": /[つっと]/ }[a] || /^$/).test(next || "。") || (a === "ば" && !/[るらりれつっ]/.test(next))) return a;        // ぢゝい・べゝ・ばゝあ・飲んだゝけ・お出でゝす。呼ばゝる・うばゝれ は は
    return PLAIN[a] || a;                                                                               // 濁った字の後の ゝ は清音: などゝ(などと)・一つづゝ
  }

  // 途中で切ると別の語(やり・くり・ぼん)の二つ重ねに読める擬音・呼びかけ。いつも全体を繰り返す
  const WHOLE = /((?:に[やよ]|[のもぼ]そ|[こごび]く|[しちひび]く|ぶす|[ばがど]さ|ぽと|[ぽちぴ]か|すぱ|ひよこ|[つず]る|[ひきぎちに]よろ|こつ|さな)り|(?:ごほ|ぽか|[どざ]ぶ|どぼ|ごと|こと|ばた|ぽた|どし|こつ|ごつ|じやら|がちや)ん|お?[一-鿿々]{1,3}ちやん|(?:やめろ|おちつけ|落ちつけ|あつい|何だい|よいしよ|くはばら|わつしよい?|どつこいしよ|何うして))$/;
  const voice = (x) => (VOICED[x[0]] || x[0]) + x.slice(1);
  // くの字点が繰り返す所。P = 前の字(句の頭から)、next = 後ろの字、v = 濁る方の印(〴〵)。返り値 [繰り返す字数, 書き足す字]、決まらなければ null
  //   候補ごとに、その前で語を切った並びの費用をくらべる。二つ重ねが 1 つの語(いろいろ・それぞれ)なら、その語で読んだ費用。どちらも「前の部分 + 1 語」なので、長さが違ってもくらべられる
  function again(P, next, v, rd) {
    const n = P.length, kata = /[ァ-ヺー]+$/.exec(P), kan = /[一-鿿㐀-䶿々]+$/.exec(P);
    if (kata && /^[ァ-ン]$/.test(kata[0]) && /[ぁ-ゖ]/.test(P[n - 2] || "")) {                             // やア〳〵・へツ〳〵
      const r = again(P.slice(0, -1) + SK.kataToHira(kata[0]), next, false, rd);
      return r && [r[0], P.slice(n - r[0])];
    }
    if (kata) return kata[0].length > 1 && kata[0].length < 7 ? [kata[0].length, kata[0]] : null;
    if (kan && kan[0].length === 1) return [1, "々"];
    if (kan && n === 4 && kan[0].length === n && /^$|^[、。！？!?」』…]/.test(next)) return [n, P];              // 馬鹿野郎〳〵、
    const pos = (q) => (q.id >= 0 ? rd.feat(q.id) : ["", q.id === -2 ? "表" : "未知", "", ""]);
    const func = (f) => /^(助詞|助動詞)$/.test(f[1]) || /^(接尾|非自立)$/.test(f[2]), whole = rd.lattice(P).cost, shii = /^し[いくけかさ]/.test(next);
    if (P.endsWith("など")) return [2, "など"];
    const least = (WHOLE.exec(P) || [""])[0].length || (/[いきぎしじちびみりえけげせべめれひ]ます$/.test(P) ? 3 : 0);
    let best = null, gap = Infinity;
    for (let k = 2; k <= Math.min(n, 12); k++) {
      const X = P.slice(n - k), left = P[n - k - 1] || "", kana = /^[ぁ-ゖ]+$/.test(X), mora = X.replace(/[きぎしじちぢにひびぴみり][やゆよゃゅょ]/g, "x");
      // 〳〵 と書いても濁る語。つく〳〵ぼうし・「それ〳〵、」は濁らない
      const loose = (!left || /[をがもにはのとてで]/.test(left) || (isKanji(left) && X !== "さま")) && (/^(つく|しみ|こま|さま|ところ|ほの|かへす|つね|はる|ひえ)$/.test(X) ? !/^[ぼ法]/.test(next) : X === "それ" && /^[のにがをはも一-鿿]/.test(next));
      let Y = kana && (v || loose) ? voice(X) : X, path = null, one = false, c = 0;
      if (kana && k < 6 && !(left && /^(から|ない|なあ|まま|より|まで|らん)$/.test(X) && !(X === "から" && (left === "て" && next[0] === "と" || /[がもは]/.test(left) && /[にと]/.test(next[0]))))) {
        const ends = shii ? ["しい", ""] : v ? ["", next[0], next] : next[0] === "く" ? ["", "く"] : [""];              // たど〳〵しい・こと〴〵く・きり〴〵す
        const e = ends.find((e) => rd.whole(X + Y + e).length), same = v || shii ? ends.find((e) => rd.whole(X + X + e).length) : undefined;
        if (e === undefined && same !== undefined && !/^(ちり|かつ|くさ|てん)$/.test(X)) Y = X;                              // しぶ〴〵・つぶ〴〵・すが〴〵しい は、濁らない語しか無い
        if (/^(かず|くさ)$/.test(X)) { if (X === "かず") Y = X; one = true; c = rd.lattice(P.slice(0, n - k)).cost - whole - 6000; }        // 数々・種々
        else if (e !== undefined || Y === X && same !== undefined) {
          const w = X + Y + (e !== undefined ? e : same);
          one = true; path = rd.lattice(P.slice(0, n - k) + w, n - k, true);
          c = (path ? path.cost : rd.lattice(P.slice(0, n - k)).cost + 6000) - whole - (v || shii ? 14000 : 11000);
        }
      }
      if (!one) {
        if (!(path = rd.lattice(P, n - k))) continue;
        let p = 0, i = 0;
        while (p < n - k) p += path[i++].h.length;
        const before = i ? pos(path[i - 1]) : null, x = path.slice(i);
        c = path.cost - whole;
        if (/^(x|.)[つん].り$/.test(mora)) c -= mora[0] === "x" ? 10000 : 9000;                       // によつきり〳〵・ばつさり〳〵
        else {
          if (before && func(pos(x[0])) && !(isKanji(X[0]) && !isKanji(left))) c += 6000;
          if (before && before[1] === "接頭詞") c += 7000;
          if (before && before[2] === "数") c += 6000;
          x.slice(1).forEach((q, j) => { c += !func(pos(q)) ? (isKanji(x[j].h[x[j].h.length - 1]) && !isKanji(q.h[0]) ? 2500 : 4500) : /^[をがはにのも]$/.test(q.h) && j < x.length - 2 ? 4000 : 0; });
          if (kana && isKanji(left)) c += 2000;                                                     // 危かつた〳〵・働らかない〳〵
          if (kana && mora.length > 1) c -= mora.length === 2 ? 2500 + (v ? 8000 : 0) + (shii ? 6000 : 0) : /^(..り|.つ[しさ]|[おをほ]うい|がらん|[^のをはがにでもてへと].ん)$/.test(mora) ? 5000 : left && /^[のをはがにでもてへと]/.test(X) ? -2500 : 0;
          if (kana) c += mora.length < 2 ? 9000 : mora.length < 4 && /^[としす]/.test(next) ? -3000 : 0;
          if (X === "ない" && !/[がはもか]/.test(left)) c += 9000;
        }
      }
      if (/([左斯何]う[ぁ-ゖ]?|さやう|さぐり|[ばぱびぴぐくがむ][しち]やり)$/.test(P) && RegExp.$1.length > k) c += 20000;      // 左う〳〵・さやう〳〵・びしやり〳〵 を途中で切らない
      if (k < least) c += 20000;
      if (!best || c < best.c) { gap = best ? best.c - c : Infinity; best = { c, k, Y, two: kana && mora.length === 2 }; } else gap = Math.min(gap, c - best.c);
    }
    // どれも苦しく、差も無い所(まいにち〳〵)は、印のまま残す。助詞の後の 2 字(咽をぜい〳〵)は、辞書に無い擬音で、当たっている
    if (!best || (best.c > 4000 && gap < 1000 && !(best.two && /[をがもにはのでてと]/.test(P[n - best.k - 1] || "")))) return null;
    return [best.k, best.Y];
  }

  // 文 → { s: 開いた文, cells: [[元の字, 開いた字], …] }。開く物が無ければ null
  function open(text, rd) {
    if (!ODD.test(text)) return null;
    const cells = []; let out = "", from = 0, last = null;                      // last = 直前のくの字点の [字数, 書き足した字]
    for (const m of text.matchAll(ATOM)) {
      const h = m[0], a = out[out.length - 1] || "", next = text[m.index + h.length] || ""; let s = h, now = null;
      if (m[1] || m[2]) {
        const comma = /[、，]$/.test(out), P = comma ? out.slice(0, -1) : out;
        let i = P.length;
        while (i > from && P.length - i < 24 && !BREAK.test(P[i - 1])) i--;                       // 前のくの字点の先へは行かない(バタ〳〵ガタ〳〵)
        now = last || (i < P.length ? again(P.slice(i), text.substr(m.index + h.length, 2), !!m[2], rd) : null);
        if (now) s = now[1];
      } else if (m[3]) s = (m[4] === "\u3099" ? VOICED : HANDAKU)[m[3]] || h;
      else if (m[5]) { const k = SIGN.get(m[5]); s = m[6] ? (/[\u3099゛]/.test(m[6]) ? VOICED : HANDAKU)[k] || k + m[6] : k; }
      else if (SIGN.has(h)) { s = SIGN.get(h); if (h === "ヿ" && /[ぁ-ゖ]/.test(a + next)) s = "こと"; }
      else if (/[ゝゞヽヾ〻]/.test(h) && !(h === "ゞ" && /(?:^|[^ぁ-ゖ])[いみ]す$/.test(out)) && !(/[ヽヾ]/.test(h) && /^[ 　]?[(（｡ﾟ゜|｜・´`=＝≧]/.test(text.slice(m.index + 1, m.index + 3)))) s = single(h, a, next) || h;      // 晴れるはずヽ(^o^)丿 は顔文字の腕、いすゞ・みすゞ は今の名
      last = now; out += s; if (now) from = out.length; cells.push([h, s]);
    }
    return { s: out, cells };
  }
  // くの字点で書き足した半分と、もとの半分の、直し方をそろえる(唄へ／＼ → 唄え唄え)。片方だけ直した時は、直した方に合わせる
  function twins(x, cells) {
    const at = [];
    for (const q of x) for (let k = 0; k < q.h.length; k++) at.push(q.h.length === q.m.length ? [q, k] : null);
    let p = 0;
    for (const [h, s] of cells) {
      if (h !== s && /[〵〱〲＼]|々々/.test(h) && p >= s.length) for (let k = 0; k < s.length; k++) {
        const a = at[p - s.length + k], b = at[p + k];
        if (!a || !b || a[0].h[a[1]] !== b[0].h[b[1]]) continue;
        const o = a[0].h[a[1]], ma = a[0].m[a[1]], mb = b[0].m[b[1]];
        if (ma !== mb && (ma === o || mb === o)) { const [q, i] = ma === o ? a : b; q.m = q.m.slice(0, i) + (ma === o ? mb : ma) + q.m.slice(i + 1); }
      }
      p += s.length;
    }
    return x;
  }
  // 語の並びの h を元の字に戻す。くの字点の中で語が切れる時(い|ろ|い|ろ)は、その語をつなぐ
  function close(x, cells) {
    const out = [];
    let c = 0, room = 0, cur = null;                                  // room = 今の cell の、まだ語に入っていない字数
    for (const q of x) {
      if (cur && room > 0) { cur.m += q.m; cur.cls += q.cls || ""; } else out.push((cur = Object.assign({}, q, { h: "" })));
      room -= q.h.length;
      while (room < 0) { cur.h += cells[c][0]; room += cells[c++][1].length; }
    }
    return out;
  }

  // ---- 漢字 ----------------------------------------------------------------------------------------
  // 1. 字体: 辞書には新字体しか無いので、解析の前に、旧字体・異体字を新字体に読み替える(shape)。答えの漢字は、漢字の設定が無ければ元の字、あれば今の字にする(finish)。
  //    旧字体の表(kyuji-table.js)を逆に引く。ただし、今の文章(ウィキペディア 8,000 万字)でも元の形の方が多いか、割れる字(籠・壺・頸・鷗・藪)は書かない。新しい形が 4 倍以上の字(頬・噛・嘘・掴)は、常用漢字表に無くても書く。
  //    READ_ONLY: 辞書を引く時だけ新しい形で読む / AS_IS: 読む時も元のまま(元の形の語の方が辞書に多いか、今も両方を使う。龍 は語で決める)
  const READ_ONLY = "儘壺堯屢幷攪攢濤瀆潑灌竈籠繡萊蔣藪蠅諫賤頸鷗鶯曾", AS_IS = "檜槇禰邇彎鰺蠣辮蘆龍";
  //    VARIANT: 表に無い異体字と、その今の字。昔の本に多く、今の文章(ウィキペディアとウェブの文)にほとんど無い物だけ。二行目は、青空文庫には出ない、活字の字体の字
  const VARIANT = "囘回刄刃耻恥凉涼塲場决決徃往况況凾函寳宝劔剣劒剣釼剣皷鼓迯逃噐器膓腸畧略羣群脉脈冰氷恠怪葢蓋盖蓋窗窓窻窓牕窓甞嘗踴踊穉稚煖暖烟煙萠萌駈駆纒纏讎讐欝鬱脣唇姙妊壻婿聟婿饑飢咏詠牀床鄰隣挂掛咒呪憇憩獎奨卻却躰体軆体韵韻緜綿刧劫綫線礦鉱鑵缶鐡鉄瞹曖冐冒劵券纎繊凖準癈廃寃冤皈帰濳潜崕崖罸罰埀垂踈疎曵曳辧弁傚倣搆構稾稿筭算觧解駡罵虵蛇廚厨廐厩麪麺呌叫聨聯迴回畆畝畞畝秊年婬淫擣搗溯遡泪涙龝秋蠒繭睂眉躶裸畊耕徧遍痲麻恊協愽博灾災牴抵鎻鎖鏁鎖閇閉粮糧埓埒濶闊鎗槍鑒鑑瘉癒戱戯貭質冝宜" +
    "內内戶戸靑青淸清增増產産彥彦吳呉絕絶說説悅悦稅税銳鋭閱閲脫脱敎教晚晩强強尙尚旣既頹頽姬姫歲歳吿告啟啓敘叙刋刊揷挿拋抛羡羨查査豬猪雞鶏戲戯";
  let FORMS = null;                           // 旧い字 → [読む字, 書く字]
  function forms() {
    const m = new Map(), K = SK.KYUJI, put = (o, n) => { if (o !== n) m.set(o, [n, n]); };
    for (let i = 0; i + 1 < K.one.length; i += 2) put(K.one[i + 1], K.one[i]);
    for (let i = 0; i + 1 < K.era.length; i += 2) put(K.era[i + 1], K.era[i]);
    for (const n in K.multi) for (const o of K.multi[n]) put(o, n);
    put("豫", "予"); put("餘", "余");
    for (let i = 0; i + 1 < VARIANT.length; i += 2) put(VARIANT[i], VARIANT[i + 1]);
    for (const c of READ_ONLY) m.get(c)[1] = c;
    for (const c of AS_IS) m.delete(c);
    put("𠮟", "叱");
    return m;
  }
  const formOf = (c) => (FORMS || (FORMS = forms())).get(c), readAs = (c) => (formOf(c) || [c])[0];
  // 文 → { read: 辞書を引く形, at: その字ごとの元の位置, out: その字ごとの、漢字の設定がある時に書く字 }
  function shape(text) {
    const at = [], out = [];
    let read = "", p = 0;
    for (const c of text) {
      // 互換漢字(神・福・都 の U+F900〜FAFF)は、ふつうの字に直してから表を引く。
      // 御嶽・鑵子 は今もこの字。芦・曽 は、今の文章では地名と姓だけ(芦屋・木曽・曽我。蘆花・曾孫・未曾有・曾て は変えない)
      const c1 = c >= "\uF900" && c <= "\uFAFF" ? c.normalize("NFC") : c, a = text[p - 1], b = text[p + 1] || "。";
      const f = (c1 === "嶽" && a === "御") || ((c1 === "鑵" || c1 === "罐") && b === "子") ? null : c1 === "蘆" && "屋田沢澤別ノ".includes(b) ? ["芦", "芦"] : c1 === "曾" && (a === "木" || "我根".includes(b)) ? ["曽", "曽"] : formOf(c1);
      const r = f ? f[0] : c1, w = f ? f[1] : c1;
      for (let i = 0; i < r.length; i++) { at.push(p + (r.length > 1 ? i : 0)); out.push(r.length > 1 ? r[i] : w); }
      read += r; p += c.length;
    }
    at.push(p);
    return { read, at, out };
  }

  // 2. 戦後に書きかえた語(聯盟 → 連盟・綜合 → 総合・颱風 → 台風)。oldwords-table.js の kaki を逆に引くのではなく、今の文章で新しい表記が 4 倍以上多い語だけを挙げる:
  //    遵守・臆病・稀に・落伍・抒情・坐禅・燻製・濫用・叡智・満洲・讃美 は、今も元の表記がふつうか、割れるので、入れない。逆に、戦前から両方で書いた 聯絡・註文・智識 は、表に無くても入れる。
  //    「旧新: 語 …」は、語の 旧 の字を 新 にする。最後の行は、そのほかの対応(旧の語/今の語)
  const REWRITE = `聯連: 聯合 聯盟 聯想 聯絡 聯隊 聯立 聯結 聯邦 聯関 関聯 聯綿 聯名 聯続 聯日 聯中 聯山 聯勝 聯弾 聯作 聯系 聯接 聯鎖 聯載 聯携 聯発 聯係 聯体 聯用 国聯 ソ聯
智知: 智恵 悪智恵 智識 智能 智力 智的 智育 智覚 智性 智見 智略 才智 機智 理智 無智 英智 全智 新智 世智
附付: 附近 附録 附加 附着 附随 附箋 附託 附記 附与 附添 附図 附言 附根 附木 附文 寄附 送附 還附 添附 下附 交附 給附 配附 納附 受附 日附 名附 気附 片附 番附 紋附 目附 書附 札附 顔附 手附 格附 染附 釘附 取附 振附 貸附 奥附 縁附 近附
註注: 註文 註釈 註記 註意 註目 註射 脚註 訳註 校註 補註 傍註
篇編: 短篇 長篇 中篇 全篇 前篇 後篇 続篇 本篇 掌篇 新篇 数篇 番外篇 総集篇 予告篇 基礎篇 入門篇 応用篇 実践篇 解決篇 解説篇 資料篇
坐座: 坐敷 坐席 坐標 坐談 坐右 坐長 坐礁 坐興 坐布団 正坐 対坐 同坐 一坐 高坐 上坐 下坐 土下坐 車坐 玉坐 王坐 台坐 講坐 即坐 当坐 中坐 満坐 列坐 末坐 居坐 御坐
廻回: 廻転 旋廻 巡廻 迂廻 転廻 廻覧 廻送 廻避 廻復 廻廊 廻旋 廻航 廻診 廻遊 廻線 廻付 廻数 廻虫 低廻 挽廻 周廻
蹟跡: 史蹟 遺蹟 旧蹟 筆蹟 奇蹟 足蹟 痕蹟 追蹟 行蹟 形蹟 航蹟 戦蹟 城蹟 手蹟 人蹟
迹跡: 痕迹 形迹 遺迹 筆迹 足迹 行迹 旧迹 人迹
輯集: 編輯 特輯 全輯 輯録
摸模: 摸倣 摸写 摸様 摸索 摸型 摸造 摸擬 摸範 摸糊 規摸 相摸
顛転: 顛倒 顛覆 顛落 動顛
潰壊: 潰滅 崩潰 決潰 倒潰 全潰 半潰
讃賛: 賞讃 称讃 礼讃 絶讃 自讃 協讃 讃同 讃助 讃意 讃辞 讃成
熔溶: 熔岩 熔接 熔解 熔鉱 熔融
鎔溶: 鎔岩 鎔接 鎔解 鎔鉱 鎔融
蝕食: 侵蝕 浸蝕 腐蝕 日蝕 皆既蝕
叛反: 叛乱 叛逆 謀叛 離叛
抛放: 抛棄 抛出 抛物 抛擲
廓郭: 輪廓 城廓 外廓 一廓
頽退: 頽廃 頽勢 衰頽
窟屈: 理窟 窮窟 退窟 偏窟 卑窟
稀希: 稀薄 稀少 稀釈 稀硫酸 稀塩酸
疏疎: 疏通 疏開 疏外 疏遠 疏略 親疏
溜留: 蒸溜 溜置 滞溜 残溜
絃弦: 管絃 絃楽 調絃 三絃
彎湾: 彎曲 彎入 港彎
繋係: 繋留 繋争 繋属 関繋
煉練: 洗煉 試煉 修煉 熟煉 訓煉 煉炭 煉乳
輔補: 輔佐 輔導 輔助
洲州: 欧洲 本洲 三角洲 全欧洲
鋪舗: 鋪装 店鋪 鋪道 鋪石
鑿削: 掘鑿 開鑿 鑿岩
樸朴: 素樸 純樸 質樸
棲生: 棲息 両棲
諒了: 諒解 諒承
禦御: 防禦 制禦 統禦
綜総: 綜合 綜覧 綜括
碍害: 障碍 妨碍
礙害: 障礙 妨礙
沮阻: 沮止 沮害
屍死: 屍体 屍骸 検屍
龍竜: 恐龍 龍巻 龍骨 龍胆 天龍川 登龍門
: 智慧/知恵 悪智慧/悪知恵 慰藉料/慰謝料 交叉/交差 恢復/回復 訣別/決別 蹶起/決起 沈澱/沈殿 繃帯/包帯 庖丁/包丁 颱風/台風 擡頭/台頭 諷刺/風刺 臆測/憶測 断乎/断固 確乎たる/確固たる 確乎と/確固と 確乎不/確固不 恰好/格好 根柢/根底 技倆/技量 伎倆/技量 伎能/技能 抜萃/抜粋 蒐集/収集 蒐輯/収集 掠奪/略奪 侵掠/侵略 膨脹/膨張 醗酵/発酵 活溌/活発 反撥/反発 挑撥/挑発 雇傭/雇用 雑沓/雑踏 輿論/世論 函数/関数 間歇/間欠 銷沈/消沈 銷却/消却 滲透/浸透 洗滌/洗浄 鍛煉/鍛錬 衣裳/衣装 車輛/車両 車輌/車両 肝腎/肝心 悖徳/背徳 厖大/膨大 尨大/膨大 昂奮/興奮 亢奮/興奮 昂揚/高揚 穎才/英才 褪色/退色 訓誡/訓戒 誡告/戒告 十誡/十戒 媾和/講和 蹈襲/踏襲 杜絶/途絶 銓衡/選考 醋酸/酢酸 陰翳/陰影 香奠/香典 骨骼/骨格 体骼/体格 濠洲/豪州 豪洲/豪州 低徊/低回 畸形/奇形 畸人/奇人 停年/定年 覆刻/復刻 戦々兢々/戦々恐々 抽籤/抽選 醵出/拠出 醵金/拠金 気魄/気迫 波瀾/波乱 白堊/白亜 義捐/義援 肩胛/肩甲 脈搏/脈拍 薄倖/薄幸 訊問/尋問 書翰/書簡 涸渇/枯渇 挌闘/格闘 諳誦/暗唱 剋服/克服 剋明/克明 彫尅/彫刻 屈伏/屈服 降服/降伏 醇朴/純朴 淳朴/純朴 掩護/援護 尖端/先端 尖鋭/先鋭 悧巧/利口 叮嚀/丁寧 鄭寧/丁寧 鄭重/丁重 弘報/広報 広汎/広範 曠大/広大 宏大/広大 手帖/手帳 帖面/帳面 保姆/保母 吃水/喫水 磨擦/摩擦 陞叙/昇叙 扣除/控除 鞏固/強固 棉花/綿花 忿怒/憤怒 気焔/気炎 火焔/火炎 闇黒/暗黒 焦躁/焦燥 爪尖/爪先 破毀/破棄 蛔虫/回虫 愛翫/愛玩 翫具/玩具 蕃殖/繁殖 連坐/連座 聯坐/連座 刺戟/刺激 沙漠/砂漠 射倖/射幸 交驩/交歓 碇泊/停泊 撒水/散水 撒布/散布 掃蕩/掃討 醇化/純化 儼然/厳然 装釘/装丁 装訂/装丁 附著/付着 銷夏/消夏 苑地/園地`;
  //    1956 年の報告には無いが、元の表記が今の文章にほとんど無い語。作品の新仮名版には、元の表記のままの物も多い
  const REWRITE2 = `著着: 著物 到著 落著 頓著 沈著 執著 愛著 土著 密著 接著 著手 著席 著陸 著服 著任 著用 著想 著々 発著 終著 一著
許元: 手許 足許 身許 枕許 口許 親許 国許 胸許
裡裏: 囲炉裡 脳裡 屋根裡 秘密裡
盃杯: 一盃 二盃 三盃 幾盃 何盃 乾盃 祝盃
: 蒲団/布団 座蒲団/座布団 坐蒲団/座布団 髣髴/彷彿 谿谷/渓谷 谿流/渓流 麁末/粗末 麁相/粗相 仕度/支度 工合/具合 記臆/記憶 収獲/収穫 惨酷/残酷 起原/起源 深切/親切 工風/工夫 利巧/利口 剛情/強情 直段/値段 直打/値打 菓物/果物 菓実/果実 出板/出版`;
  //    語の表に収まらない物: 送り仮名の前の字と、どの語でも書きかえる字。問題を廻って は めぐって なので、を の後の 廻る は、場所の後だけ(考えを廻らす・廻り合う も変えない)
  const REPLACE = [[/慾/g, "欲"], [/劃/g, "画"], [/兇/g, "凶"], [/歿(?!く)/g, "没"], [/歎(?!異)/g, "嘆"], [/嶮(?=しい|しき|しく|し[さげ])/g, "険"],
    [/(?<!を|[跡所]の?)廻(?=[らりるれろっつ])(?!り[合逢会]|ら[さしすせそ])/g, "回"], [/(?<=[囲岬家方々島場裾間国所屋ろ外端町村岸中角橋下敷港崎室線郷窓廓部畔柵卓寺舎辺地庭裏堂山丘池湖海城街野園門階館店塔墓宮社市州県時分]を)廻(?=[りるれろっつ])/g, "回"], [/廻(?=[さしすせそ])/g, "回"], [/(?<=[一二三四五六七八九十百千数幾何毎今前次])廻(?![向船らりるれろっつさしすせそ])/g, "回"],
    [/坐(?=[らりるれっつ]|ろ(?!に))|(?<=[ぁ-ゖ])坐(?=し[てた、。]|す[るれ。、])/g, "座"], [/附(?=[かきくけこいさしすせ]|合[ひふはへいうわえっつ]|属[しすさせ品肢体物])/g, "付"], [/聯(?=[ねなら])/g, "連"], [/註(?=[すしせさ])/g, "注"], [/煉(?=[らりるれろっつ])/g, "練"], [/禦(?=[がぎぐげご])/g, "防"], [/誡(?=め)/g, "戒"],
    // ここからは、報告に無い字(送り仮名の付く語だけ)
    [/(?<![名大近新共原顕])著(?=[たていけく]|せ(?![しりばるむずぬ])|る(?!し|き(?![ぬも])|く(?!ら)))/g, "着"], [/(?<![夢寤不仮])寐/g, "寝"], [/傭(?=[うふわはいひえへっつ])/g, "雇"], [/亙(?=[らりるれろっつ])/g, "亘"], [/苅(?=[らりるれろっつ])/g, "刈"], [/蹈(?=[まみむめもん])/g, "踏"], [/涌(?=[かきくけこい])/g, "湧"],
    [/(?<![一-鿿])脊(?=[がをにはのもでへと中負広丈後筋骨伸高])|(?<=猫)脊/g, "背"], [/椽(?=[側先端]|の下)/g, "縁"]];
  let BOOK = null;                            // 語の先頭の字 → [旧の語, 今の語](長い語が先)
  function book() {
    const m = new Map(), put = (o, n) => { if (!m.has(o[0])) m.set(o[0], []); m.get(o[0]).push([o, n]); };
    for (const l of (REWRITE + "\n" + REWRITE2).split("\n")) {
      const k = l.indexOf(":"), w = l.slice(k + 1).trim().split(" ");
      for (const x of w) if (k) put(x, x.split(l[0]).join(l[1])); else put(...x.split("/"));
    }
    for (const l of m.values()) l.sort((a, b) => b[0].length - a[0].length);
    return m;
  }
  // 名・題・仏教の語など、今も元の字で書く所(高村智恵子・陰翳礼讃・暮しの手帖・『蒲団』・火焔土器・龍胆寺・般若の智慧)
  const asIs = (o, a, b) => o === "智恵" ? b[0] === "子" : o === "智慧" ? b[0] === "子" || /仏(?![蘭国語印])|般若|菩薩|如来|慈悲|禅/.test(a + b) : o === "陰翳" ? b.startsWith("礼讃") : o === "礼讃" ? a.endsWith("陰翳") : o === "手帖" ? /暮ら?しの$/.test(a) :
    o === "蒲団" ? /[「『]$/.test(a) && /^[」』]/.test(b) : o === "火焔" ? /^[太土山光]/.test(b) : o === "龍胆" && b[0] === "寺";
  const NAMED = /^(?:さん|ちゃん|ちやん|くん|君|様|さま|子|氏|先生|殿)/, WISDOM = /^(?:が(?:あ|な[いくか]|無|出|足|つ[いか]|浮)|の(?:輪|あ[るり]|無|な[いさ]|足り|働|出し)|を(?:絞|しぼ|お?貸|借|出し|授|働|持|得|集|つけ|付け)|も(?:な[いくか]|無)|しか(?:な|無)|と(?:い[ふう]|云[ふう])もの|で、|くらべ|比べ|[者袋熱歯])/;
  // 語の並び x の、書く字 out を直す。人名は変えない。語が辞書の語の途中から始まって途中で終わる所(国連|合意 の 連合)も変えない
  function rewrite(x, g, feat) {
    if (!BOOK) BOOK = book();
    const s = g.read, bound = new Set([s.length]), own = new Array(s.length);
    let p = 0;
    for (const q of x) { bound.add(p); for (let i = 0; i < q.h.length; i++) own[p + i] = { q, a: p, b: p + q.h.length }; p += q.h.length; }
    const name = (i) => { const f = own[i].q.id >= 0 ? feat(own[i].q.id) : null; return !!f && f[2] === "固有名詞" && f[3] === "人名"; };
    const done = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) for (const [o, n] of BOOK.get(s[i]) || []) {
      const e = i + o.length;
      if (!s.startsWith(o, i)) continue;
      const w = own[i];
      // 人名: 語の一部だけが名に見える時(理智・磨擦・登龍門)は直す。語の全体が名(智恵・英智)なら、名には続かない字の前だけ
      if ((name(i) || name(e - 1)) && (w.a < i || own[e - 1].b > e || (i && name(i - 1)) || NAMED.test(s.slice(e)) || (w.a === i && w.b === e && !WISDOM.test(s.slice(e))))) continue;
      if (e <= w.b ? !(i === w.a || e === w.b) : !(bound.has(i) && bound.has(e))) continue;
      if (asIs(o, s.slice(Math.max(0, i - 20), i), s.slice(e, e + 20)) || (/^智[恵慧]$/.test(o) && i && name(i - 1))) continue;
      for (let k = 0; k < o.length; k++) { if (o[k] !== n[k]) g.out[i + k] = n[k]; done[i + k] = 1; }
      i = e - 1;
      break;
    }
    for (const [re, n] of REPLACE) for (const m of s.matchAll(re)) if (!done[m.index] && !name(m.index) && !(own[m.index].q.id >= 0 && feat(own[m.index].q.id)[2] === "固有名詞")) g.out[m.index] = n;
    p = 0;
    for (const q of x) { if (q.h === "註") g.out[p] = "注"; else if (q.h === "迹" && !/[本垂倭迹々]/.test(s[p - 1] || "")) g.out[p] = "跡"; p += q.h.length; }
  }
  // 語の並びの h を元の字に戻し、m の漢字を、書く字にする
  function finish(x, text, g, kanji) {
    let p = 0;
    for (const q of x) {
      let from = 0, m = q.m;
      for (let i = 0; i < q.h.length; i++) if (isKanji(q.h[i])) {
        const c = kanji ? g.out[p + i] : text.slice(g.at[p + i], g.at[p + i + 1]), j = m.indexOf(q.h[i], from);
        if (j < 0) continue;
        m = m.slice(0, j) + c + m.slice(j + 1);
        from = j + c.length;
        if (!q.h.includes(q.h[i], i + 1)) m = m.slice(0, from) + m.slice(from).split(q.h[i]).join(c);      // 書き足した繰り返し(變る〴〵)
      }
      q.m = m;
      const e = p + q.h.length;
      q.h = text.slice(g.at[p], g.at[e]);
      p = e;
    }
    return x;
  }

  // ---- ルビ・括弧の中の読み -----------------------------------------------------------------------
  // 親文字の読みを、表(ruby-table.js・common-table.js)と辞書から集め、古い綴りに読み替えの規則(edges)で合う物を選ぶ。
  // 1 語で見つからなければ、親文字を切り分けて組み立てる(貝原 = 貝 かひ + 原 はら → ばら)
  let RT = null;
  function rubyTables() {
    if (RT) return RT;
    const two = (src, f) => { for (const l of (src || "").split("\n")) { const c = l.split("\t"); if (c.length > 1) f(c); } }, push = (m, k, v) => { if (m.has(k)) m.get(k).push(v); else m.set(k, [v]); };
    RT = { words: new Map(), on: new Map(), jion: new Map(), back: new Map() };
    for (const src of [SK.RUBY, SK.COMMON]) if (src) { two(src.words, ([w, m, h]) => { if (m !== "はわ") push(RT.words, w, [m, h]); }); two(src.jion, ([c, m, h]) => push(RT.jion, c + m, h)); two(src.words, ([w, m, h]) => push(RT.back, h, m)); }
    if (SK.RUBY) { two(SK.RUBY.on, ([c, r]) => RT.on.set(c, r.split(" "))); two(SK.RUBY.read, ([m, h]) => push(RT.back, h, m)); }
    if (SK.COMMON) two(SK.COMMON.kana, ([m, , h]) => push(RT.back, h, m));                                 // どぜう・とちう
    return RT;
  }
  // 古い綴り h の p 字目からを、今の読み m と読めるか → [[終わりの位置, 重さ], …]
  function fit(h, p, m) {
    const best = new Map(), rec = (q, j, c) => {
      if (j === m.length) { if (!(best.get(q) <= c)) best.set(q, c); return; }
      if (q >= h.length) return;
      for (const [k, t, cl] of edges(h, q, p)) if (m.startsWith(t, j)) rec(q + k, j + t.length, c + COST[cl]);
      if (m[j] === "っ" && h[q] === "つ" && q === h.length - 1) rec(q + 1, j + 1, c + 300);                    // 帰つ《かへつ》て
      if (m[j] === "っ" && (/[くき]/.test(h[q]) ? /[かきくけこ]/ : /[ちふ]/.test(h[q]) ? /[かきくけこさしすせそたちつてとはひふへほぱぴぷぺぽ]/ : /^$/).test(h[q + 1])) rec(q + 1, j + 1, c + 300);      // がくかう → がっこう(つ は edges にある)
    };
    rec(p, 0, 0);
    return [...best];
  }
  // 語(親文字の全体か一部)の、今の読み → 古い綴り(分からなければ空)。ws = 新字体・々 を残した形(弥々)・元の字の表記
  function readings(ws, rd, inner, last) {
    const T = rubyTables(), w = ws[0], out = new Map(), add = (m, h) => { if (!out.has(m)) out.set(m, new Set()); if (h) out.get(m).add(h); };
    for (const x of new Set(ws)) { for (const [m, h] of T.words.get(x) || []) add(m, h); for (const m of rd.reads(x)) add(m, null); }
    if (T.on.has(w)) for (const m of T.on.get(w)) for (const h of T.jion.get(w + m) || [null]) add(m, h);
    if (w === "此" || w === "其") add(w === "此" ? "この" : "その", null);                                     // 其結果《そのけつくわ》
    const on = T.on.get(w) || [];
    // 連濁・半濁音。訓は ぢ・づ のまま(気遣 きづか)、音は じ・ず(世界中 せかいじゅう)
    if (inner) for (const [m, hs] of [...out]) for (const t of [VOICED, HANDAKU]) if (t[m[0]]) for (const h of hs.size ? hs : [null]) add(((on.includes(m) && { "ぢ": "じ", "づ": "ず" }[t[m[0]]]) || t[m[0]]) + m.slice(1), h && t[h[0]] ? t[h[0]] + h.slice(1) : null);
    if (!last) for (const m of on) if (m.length > 1 && /[くきちつ]$/.test(m)) for (const [x, hs] of [...out]) if (x.slice(1) === m.slice(1)) add(x.slice(0, -1) + "っ", hs.size ? [...hs][0] : null);
    return out;
  }
  // 親文字 base の読み → [今の読み, 重さ]。合う読みが無ければ null
  function rubyFind(base, reading, rd) {
    const b = [...base], w0 = b.map(readAs), w = w0.map((c, i) => { let k = i; while (w0[k] === "々") k--; let e = i; while (w0[e] === "々") e++; return c === "々" && k >= 0 ? w0[Math.max(0, k + 1 - (e - k - 1)) + (i - k - 1)] : c; }), n = w.length, h = big(reading);
    if (n > 20 || h.length > 40) return null;
    let at = new Map([["0,0", new Map([["", 0]])]]);                                  // 「何字目まで, 読みの何字目まで」→ { 今の読み: 重さ }
    const put = (k, m, c) => { if (!at.has(k)) at.set(k, new Map()); const x = at.get(k); if (!(x.get(m) <= c)) x.set(m, c); };
    for (let i = 0; i < n; i++) for (let p = 0; p <= h.length; p++) {
      const now = at.get(i + "," + p);
      if (!now) continue;
      const top = [...now].sort((a, b) => a[1] - b[1]).slice(0, 6);
      const kana = /[ぁ-ゖ]/.test(w[i]);
      if (kana) for (const [k, t, cl] of p < h.length ? edges(h, p, i ? p - 1 : p) : []) if (k === 1 && (h[p] === big(w[i]) || t === w[i])) for (const [m, c] of top) put(i + 1 + "," + (p + 1), m + t, c + COST[cl] + 500);
      if (kana && i) continue;
      for (let j = kana ? n : i + 1; j <= n; j++) for (const [r, olds] of j - i > 6 && j - i < n ? [] : readings([w, w0, b].map((x) => x.slice(i, j).join("")), rd, i > 0 || n === 1, j === n)) for (const [q, c0] of fit(h, p, r)) {
        const old = h.slice(p, q), soku = j < n && old.slice(-1) === "つ" && r.slice(-1) === "つ" && /[かきくけこさしすせそたちつてとぱぴぷぺぽ]/.test(h[q] || "") && w[j] !== "的";
        // 表の綴りと同じか、もとのままでよい読みなら、確か。いつしやく(一尺)の つ は促音
        const known = olds.has(old) ? 0 : big(r) === old ? 1 : (olds.size ? 1500 : 500) + c0;
        for (const [m, c] of top) put(j + "," + q, m + r, c + known + (i || j < n ? 2000 : 0) + (soku ? 400 : 0));
      }
    }
    const end = [...(at.get(n + "," + h.length) || [])].sort((a, b) => a[1] - b[1] || /わら$/.test(b[0]) - /わら$/.test(a[0]) || /っ$/.test(a[0]) - /っ$/.test(b[0]));          // 藤原 ふぢはら は ふじわら、勝つ は かつ
    return end.length ? end[0] : null;
  }

  const readers = new WeakMap(), readerOf = (tok) => { if (!readers.has(tok)) readers.set(tok, Reader(tok)); return readers.get(tok); };
  // 旧仮名の文 → [{ h: 元の字, m: 今の字, … }, …](h をつなぐと text)
  // 語 q を、元の字の n 字目の前で二つに分ける。長さの変わる語(楽|しう → 楽|しゅう)は、変わらない側の字数で決める
  function cut(q, n) {
    const head = q.h.slice(0, n), k = q.h.length === q.m.length || !/[ぁ-ゖ]/.test(head) || big(q.m).startsWith(big(head)) ? n : Math.max(0, q.m.length - q.h.length + n);
    return [{ ...q, h: head, m: q.m.slice(0, k) }, { ...q, h: q.h.slice(n), m: q.m.slice(k) }];
  }
  // 語の並び x に、読む前に外した字を戻す。marks = [外した字を除いた文での位置, 元の字, 今の字, 前の字を元に戻すなら その字](位置の順)
  function weave(x, marks) {
    const out = []; let p = 0, k = 0;
    const put = ([, h, m, own]) => { const a = out[out.length - 1]; if (own && a.h.endsWith(own)) out[out.length - 1] = { ...a, m: a.m.slice(0, -1) + own }; out.push({ h, m, cls: " mark", id: -4 }); };
    for (let q of x) {
      for (const e = p + q.h.length; k < marks.length && marks[k][0] < e; put(marks[k++])) if (marks[k][0] > p) { const [a, b] = cut(q, marks[k][0] - p); out.push(a); q = b; p = marks[k][0]; }
      out.push(q); p += q.h.length;
    }
    while (k < marks.length) put(marks[k++]);
    return out;
  }
  // 読みが、書きかえた字に合わない時は、親文字を書きかえない: 廻《めぐ》る・坐《ま》す・著《しる》く → 回・座・着 にしない
  const OWN = { "廻": /めぐり?$/, "坐": /^(?:い?ま|ましま|おは|ゐ)$/, "著": /^(?:し|しる|いちじる?|あら|あらは)$/ };
  const ownOf = (b, r) => { const c = b[b.length - 1]; return OWN[c] && OWN[c].test(r) ? c : ""; };
  // 青空文庫の書き方のルビ(思《おも》ふ・｜親文字《おやもじ》。漢字のある 《國境の町》 は書名)と入力者注(［＃…］)のある文。どちらも外して、つなげて読む(1 語が割れていても読める)。
  //   ルビは親文字と突き合わせて直す。注は変えない。ただし、本文の字を引く注(［＃「さう云つ」に傍点］)は、直した本文に合わせる。外字の漢字(※［＃「…」］)は、辞書に無い漢字 1 字と見る
  const RUBY_MARK = /(?:(｜)([^《》｜\n]+)|([一-鿿㐀-䶿豈-﫿々〆ヶ]+))《([^》\n一-\u9FFE㐀-䶿豈-﫿]*)》/g, NOTE = /※?［＃(?:[^［］\n]|［[^［］\n]*］)*］/g, GAIJI = "\u9FFF", HOLE = "\uFDD0";
  const QUOTE = /^［＃「([^「」※]+)」(?:の左)?[には][^「」]*(?:傍点|傍線|二重線|鎖線|破線|波線|見出し|太字|斜体|縦中横|罫囲み)］$/;
  function markedLine(text, tokenizer, opt) {
    if (!/《|［＃/.test(text) || /[\u9FFF\uFDD0]/.test(text)) return null;
    const notes = [], gaiji = [], marks = []; let body = "", from = 0;
    const s = text.replace(NOTE, (x) => { const g = /^※［＃(?:「|二の字点)/.test(x); notes.push(x[0] === "※" && !g ? x.slice(1) : x); return g ? GAIJI : x[0] === "※" ? "※" + HOLE : HOLE; });
    const eat = (t) => { for (const c of t) if (c === HOLE) { const x = notes.shift(); marks.push([body.length, x, x]); } else { if (c === GAIJI) gaiji.push(notes.shift()); body += c; } };
    for (const m of s.matchAll(RUBY_MARK)) {
      const b = m[2] || m[3], odd = /[\u9FFF\uFDD0]/.test(m[4]);
      eat(s.slice(from, m.index));
      if (m[1]) marks.push([body.length, m[1], m[1]]);
      eat(b);
      const r = odd ? m[4].replace(/[\u9FFF\uFDD0]/g, () => notes.shift()) : m[4];
      from = m.index + m[0].length;
      marks.push([body.length, "《" + r + "》", "《" + (odd ? r : r === "まつた" && s[from] === "う" ? "まっと" : SK.modernRuby(b, r, tokenizer)) + "》", ownOf(b, r)]);
    }
    eat(s.slice(from));
    if (!marks.length && !gaiji.length) return null;
    const x = weave(SK.modernPieces(body, tokenizer, opt), marks);
    x.forEach((q, i) => {
      const w = q.cls === " mark" && QUOTE.exec(q.h);
      if (!w) return;
      let h = "", m = "";
      for (let k = i - 1; k >= 0 && h.length < w[1].length; k--) if (x[k].cls !== " mark") { const n = x[k].h.length - w[1].length + h.length, a = n > 0 ? cut(x[k], n)[1] : x[k]; h = a.h + h; m = a.m + m; }
      if (h === w[1]) q.m = q.h.replace(h, () => m);
    });
    let used = [];
    if (gaiji.length) for (const q of x) {
      const n = q.h.split(GAIJI).length - 1, k = q.m.split(GAIJI).length - 1, back = (t, g) => { let i = 0; return t.replace(/\u9FFF/g, () => g[i++ % g.length]); };
      if (n) used = used.concat(gaiji.splice(0, n));
      if (n || k) { q.h = back(q.h, used.slice(-n)); q.m = back(q.m, used.slice(-(n || k))); }                // くの字点で書き足した字にも
    }
    return x;
  }
  // 姓と名の読み r1・r2 → [今の姓, 今の名]。name は括弧の前の字(終わりが姓名)。どちらも漢字の読みとして合う時だけ
  function person(name, r1, r2, tokenizer) {
    const k = name.search(/[ 　・]/), read = (w, r) => { const y = isKanji(w[0]) ? ruby(w, r, tokenizer) : [, false]; return y[1] ? y[0] : null; };
    for (let i = k < 0 ? 1 : k; i < (k < 0 ? name.length : k + 1); i++) for (let a = 0; a < i; a++) {
      const y = [read(name.slice(a, i), r1), read(name.slice(k < 0 ? i : i + 1), r2)];
      if (y[0] !== null && y[1] !== null) return y;
    }
    return null;
  }
  // 括弧の読みのある文: 教會（けうくわい）・思（おも）ひ・大川 花子（おほかは はなこ）。漢字の読みとして合う時だけ、外して、つなげて読む。読みの掛かる所は、長い方から探す
  function parenLine(text, tokenizer, opt) {
    if (!tokenizer || !/[（(][ぁ-ヺ]/.test(text)) return null;
    const { read, at } = shape(text), marks = []; let body = "", from = 0;
    for (const m of read.matchAll(/([一-鿿㐀-䶿々〆ヶ][一-鿿㐀-䶿々〆ヶぁ-ゖ]{0,9})([（(])(?:([ぁ-ゖゝゞ〳〴〵〱〲／″＼]+|[ァ-ヺーヽヾ]+)([）)])|([ぁ-ゖ]{1,7})([ 　・])([ぁ-ゖ]{1,7})(?=[）)、,，]))/g)) {
      const a = at[m.index + m[1].length], b = at[m.index + m[0].length];
      if (m[5]) {
        const y = person(/[一-鿿㐀-䶿々ヶ]*[ 　・]?$/.exec(read.slice(Math.max(0, m.index - 7), m.index))[0] + m[1], m[5], m[7], tokenizer);
        if (y) { body += text.slice(from, a); from = b; marks.push([body.length, text.slice(a, b), m[2] + y[0] + m[6] + y[1]]); }
        continue;
      }
      for (let i = 0; i < m[1].length; i++) if (isKanji(m[1][i]) && m[1][i] !== "々") {
        const [y, found] = ruby(m[1].slice(i), m[3], tokenizer);
        if (!found) continue;
        body += text.slice(from, a); from = b;
        marks.push([body.length, text.slice(a, b), m[2] + y + m[4], ownOf(text.slice(0, a), m[3])]);
        break;
      }
    }
    return marks.length ? weave(SK.modernPieces(body + text.slice(from), tokenizer, opt), marks) : null;
  }
  // 旧仮名の文 → [{ h: 元の字, m: 今の字, … }, …](h をつなぐと text)。opt.kanji: 漢字も今の字と語にする(無ければ、漢字は元のまま)
  SK.modernPieces = function (text, tokenizer, opt) {
    if (!text) return [];
    const marked = markedLine(text, tokenizer, opt) || parenLine(text, tokenizer, opt);
    if (marked) return marked;
    const g = shape(text), s = g.read, kanji = !!(opt && opt.kanji);
    if (!tokenizer) return finish([{ h: s, m: s.replace(/ゐ/g, "い").replace(/ゑ/g, "え"), cls: "", id: -1 }], text, g, kanji);      // 辞書を読めない時は、確かな字だけ
    const rd = readerOf(tokenizer), o = open(s, rd), p = rd.read(o ? o.s : s), y = p.now ? post(p) : okurigana(post(p), rd), x = o ? close(twins(y, o.cells), o.cells) : y;
    if (kanji) rewrite(x, g, rd.feat);
    return finish(x, text, g, kanji);
  };
  // 親文字から決まらない読みで、語が分からなくても確かな所だけを直す(かたほ・なかほど・うたひめ・おひる・もとづ・としより は残す)
  const SURE = [[/(^|ほろ|なま|ふつか|ふな)ゑひ/g, "$1えい"], [/くわう/g, "こう"], [/ぐわう/g, "ごう"], [/ゐ/g, "い"], [/ゑ/g, "え"], [/まを([しす])/g, "もう$1"], [/さふらふ/g, "そうろう"], [/([せれへべで])う/g, (x, c) => E2YO[c] + "う"], [/を/g, "お"], [/([くぐ])わ(?=[うんいつく])/g, (x, c) => (c === "く" ? "か" : "が")], [/(?<!ち)ぢ/g, "じ"], [/(おの|わ|は|め|し|み|う|ま|く|い)づ/g, "$1ず"], [/(.)へ(?![んい])/g, "$1え"],
    [/([きぎしじちにひびぴみり])やう/g, "$1ょう"], [/([きぎしじちにひびぴみり])よう/g, "$1ょう"], [/([きぎしじちにひびぴみり])ゆう/g, "$1ゅう"], [/(?<!も)([しちじ])([やゆ])(?!び)/g, (x, a, b) => a + YA[b]], [/([かがあらま])は$/g, "$1わ"], [/^([いかう])は/g, "$1わ"], [/([おとし]|^[いかに]|[ながかい](?=ほ$)|こ(?=ほり$))ほ(?!ん)/g, "$1お"], [/ゆふ/g, "ゆう"]];
  const KUNOJI = /^([^〳〴〱〲／]+)(〳〵|〱|／＼|〴〵|〲|／[″゛゙〃]＼)/, KUNOJI_ALL = new RegExp(KUNOJI.source.slice(1), "g");
  // 音の変わる読み(連声)と、今も ぢ・づ の読み。旧仮名 → 今の仮名遣い(親文字ごと)
  const SPECIAL = { "天皇": ["てんわう", "てんのう"], "親王": ["しんわう", "しんのう"], "勤王": ["きんわう", "きんのう"], "勤皇": ["きんわう", "きんのう"], "因縁": ["いんえん", "いんねん"], "観音": ["くわんおん", "かんのん"], "三位": ["さんゐ", "さんみ"], "反応": ["はんおう", "はんのう"],
    "申": ["まを", "もう"], "候": ["さふら", "そうろ"], "装": ["よそほ", "よそお"], "粧": ["よそほ", "よそお"], "先刻": ["さつき", "さっき"], "全": ["まつた", "まった"], "完": ["まつた", "まった"], "完全": ["まつた", "まった"], "温": ["あつた", "あった"], "暖": ["あつた", "あった"], "引込": ["ひつこ", "ひっこ"], "引越": ["ひつこ", "ひっこ"], "大夫": ["たいふ", "たいふ"],
    "凝然": ["ぢつ", "じっ"], "凝": ["ぢつ", "じっ"], "凝乎": ["ぢつ", "じっ"], "熟": ["ぢつ", "じっ"] };
  // どの親文字でも、つ が促音の読み(尤《もつと》も・此方《こつち》)。親文字の読みとして見つからない時に使う。執拗《しつこ》い・皐月《さつき》 は つ
  const SOKU = new Set(("もつと もつとも ごもつと ごもつとも もつぱ もつぱら もつて こつち そつち あつち どつち あつちこつち はつきり やつぱ やつぱり おつかさん おとつさん とつさん おつかな おつかね びつく びつくり びつこ につこ につこり がつかり よつぽど めつきり めつかち うつかり うつとり " +
    "のつぴき せつかち まるつきり ゆつく ゆつくり こつそ こつそり ひつそり ほつぺた ほつそ よつぱら よつぴて あつぱ あつぱれ すつぱぬ おつとり きつと きつぱり さつぱり くつきり すつくり あつさり そつけ そつぱ ちつと やつと とつく てつぺん くつつ ひつとら ひつさ ひつさげ おつこ りつぱ せつせ " +
    "まつしぐら まつさかさま あつたか おつし わつし すつか きつかけ どつか のつけ おべつか みつつ よつつ むつつ やつつ").split(" "));
  // ルビの読み 1 つ → [今の仮名遣い, 親文字の読みとして見つかったか]
  function ruby(base, reading, tokenizer) {
    const rd = readerOf(tokenizer), two = /^(?:(.々){2,}|.々|..々々|...々々々|.+々々$)/.exec(base || "");
    // 次第々々 しだい〳〵・騒々 さう〴〵 は読みの頭から、空々寂々 くう〳〵じやく〳〵 は前の印から繰り返す
    const text = !two ? reading : reading.replace(two[1] ? KUNOJI_ALL : KUNOJI, (x, a, k) => { const o = open(a, rd), t = o ? o.s : a; return t + (/^[〴〲]|^／[^＼]/.test(k) ? voice(t) : t); });
    const o = open(text, rd), r = o ? o.s : text, hira = (x) => (/^[ァ-ヺー]+$/.test(x) ? SK.kataToHira(x) : x), h = hira(r);
    if (!/^[ぁ-ゖ]+$/.test(h)) return [SK.modern(r, tokenizer), false];
    const out = (m, found) => [big(m) === big(h) && big(h) !== h ? r : h === r ? m : m.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)), !!found];      // もう小さい仮名で書いてあれば、そのまま
    const w = [...(base || "")].map(readAs).join(""), sp = Object.prototype.hasOwnProperty.call(SPECIAL, w) ? SPECIAL[w] : null;
    if (sp && sp[0] === big(h)) return out(sp[1], true);
    if (/^(ひづめ|ちりぢり|ひぢりめん)$/.test(h) || (base && h.endsWith("う") && rd.reads(w + "う").has(h))) return out(h, true);      // 買《かう》 は、今の読みに送り仮名まで入れた形
    let f = base ? rubyFind(base, h, rd) : null;
    if (/[がぎぐげござじずぜぞだぢづでどばびぶべぼ]ゝ/.test(text)) {                                   // 午後 ごゝ・事実 じゝつ は、濁ったまま繰り返す
      const g = base && rubyFind(base, hira(text.replace(/(.)ゝ/g, "$1$1")), rd);
      if (g && (!f || g[1] < f[1])) f = g;
    }
    if (!f && base && /[〴〲]|／[^＼]/.test(text) && /^([ぁ-ゖ]{2,})\1$/.test(h)) f = rubyFind(base, h.slice(0, h.length / 2) + voice(h.slice(h.length / 2)), rd);      // 想像《さう〴〵》
    if (f) return out(f[0], true);
    if (SOKU.has(h)) return out(h.replace(/つ(?=[かきくけこさしせそちつてとぱぴぺぽ])/g, "っ"), [...base].every(isKanji));
    if (/様$/.test(w) && /..やう$/.test(h)) return out(SK.kataToHira(ruby(base.slice(0, -1), h.slice(0, -2), tokenizer)[0]) + "よう");      // 有様《ありやう》
    if (/[葉羽歯刃]$/.test(w) && /.は$/.test(h)) return out(SK.kataToHira(ruby(base.slice(0, -1), h.slice(0, -1), tokenizer)[0]) + "は");      // 簇葉《むらは》
    const b = new Set(rubyTables().back.get(big(h)));                                                  // 当て字(男児 をとこ): その綴りの語が、どれも同じ読みなら
    if (b.size === 1 && !/^(はは|かたづ|なづ|たふ)$/.test(h)) return out([...b][0]);
    if (h !== r && !b.size && !/[ヰヱヲヂヅ]|.[ハヒフヘホ]|[アカガサザタダナハバマヤラワ]ウ|ツ$/.test(r)) return [SK.modern(r, tokenizer), false];      // 燐寸《マツチ》・寝台《ベツド》: 旧仮名のしるしが無ければ外来語。本文の片仮名と同じに
    if (!/[ゐゑ]/.test(h) && [...h].every((c, i) => edges(h, i, 0).every((e) => e[2] === "id" || e[2] === "tsu"))) return out(h);
    // 語の並びは、細切れでなく、旧仮名に戻すと元の読みになる時だけ信じる(ひと|さ|しゅび・あきゃ は採らない)
    const x = SK.modernPieces(h, tokenizer), m = x.map((q) => q.m).join("").replace(/([しちじ])([やゆ])/g, (x, a, b) => a + YA[b]);
    if ((x.length === 1 || x.every((q) => q.m.length > 1)) && !x.some((q) => q.id >= 0 && /縮約/.test(rd.feat(q.id)[6])) && big(SK.convert(m, tokenizer, false, true, {})) === big(h)) return out(m);
    return out(SURE.reduce((x, [re, to]) => x.replace(re, to), h));
  }
  // 姓と名の読み r1・r2 → [今の姓, 今の名]。name は括弧の前の字(終わりが姓名)。どちらも漢字の読みとして合う時だけ
  function person(name, r1, r2, tokenizer) {
    const k = name.search(/[ 　・]/), read = (w, r) => { const y = isKanji(w[0]) ? ruby(w, r, tokenizer) : [, false]; return y[1] ? y[0] : null; };
    for (let i = k < 0 ? 1 : k; i < (k < 0 ? name.length : k + 1); i++) for (let a = 0; a < i; a++) {
      const y = [read(name.slice(a, i), r1), read(name.slice(k < 0 ? i : i + 1), r2)];
      if (y[0] !== null && y[1] !== null) return y;
    }
    return null;
  }
  // ルビの読み 1 つを今の仮名遣いにする(SK.convertRuby の逆)。base = 親文字(無ければ "")
  SK.modernRuby = (base, reading, tokenizer) => (tokenizer ? ruby([...(base || "")].some(isKanji) ? base : "", reading, tokenizer)[0] : SK.modern(reading, null));
  SK.modern = (text, tokenizer, opt) => SK.modernPieces(text, tokenizer, opt).map((q) => q.m).join("");
  // 続きの文の断片(ルビで分かれた所)をつなげて直し、元の数に分けて返す。語が断片をまたぐ時は、字ごとに分け、長さの変わる語は、変わらない頭の字の後を、終わりの断片に入れる
  SK.modernRun = function (strings, tokenizer, opt) {
    const out = strings.map(() => ""), ends = []; let p = 0, k = 0;
    for (const s of strings) ends.push((p += s.length));
    p = 0;
    for (const q of SK.modernPieces(strings.join(""), tokenizer, opt)) {
      while (p >= ends[k]) k++;
      const e = p + q.h.length;
      if (e <= ends[k]) out[k] += q.m;
      else {
        const same = q.h.length === q.m.length; let i = 0, n = k;
        for (; i < q.h.length && (same || q.h[i] === q.m[i] || isKanji(q.h[i])); i++) { while (p + i >= ends[n]) n++; out[n] += q.m[i]; }
        if (i < q.m.length) { while (e > ends[n]) n++; out[n] += q.m.slice(i); }
      }
      p = e;
    }
    return out;
  };
})();
