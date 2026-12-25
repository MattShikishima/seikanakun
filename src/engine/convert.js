// convert.js — 変換エンジン / conversion engine  (kuromoji トークン駆動)
//
// kuromoji の形態素解析トークン(表層形・品詞・活用型・活用形・基本形)を見て、仮名だけを
// 歴史的仮名遣いへ直す。漢字は現代字体のまま。語ごとの歴史的表記は dict.js の表を引く:
//   VSTEM 漢字書きの動詞・形容詞の語幹 / STEM 仮名書きの動詞・形容詞の語幹
//   WORD  漢字まじりの名詞・副詞等     / KANA 仮名書きの名詞・副詞等
// 活用語尾(買ふ・買ひ・買は・買へ / 行かう / でせう …)だけは規則で扱う。
//
// 方針: 迷ったら変えない。kuromoji が仮名の並びを誤って動詞などに解析した疑いがある時
// (「なんでもいい、」の いい=言ひ、「そうかい」の かい=買ひ 等)は、前後のトークンが
// その解析を裏付ける場合だけ変換する。
globalThis.SK = globalThis.SK || {};
(function (SK) {
  "use strict";

  const HAS_HIRA = /[ぁ-ゖ]/;
  const ALL_HIRA = /^[ぁ-ゖ]+$/;
  const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const sf = (t) => (t ? t.surface_form : "");

  // 五段 意志形(未然ウ接続)の末尾 お段→あ段: 行こ(う)→行か(う) / 買お(う)→買は(う)
  const OA_TAIL = {
    "こ": "か", "そ": "さ", "と": "た", "の": "な", "も": "ま", "ろ": "ら",
    "ご": "が", "ぞ": "ざ", "ど": "だ", "ぼ": "ば", "ぽ": "ぱ"
  };

  // 助動詞の推量形(後ろに「う」が続く時だけ)。「でしょ?」「だろ。」のような言いさしは変えない。
  const AUX_U = {
    "だろ": "だら", "でしょ": "でせ", "ましょ": "ませ", "たろ": "たら", "やろ": "やら", "じゃろ": "ぢやら",
    "なかろ": "なから", "たかろ": "たから", "らしかろ": "らしから"
  };
  // 助動詞(単独で決まるもの)。じゃ=では→ぢや
  const AUX = { "じゃ": "ぢや", "じゃっ": "ぢやつ", "じゃろ": "ぢやろ", "じゃん": "ぢやん", "らしゅう": "らしう" };

  // 助詞(IPADIC が1語として持つ連語を含む)
  const PARTICLE = {
    "という": "といふ", "っていう": "つていふ", "ていう": "ていふ", "とかいう": "とかいふ",
    "といいます": "といひます", "とかいいます": "とかいひます",
    "に従い": "に従ひ", "に従いまして": "に従ひまして", "に従います": "に従ひます", "に従う": "に従ふ",
    "じゃ": "ぢや", "じゃあ": "ぢやあ",       // では の約
    "さえ": "さへ", "ずつ": "づつ", "にまつわる": "にまつはる"
  };

  // ---- 文脈の述語 ---------------------------------------------------------------
  const startsU = (t) => sf(t)[0] === "う";
  // 動詞の連用形に続き得るもの(ます・たい・たがる・ながら・つつ)
  //   複合(いい|かける・いい|出す)は 言う に限る。かい|込む(掻い込む)・あい|てる(開いてる)等は別語の音便形
  function followsRenyo(nx, basic) {
    if (!nx) return false;
    if (nx.pos === "助動詞") return /^(ます|たい)$/.test(nx.basic_form);
    if (nx.pos === "助詞") return /^(ながら|つつ)$/.test(nx.surface_form);
    if (nx.pos !== "動詞") return false;
    return nx.basic_form === "たがる" || (basic === "いう" && nx.pos_detail_1 === "自立");
  }
  // 動詞の未然形に続き得るもの(ない・ぬ・ず・れる・せる …)
  function followsMizen(nx) {
    if (!nx) return false;
    if (nx.pos === "助動詞") return /^(ない|ぬ|ん|ず|ざる|まい)$/.test(nx.basic_form);
    return nx.pos === "動詞" && nx.pos_detail_1 === "接尾";
  }
  // 一段動詞の語幹(連用形・未然形)に続き得るもの
  function followsIchidanStem(nx) {
    if (!nx) return false;
    if (nx.pos === "助動詞") return nx.surface_form !== "つ";
    if (nx.pos === "動詞") return nx.pos_detail_1 !== "自立";
    if (nx.pos === "助詞") return /^(て|ながら|つつ|たり|ちゃ|は|も|や|さえ|ば)$/.test(nx.surface_form);
    return nx.surface_form === "そう" && nx.pos === "名詞"; // 様態(ゐさうだ)
  }

  // ---- いる(居る) → ゐる -----------------------------------------------------------
  // 仮名書きの「いる」は 居る(ゐる) のほかに 要る・入る(いる) があり、1字の語幹「い」は
  // kuromoji が他の語の断片に当てやすい(よせや|い、|い|つから)。裏付けのある並びだけ変える。
  //   補助動詞(〜て いる): 直前が て・で(と、その間の は・も 等)
  //   本動詞(〜に いる):   直前が場所・主題などの助詞。「〜が要る」と紛れる形は見送る
  const IRU_PREV = /^(に|で|が|は|も|って|と|でも|まで|ばかり|だけ|さえ|こそ|しか|から|へ|て|の|には|にも|では)$/;
  // 人や生き物の数・多さ(三人います・大勢いた・誰かいる)と、人を指す語
  const QTY = /^(多く|おおく|大勢|おおぜい|沢山|たくさん|いっぱい|ごろごろ|ゴロゴロ|うじゃうじゃ|ウジャウジャ|うようよ|ウヨウヨ|ちらほら|チラホラ|ぞろぞろ|ゾロゾロ|わんさか|以上|何人|誰|誰か|まだ|もう|ほとんど|あまり|あんまり|結構|けっこう|ずっと|一人|ひとり|二人|ふたり)$/;
  const COUNTER = /^(人|匹|頭|羽|名|人組|人目)$/;
  const PERSON = /(人|(?<![椅菓障玉帽様調格扇餃冊電分原粒種拍硝梯銚獅面骨因利団柚茄])子|者|奴|達|たち|さん|ちゃん|くん|君|様|さま|方|先生|学生|生徒|員|担当|歳|客|彼|彼女|私|俺|僕|猫|犬|男|女|友達|誰|家族|父|母|兄|弟|姉|妹|親|夫|妻|娘|息子)$/;
  const ANIMAL = /(人|人間|人々|猫|犬|鳥|虫|魚|熊|蛇|鹿|馬|牛|猿|魚|羊|兎|ネコ|イヌ|サル|クマ|クジラ|ねこ|いぬ|とり|むし)$/;
  // 痛む・痛い所(体の部分・傷・病気)
  const ILL = /(痛|炎|傷|傷口|きず|喉|のど|歯|手|指|腕|背中|腰|肩|膝|ひざ|首|足|脚|体|頭|目|耳|腹|おなか|お腹|胃|胸|心|懐|肌|鼻|口|風邪|やけど|火傷|怪我|けが|虫歯|筋肉)$/;
  // tokens[i] の前の、同じ文・句の中の文字列
  const before = (tokens, i) => { let r = ""; for (let k = i - 1; k >= 0 && tokens[k].pos !== "記号"; k--) r = tokens[k].surface_form + r; return r; };
  // 数+助数詞(三人・何匹・五、六人)
  const counted = (tokens, i) => COUNTER.test(sf(tokens[i])) && !!tokens[i - 1] && (tokens[i - 1].pos_detail_1 === "数" || /[何数幾0-9０-９一二三四五六七八九十百千]$/.test(tokens[i - 1].surface_form));
  // 運ぶのに三人いる・あと一人いる・人手が五人いる は 要る かもしれない
  const needed = (tokens, i) => /(のに|あと|人手[がは]?|最低|少なくとも)[0-9０-９一二三四五六七八九十何数]*[人匹頭羽名]?(ぐらい|くらい)?$/.test(before(tokens, i)) || (sf(tokens[i - 3]) === "は" && sf(tokens[i - 4]) === "に" && !!tokens[i - 5] && tokens[i - 5].pos_detail_1 === "サ変接続");
  // 「〜がいる」が 要る の意になりやすい主語(無生物・抽象)。サ変名詞(許可・準備 等)も同様に扱う。
  const NEED_NOUN = /^(金|お金|資金|費用|元手|時間|手間|暇|勇気|根気|覚悟|技術|技|力|体力|気力|能力|才能|知識|経験|資格|免許|判子|印鑑|印|道具|材料|人手|助け|必要|もの|物|こと|事|何|なに|コツ|こつ|カード|ビザ|パスポート|証|証明|証拠|理由|慣れ|教養|料|インク|薬|レシート|保険|お釣り|釣り|切符|チケット|電池|根性|センス|許し)$/;
  // 別の語だと分かっていて変えなかったトークンに印を付ける(文脈モデルにも変えさせない)。常に false を返す。
  const hold = (t) => { t.skHold = true; return false; };
  // 規則の結果 v が確かな所。文脈モデルにも語の見分け(sense.js)にも直させない。v を返す。
  const sure = (t, v) => { t.skHold = true; t.skFix = true; return v; };
  const aux0 = (nx) => !!nx && ((nx.pos === "助動詞" && /^(ます|た|ない)$/.test(nx.basic_form)) || (nx.pos === "助詞" && nx.surface_form === "て"));
  // 句切れの後の いた(そこに、いた。・昔、いた人・いたぞ)。要る の過去は 要った なので 居た と読めるが、痛い の叫び(「ああ、いた、いた」)と紛れる。
  //   叫びには付かない語が続く時か、前の句が場所・主題・時などで終わる時、地の文の いた。 だけを 居た とみる。「いた！」「あ、いた」は決められないので変えない。
  //   せりふの中の いた！・いた…… は、場所に続く時だけ(「中に、いた……」。「もう、いた……」「転んで、いた！」は 痛い かもしれない)
  const ITA_PLACE = /^(に|で|が|は|も|から|まで|だけ|しか|さえ|こそ|ばかり)$/;
  const ITA_NOUN = /^(人|人々|人間|人物|者|方|奴|やつ|連中|頃|ころ|時|とき|時期|時代|間|あいだ|事|こと|もの|所|ところ|場所|せい|ため|まま|はず|わけ|訳|よう|みたい|だけ|くらい|ぐらい|ほう)$/;
  function itaOk(tokens, i) {
    const n = tokens[i + 2], n2 = tokens[i + 3], end = !n || n.pos === "記号", s = sf(n);
    let k = i - 1;
    while (k >= 0 && tokens[k].pos === "記号") k--;
    const marks = tokens.slice(k + 1, i).map(sf).join(""), q = tokens[k], clause = before(tokens, k + 1);
    const opened = /[「『（(〈《]/.test(marks), joined = !!q && !/[「『（(〈《」』）)〉》。．！？!?]/.test(marks);   // joined: 前の句と 1 つの文
    if (joined && (/を$/.test(clause) || q.pos === "連体詞")) return false;      // 矢を、いた(射た)・この、いたさ(痛さ)
    if (/^[…―─・]/.test(s) && /^[いっ]/.test(sf(tokens.slice(i + 2).find((t) => !/^[…―─・]+$/.test(t.surface_form))))) return false;   // いた……い
    if (sf(tokens[i + 1]) === "たら") return true;                             // もし、いたら(至らない は いたら|ない と割れる)
    if (/^[？?]/.test(s)) return true;                                       // いた？
    if (!end) {
      if (/^(よ|ぞ|ぜ|わ|ね|な|か|けど|けれど|けれども|から|ので|のに|なら|だろ|らしい|らしく|らしかっ)$/.test(s)) return true;
      if (/^[がさ]$/.test(s)) return !n2 || n2.pos === "記号";                 // 板が・痛さに
      if (s === "の" || s === "ん") return !n2 || n2.pos === "記号" || /^(だ|だっ|だろ|です|でし|でしょ|は|を|が|に|か|よ|ね|も|なら)$/.test(sf(n2));   // 板の間
      if (s === "と") return !!n2 && n2.pos === "動詞";
      return n.pos === "名詞" && ITA_NOUN.test(s) && !(s === "間" && /^の間/.test(sf(tokens[i + 1]) + s));
    }
    let m = i + 2;
    while (tokens[m] && tokens[m].pos === "記号") m++;
    if (sf(tokens[m]) === "い" && sf(tokens[m + 1]) === "た" && (!tokens[m + 2] || tokens[m + 2].pos === "記号" || sf(tokens[m + 2]) === "た")) return false;   // いた、いた
    let depth = 0;                                                           // かぎ括弧の中(せりふ)か
    for (let j = 0; j < i; j++) { if (/^[「『]/.test(sf(tokens[j]))) depth++; else if (/^[」』]/.test(sf(tokens[j]))) depth = Math.max(0, depth - 1); }
    const shout = /^[！!]/.test(s) || (depth > 0 && /^[…―─・ー～〜]/.test(s));
    const cry = !q || /^(感動詞|フィラー)$/.test(q.pos) || /(いた|いたい|痛|痛い)$/.test(clause) || /^[あいうえおわくぐきぎひ]+[っー]*$/.test(clause);
    if (joined) {
      if (cry) return false;
      if (q.pos === "助詞" && ITA_PLACE.test(sf(q))) return (/^(に|から|まで)$/.test(sf(q)) || !ILL.test(sf(tokens[k - 1]))) && (!shout || (/^(に|から|まで)$/.test(sf(q)) && (tokens[k - 1] || {}).pos_detail_1 !== "形容動詞語幹" && !/(ほんと|ほんとう|本当|マジ|まじ)に$/.test(clause)));   // 足が、いた
      if (q.pos === "助詞" && /^[てで]$/.test(sf(q))) return !depth && s === "。";   // 待って、いた。
      return !shout && (q.pos === "副詞" || q.pos_detail_1 === "副詞可能" || QTY.test(sf(q)) || counted(tokens, k));   // すでに、いた・昔、いた・三人、いた
    }
    // 文の頭。せりふの中の いた。 は叫びかもしれないので、地の文だけ
    return s === "。" && !opened && !depth && !(q && cry);
  }
  function iruOk(tokens, i) {
    const t = tokens[i], pv = tokens[i - 1], nx = tokens[i + 1], s = t.surface_form;
    if (s === "い" && !followsIchidanStem(nx)) return false;
    // いずこ・いずく(何処)が い|ず|こ と割れた形
    if (s === "い" && sf(nx) === "ず" && /^[こく]/.test(sf(tokens[i + 2]))) return hold(t);
    // 〜て いただけません(頂けません)が い|た|だけ|ませ|ん と割れた形。「見て いた だけ です」は 居た
    if (s === "い" && sf(nx) === "た" && sf(tokens[i + 2]) === "だけ" && tokens[i + 3] && /^(ます|ない|ぬ)$/.test(tokens[i + 3].basic_form || "")) return hold(t);
    // 正直いない・友達とかいない・ほとんどいない
    if (s === "い" && pv && nx && nx.basic_form === "ない" && (pv.pos === "副詞" || /^(など|とか|なんか|なんて|正直|あまり|あんまり|ほぼ|全然|まったく|全く|実際|普通|現在|そんなに)$/.test(pv.surface_form))) return true;
    // 蒼|ざめて|いた・蹲|って|いる: 解析器が知らない漢字の動詞の、送り仮名ごと 1 語になった て
    if (pv && pv.word_type === "UNKNOWN" && /^[ぁ-ゖ]+て$/.test(pv.surface_form) && /[一-鿿々]$/.test(sf(tokens[i - 2]))) return true;
    if (t.pos_detail_1 === "非自立") return !!pv && pv.pos === "助詞"; // 〜て いる / 〜ては いない
    // 「居て いる」とは言わない。靴は|い|て|い|て は 履いて いて(吐いて・掃いて も同じ)
    if (s === "い" && sf(nx) === "て" && tokens[i + 2] && tokens[i + 2].basic_form === "いる" && tokens[i + 2].pos_detail_1 === "非自立") return hold(t);
    // 文頭・記号の直後: 「います」「いない」と、痛い の叫びではない「いた」
    if (s === "い" && sf(nx) === "ぬ" && (!pv || pv.pos === "記号" || (sf(pv) === "は" && !/^[てで]$/.test(sf(tokens[i - 2]))))) return hold(t);   // 犬(これはいぬです・（いぬ）)。生きてはいぬ は 居ぬ
    if (!pv || pv.pos === "記号") return s === "い" && !!nx && nx.pos === "助動詞" && (/^(ます|ない|ぬ)$/.test(nx.basic_form) || (nx.basic_form === "た" && itaOk(tokens, i) && (t.skHold = t.skFix = true)));   // 文脈モデルに戻させない
    // 40人近くいます・3人以上いた。２週間ほどいた|だく は別
    if (s === "い" && aux0(nx) && /^(以上|以下|近く|ほど|程度|あまり|余り|前後|も)$/.test(pv.surface_form) && counted(tokens, i - 2) && !(sf(nx) === "た" && /^(だ|[いきくけこ])/.test(sf(tokens[i + 2])))) return true;
    // 昭和にいたり・結論にいたり は 至り
    if (s === "い" && sf(nx) === "たり" && sf(pv) === "に" && /(昭和|大正|明治|平成|令和|時代|世紀|現在|今日|結論|年)$/.test(sf(tokens[i - 2]))) return hold(t);
    // 食い|いる(食ひ入る)は 居る ではない
    if (/[食喰]い$/.test(pv.surface_form)) return hold(t);
    // 三人いる・何人いるか・大勢いた・まだいます・誰かいる / 楽しくいられる・元気でなくいたい
    const aux = !!nx && ((nx.pos === "助動詞" && /^(ます|た|ない|ぬ|たい)$/.test(nx.basic_form)) || (nx.pos === "動詞" && nx.pos_detail_1 === "接尾") || (nx.surface_form === "そう" && nx.pos === "名詞") || (nx.pos === "助詞" && nx.surface_form === "て" && !/^[えぇ]/.test(sf(tokens[i + 2]))));
    if (pv.pos === "名詞" && COUNTER.test(pv.surface_form)) return !(pv.surface_form === "人" || counted(tokens, i - 1)) ? false : s === "いる" && needed(tokens, i) ? hold(t) : s === "いる" || (s === "い" && aux) || s === "いれ";
    if (pv.surface_form === "以上" && s === "いる" && /(のに|には|ために|あと|最低|少なくとも|せめて)[^。]{0,7}[人名匹頭]以上$/.test(before(tokens, i))) return hold(t);   // 運ぶのに 5人以上いる は 要る
    // 要る: 必ずいる書類・釘が20本以上いる
    if (s === "いる" && /^(必ず|かならず|絶対|絶対に|きっと)$/.test(pv.surface_form) && (/^(物|書類|道具|材料|手続き)$/.test(sf(nx)) || (sf(nx) === "もの" && !(/^(です|だ|で|だっ|だろ|でしょ|な)$/.test(sf(tokens[i + 2])) && /(人|者|方|客|親|友達|友だち|仲間|奴|やつ|さん|たち|達|誰[^、。]{0,2}|どこ[^、。]{0,6})(が|は|も|って|に|でも)[^、。]{0,6}$/.test(before(tokens, i)))))) return hold(t);
    if (pv.surface_form === "以上" && s === "いる" && /(移動|準備|作業|完成|到着)に[0-9０-９一二三四五六七八九十]+(時間|日|週間|[かヶカケ]月)以上$/.test(before(tokens, i))) return hold(t);
    if (pv.surface_form === "以上" && s === "いる" && /[0-9０-９一二三四五六七八九]つ以上$/.test(before(tokens, i)) && !/(チーム|グループ|団体|組織|会社)[^、。]{0,4}つ以上$/.test(before(tokens, i))) return hold(t);      // 資格が2つ以上いる(要る)
    if (pv.surface_form === "以上" && s === "いる" && (/(円|ドル|ユーロ|ウォン|元|(?<!日)本|枚|個|冊|杯|缶|袋|箱|足|着|脚|セット|ケース|膳|錠|粒|リットル|メートル|センチ|ミリ|グラム|キロ|トン|ポイント|ワット|アンペア|ボルト|平米|坪|畳)以上$/.test(before(tokens, i)) || /(金|費用|予算|資金|時間|手間|材料|人手|電力|体力)[がはも][^、。人者方子客]{0,10}以上$/.test(before(tokens, i)))) return hold(t);
    if (QTY.test(pv.surface_form) && !/^(もう|ずっと|まだ|あまり|あんまり|けっこう|結構)$/.test(pv.surface_form)) return s === "いる" ? !/^(たくさん|沢山|いっぱい)$/.test(pv.surface_form) || (/^(が|は|も)$/.test(sf(tokens[i - 2])) && (PERSON.test(sf(tokens[i - 3])) || ANIMAL.test(sf(tokens[i - 3])))) || PERSON.test(sf(tokens[i - 2])) : s === "い" && aux;
    if (QTY.test(pv.surface_form)) return s === "い" && aux && nx.basic_form !== "たい" && !(sf(nx) === "た" && pv.surface_form === "もう");
    if (pv.pos === "形容詞" && /く$/.test(pv.surface_form)) return s === "い" && !!nx && nx.pos === "動詞" && nx.pos_detail_1 === "接尾";
    if (s === "いる" && /(確率|布|紙|糸|砂糖|粉|塩|金|費用|予算|人手|手間|体力)(?:が|は|も|って)[^、。人者方子客]{0,6}[くぐ]らい$/.test(before(tokens, i))) return hold(t);
    if (/^(くらい|ぐらい)$/.test(pv.surface_form)) return s === "いる" ? !!tokens[i - 2] && COUNTER.test(sf(tokens[i - 2])) : s === "い" && aux;
    if (pv.pos !== "助詞" || !IRU_PREV.test(pv.surface_form)) return false;
    // 頭が|い|たい・目に|い|たい は 痛い
    if (s === "い" && nx && nx.basic_form === "たい" && ((pv.surface_form === "が" && !PERSON.test(sf(tokens[i - 2]))) || (/^[にで]$/.test(pv.surface_form) && ILL.test(sf(tokens[i - 2]))))) return hold(t);
    // 1字の語幹「い」は の・と の後では他の語の断片が多い(立ちの|い|て=退いて、結び目と|い|て=解いて)
    if (s === "い" && /^(の|と)$/.test(pv.surface_form)) return false;
    if (s === "いろ") return /^(に|で|て|って)$/.test(pv.surface_form);   // 「色」の誤解析(銀のいろ)を避ける
    const pp = tokens[i - 2];
    // 行の初めの はいる・はいれ は 入る
    if (pv.surface_form === "は" && /^(いる|いれ)$/.test(s) && (!pp || /^[\s　、。！？!?…]+$/.test(sf(pp)))) return hold(t);
    // 「部屋には いる / 中へは いる」は に+入る(はいる)の誤分割がある。「〜せずには いられない」は別
    const ppp = tokens[i - 3];
    //   がっ|こう|に|は|いる のように、前の語が名詞と読まれなかった所も同じ
    if (s === "いる" && pv.surface_form === "は" && /^(に|へ)$/.test(sf(pp)) && !/^(ず|ずに)$/.test(sf(ppp))) return hold(t);
    //   に|は|い には た・ます・ない が続く形だけ(そこにはいた・誰もここにはいません)。無料にはいた|し(致し)は別
    //   足に|は|い|た(履いた)・地面に|は|い|た(吐いた) も別
    if (pv.surface_form === "は" && pp && /^(に|へ)$/.test(pp.surface_form) && ppp && ppp.pos === "名詞" &&
        !(pp.surface_form === "に" && !ILL.test(ppp.surface_form) && !/(地面|床|道|庭|トイレ)$/.test(ppp.surface_form) && s === "い" && nx && nx.pos === "助動詞" && !/^(し|だ|る|ち)/.test(sf(tokens[i + 2])))) return false;
    if (s === "いる" || s === "いれ") {
      // 基本形・仮定形は 要る と同形。主語が無生物・サ変名詞なら 要る とみて見送る
      if (/^(が|は|も)$/.test(pv.surface_form) && pp && pp.pos === "名詞" &&
          (pp.pos_detail_1 === "サ変接続" || NEED_NOUN.test(pp.surface_form))) return /^(もの|物|こと|事|何|なに)$/.test(pp.surface_form) ? false : hold(t);
    }
    return true;
  }

  // ---- 動詞 ------------------------------------------------------------------------
  const KANA_VERB_STOP = /^(かない|しない|したい|すまい|かよう|おおう)$/;
  function convertVerb(tokens, i) {
    const t = tokens[i], nx = tokens[i + 1], pv = tokens[i - 1];
    const s = t.surface_form, basic = t.basic_form || "", ct = t.conjugated_type || "", cf = t.conjugated_form || "";
    const cls = /^五段/.test(ct) ? "5" : /^一段/.test(ct) ? "1" : null;
    if (!cls) return s; // カ変・サ変は仮名が変わらない。文語活用(四段・上二段 等)は既に歴史的表記
    // 少し|くらい・どの|くらい|い|ます を 食らふ と取った形は 位(くらゐ)。文の頭では 暗い かも知れないので変えない
    if (s === "くらい" && basic === "くらう" && !(nx && (/^(ます|た|たい|そう)$/.test(nx.basic_form || nx.surface_form) || /^(なが|つつ|すぎ|過ぎ|まく|つ)/.test(nx.surface_form)))) {
      if (pv && /^(副詞|連体詞|名詞|助動詞)$/.test(pv.pos)) return sure(t, "くらゐ");
      if (!pv || pv.pos === "記号") { hold(t); return s; }
    }
    const kana = ALL_HIRA.test(s);
    const stemLen = basic.length - 1;
    if (stemLen < 0 || s.slice(0, stemLen) !== basic.slice(0, stemLen)) return s;
    const tail = s.slice(stemLen);
    const isWa = /五段・ワ行/.test(ct);

    // 居る(ゐる・をる)
    if (cls === "1" && basic === "いる") {
      // 買っ|ちゃ|い|ました・泣い|ちゃ|い|そう は ちゃう(てしまふ)の連用形 ちやひ。ちゃいません・ちゃいない は ては居ない
      //   (うち|じゃ|い|ます は では居ます。前が動詞の時だけ)
      if (s === "い" && pv && /^(ちゃ|じゃ)$/.test(pv.surface_form) && pv.pos === "助詞" && tokens[i - 2] && tokens[i - 2].pos === "動詞" &&
          (/^(まし|ます|ましょ|ませ|そう|た[いくかがけ])/.test(sf(nx)) && !(sf(nx) === "ませ" && sf(tokens[i + 2]) === "ん"))) return sure(t, "ひ");
      // 並べて|いれ|て・続けて|いれ|ましょう は 入れる(居れ には ば が続く)
      if (s === "いれ" && /^(て|た|ます|まし|ましょ)/.test(sf(nx))) { hold(t); return s; }
      const ok = iruOk(tokens, i);
      if (ok && s === "いろ" && (!nx || /^[。！!？?、…よ]/.test(nx.surface_form))) hold(t);   // 横にいろ。(いろが は 色 かもしれない)
      return ok ? "ゐ" + s.slice(1) : s;
    }
    // 大勢|いる・三人|いる が 要る(五段)と読まれた形
    if (cls === "5" && basic === "いる" && s === "いる" && pv && pv.pos === "名詞" && COUNTER.test(pv.surface_form) && needed(tokens, i)) { hold(t); return s; }
    if (cls === "5" && basic === "いる" && s === "いる" && pv && pv.pos === "名詞" && (counted(tokens, i - 1) || /^(多く|大勢|おおぜい|誰か|何人か)$/.test(pv.surface_form))) return "ゐる";
    // 近くに|いて|たら・こっちも|いて|る(居てる。関西弁)
    if (cls === "1" && basic === "いてる" && pv && pv.pos === "助詞" && /^(に|も|が)$/.test(pv.surface_form)) return sure(t, "ゐ" + s.slice(1));
    if (cls === "1" && basic === "おりる" && s === "おり" && nx && nx.basic_form === "ます" && pv && ((counted(tokens, i - 1) || /^(多数|大勢|多く|たくさん)$/.test(pv.surface_form) || (sf(pv) === "ほど" && counted(tokens, i - 2)) || (sf(pv) === "が" && /(供|子ども|こども|児|士|スタッフ|メンバー|職員|社員)$/.test(sf(tokens[i - 2])))) && !/(から|駅|停留所(?!に)|終点(?!に)|途中で(?!.*[たいる](?:人|者|方))|を$|階|電車|バス|車|山|次で|ここで|そこで)/.test(before(tokens, i - (counted(tokens, i - 1) ? 2 : 1))) && !/(から|駅|停留所(?!に)|終点(?!に)|途中で(?!.*[たいる](?:人|者|方))|階|電車|バス|車|山|次で|ここで|そこで)/.test(before(tokens, i)))) return sure(t, "をり");
    // 会場に|おり|ます・母が|おり|ます は 居る。許可・保険金・幕 などが 下りる ので、が・も・は の前は人か生き物の時だけ
    if (cls === "1" && basic === "おりる" && s === "おり" && nx && nx.basic_form === "ます" && pv && pv.pos === "助詞" && /^(に|が|も|は)$/.test(pv.surface_form) &&
        (pv.surface_form === "に" ? !/(階段|駅|地|地上|電車|バス|車|席|役|舞台|山|下|階|庭)$/.test(sf(tokens[i - 2])) : (PERSON.test(sf(tokens[i - 2])) || ANIMAL.test(sf(tokens[i - 2]))) && !/(から|階段|電車|バス|車|山|駅|停留所(?!に)|終点(?!に))/.test(before(tokens, i)))) return sure(t, "をり");
    // 寄せられて|は|おります・消滅して|は|おらず が 羽織る と読まれた形
    //   (コートを重ねて|はおる は 羽織る。丁寧・打消の形で、着る物の話でない時だけ)
    if (basic === "はおる" && pv && pv.pos === "助詞" && /[てで]$/.test(pv.surface_form)) {
      if (nx && /^(ます|ぬ|ず|ん)$/.test(nx.basic_form) && !/(着|服|織|衣|コート|ガウン|シャツ|ケープ|ショール|ストール|パーカー|カーディガン|ジャケット|マント|ブラウス|ローブ)/.test(before(tokens, i))) return sure(t, "はを" + s.slice(2));
      hold(t); return s;
    }
    // 家に|いたん|だ。・子が|いたん|だけど は 居た。椅子がいたんでいる・冷蔵庫にいたんだ野菜 は 傷む
    if (basic === "いたむ" && s === "いたん" && /^(だ|です|でし|でしょ)$/.test(sf(nx)) && pv && pv.pos === "助詞" && (!tokens[i + 2] || /^(助詞|助動詞|記号)$/.test(tokens[i + 2].pos) || sf(tokens[i + 2]) === "よっ") &&
        !ILL.test(sf(tokens[i - 2])) && (pv.surface_form === "に" || (/^(が|も|は|と)$/.test(pv.surface_form) && PERSON.test(sf(tokens[i - 2]))))) return sure(t, "ゐたん");
    if (basic === "いたむ" && s === "いたん" && sf(nx) === "で" && sf(pv) === "が" && PERSON.test(sf(tokens[i - 2]).replace(/隊$/, "者")) && !ILL.test(sf(tokens[i - 2])) && !/^(い|る|は|も|し)/.test(sf(tokens[i + 2]))) return sure(t, "ゐたん");
    if (cls === "5" && basic === "おる") {
      // 〜て おります / ここに おる。折る も をる。直前が助詞の時だけ(語の断片「お」や複合の後項は見送る)
      //   おり|た・おり|て は 降りる(五段なら おった・おって)
      if (s === "おり" && /^(た|て|たり|たら)$/.test(sf(nx))) return s;
      return s.length >= 2 && pv && pv.pos === "助詞" && IRU_PREV.test(pv.surface_form) ||
        s.length >= 2 && pv && ((pv.pos === "助詞" && /[てで]$/.test(pv.surface_form)) || (cf !== "基本形" && (QTY.test(pv.surface_form) || counted(tokens, i - 1)) && !(s === "おり" && /(から|駅|階|電車|列車|バス|車|タクシー|船|舟|馬|飛行機|山|停|次|前|ここ|そこ|途中)/.test(before(tokens, i))))) ? "を" + s.slice(1) : s;
    }

    if (kana) {
      // 同綴の別語に解析されやすい形: か|ない・し|ない・す|まい(打消) / かよう(斯様) / おおう(呼び声)
      if (s === "かよう" && /^(に|な|の)$/.test(sf(nx))) return "かやう"; // 斯様に(通う ではない)
      if (KANA_VERB_STOP.test(s) && !(s === "かない" && /^(ます|まし|ませ)$/.test(sf(nx)))) return s;
      // 〜ては|い|ます・〜では|いら|れない が は|はい・はいら(這ひ・入ら)と読まれた形
      if (basic === "はう" && s === "はい" && nx && nx.basic_form === "ます" && pv && pv.pos === "助詞" && /[てでに]$/.test(pv.surface_form)) return sure(t, "はゐ");
      if (basic === "はいる" && s === "はいら" && nx && nx.pos_detail_1 === "接尾" && pv && pv.pos === "助詞" && /([てで]|ずに)$/.test(pv.surface_form)) return sure(t, "はゐら");
      // そうは|いって・とは|いって・京都までは|いって(言つて・行つて)
      if (basic === "はいる" && s === "はいっ" && pv && (/^(そう|こう|まで)$/.test(pv.surface_form) || (pv.surface_form === "と" && tokens[i - 2] && tokens[i - 2].pos === "名詞"))) return sure(t, s);
      // 作ろう・繕う: 身・体裁 等を つくろう だけが 繕ふ
      if (s === "つくろう" && cf === "基本形") return pv && pv.surface_form === "を" && /(身|体裁|なり|身なり|ほころび|破れ|世間体|その場|外見|見た目|上辺)$/.test(sf(tokens[i - 2])) ? "つくろふ" : /^(と|か|ぜ|よ|ね|。|！|!|)$/.test(sf(nx)) ? sure(t, "つくらう") : (hold(t), s);
      // いたもう・かもう・はもう(賜ふ・構ふ・食む の切れ端)
      if (/^(いた|か|は)も$/.test(s) && cf === "未然ウ接続" && !/^[とか]/.test(sf(tokens[i + 2]))) { hold(t); return s; }
      // 申す: と・お・御 の後か、申しあげる だけ(もう|したい・もう|して は別)
      //   お願い|もうし|ます・ご案内|もうし|ます
      const polite = pv && (/^(名詞|動詞)$/.test(pv.pos)) && (/^[おご御]/.test(pv.surface_form) || /^(お|ご|御)$/.test(sf(tokens[i - 2]))) && nx && /^(ます|て)$/.test(nx.basic_form);
      if (basic === "もうす" && !polite && !(pv && /(と|お|ご|たも)$/.test(pv.surface_form)) && /^(た|な|て|ま)/.test(sf(nx))) { hold(t); return s; }
      if (basic === "すう" && s === "すい" && /^ま[せし]/.test(sf(nx)) && !/(を|たばこ|タバコ|煙草|血|息|空気)/.test(before(tokens, i))) { hold(t); return s; }
      if (basic === "ずれる") { hold(t); return s; }                                 // 〜づれ ではない
      if (basic === "ほうる" && /^(て|た)/.test(sf(nx))) return sure(t, "はふ" + SK.fullSizeKana(s.slice(2)));
      if (s === "ならい" && /^い/.test(sf(nx))) { hold(t); return s; }               // なら|いい
      if (basic === "ひずむ" || (basic === "つどう" && !(pv && /[かてっ]$/.test(pv.surface_form)))) hold(t);
      // 音便形(〜っ・〜い・〜ん)には て・た が続く。ほうっ|と(擬態語)等の誤解析
      //   びょう|いん|へ(病院)は語の後半なので、文脈モデルに任せる
      if (cf === "連用タ接続" && !(s === "いん" && pv && /[ょゅ]う$/.test(pv.surface_form)) && !/^(て|た|たり|たら|たっ|ちゃ|ちゃっ|ちま|で|だ|だり|だら|じゃ|じま|ても|ては|てる|とる|とく)/.test(sf(nx))) { hold(t); return s; }
      // 入る(はいる)と は+要る・は+居る の誤分割(そんなもの|は|いりません)。直前が名詞なら後者
      if (basic === "はいる" && pv && pv.pos === "名詞") { hold(t); return s; }
    }
    // 仮名書きの短い動詞(語幹1字以下)は誤解析が多い。前後の裏付けを求める。
    //   例外: 補助動詞の あう(話しあう・連絡しあい)は直前が動詞連用形なので信頼できる。
    const auxAfterVerb = t.pos_detail_1 === "非自立" && pv && pv.pos === "動詞";
    // とはいえ(とは言へ)・といえる・何ともいえぬ: 言ふ の已然形・可能形。癒える と同綴なので と の後だけ
    const pp = tokens[i - 2];
    const afterTo = pv && (/^(と|とも|とは|何とも|なんとも|とでも)$/.test(pv.surface_form) || (/^(は|も)$/.test(pv.surface_form) && pp && pp.surface_form === "と"));
    if (kana && afterTo) {
      if (basic === "いう" && cf === "命令ｅ" && s === "いえ" && (!nx || nx.pos === "記号" || /^(ど|ども|ば)$/.test(sf(nx)) || (pv.surface_form !== "と" && pv.surface_form !== "も"))) return "いへ";
      if (basic === "いえる" && cls === "1") return "いへ" + s.slice(2);
    }
    // 〜と|いい|事・〜といい|関係 は 良い(病といい若年期といい、は まれ)
    if (s === "いい" && basic === "いう" && nx && nx.pos === "名詞" && /^[一-鿿]/.test(nx.surface_form)) { hold(t); return s; }
    // 行こう: 〜で・に・へ の後は 憩う ではない
    if (s === "いこ" && basic === "いく" && startsU(nx) && pv && /^(で|に|へ)$/.test(pv.surface_form)) return sure(t, "いか");
    if (/^(ちゃう|じゃう)$/.test(basic) && kana) {
      t.skHold = true;
      if (/^(ちゃ|じゃ)い$/.test(s) && nx && nx.basic_form === "られる") return s === "ちゃい" ? "ちゃゐ" : "ぢゃゐ";      // 話しちゃ|いられない(ては居られない)
    }
    // 事故に|あい|、: 遭ふ
    if (s === "あい" && basic === "あう" && pv && pv.surface_form === "に" && /(事故|被害|詐欺|目|反対|反撃|逆襲|災難|盗難|災害|渋滞)$/.test(sf(tokens[i - 2])) && (!nx || nx.pos === "記号")) return sure(t, "あひ");
    if (kana && stemLen <= 1 && !auxAfterVerb) {
      if (cls === "5" && isWa) {
        // 連用形: ます・たい等が続くか、名づけの連用中止(「Aを Bといい、」)。
        //   「行くといい、」(=良い)は と の前が用言なので除かれる。
        if (cf === "連用形") {
          const pp = tokens[i - 2];
          if (s === "いい" && basic === "いう" && sf(pv) === "と" && pp && pp.pos === "助動詞" && pp.surface_form === "た" && nx && /^[、「]$/.test(nx.surface_form)) return sure(t, "いひ");
          const naming = pv && pv.surface_form === "と" && pv.pos === "助詞" && nx && nx.pos === "記号" && pp && (pp.pos === "名詞" || pp.pos === "記号");
          if (!followsRenyo(nx, basic) && !naming) return s;
        } else if (cf === "未然形") {
          if (!followsMizen(nx)) return s;
        } else if (cf === "基本形") {
          // 格助詞に続く時だけ(たばこを すう)。すう|と・ふう|と(擬態語)は除く。いう は常に 言ふ
          const afterCase = pv && pv.pos === "助詞" && /^(を|に|が|へ|で|と)$/.test(pv.surface_form);
          if (basic !== "いう" && !(afterCase && sf(nx) !== "と")) return s;
          // かう は旧仮名の副詞 かう(=こう)と同綴(「彼にかう云つた」)。副詞の後には述語が来るので、
          // 買う と読むのは を の後で、句読点・助詞・助動詞が続くか文末の時だけ(本をかう。)
          if (basic === "かう" && !(pv.surface_form === "を" && (!nx || /^(記号|助詞|助動詞)$/.test(nx.pos)))) return s;
        } else if (cf === "仮定形") {
          if (!/^(ば|ど|ども)$/.test(sf(nx))) return s;
        } else if (cf === "未然ウ接続") {
          if (!startsU(nx)) return s;
        } else if (cf !== "連用タ接続") return s;
      }
    }
    // 仮名書き一段動詞の短い語幹(かえ・とじ 等)は、て・ます 等が続く時だけ(あ|とじ|さり 等の誤解析)
    if (kana && cls === "1" && stemLen <= 2 && (cf === "連用形" || cf === "未然形") && !followsIchidanStem(nx)) return s;
    if (isWa && cf === "連用形") {
      // 五段連用形(〜い)に て・た は続かない(音便になる)。あい|て(開いて)・支い|て(つく)等の誤解析
      // 向いてる・向いとる は 向く(ワ行の連用形に てる・とく・ちゃう は付かない)
      if (/^(て|た|たり|たら|ても|ては|ちゃ)$/.test(sf(nx)) || (nx && nx.pos === "動詞" && /^(てる|とく|ちゃう|ちまう|てく)$/.test(nx.basic_form)) || (basic === "向う" && sf(nx) === "とる")) return s;
      if (kana) {
        // られ 等も続かない(しちゃい|られない)。ちゃう・じゃう の連用形は ます・たい の前だけ(どうじゃい。)
        if (nx && nx.pos === "動詞" && nx.pos_detail_1 === "接尾") return s;
        if (/^(ちゃう|じゃう)$/.test(basic) && !followsRenyo(nx, basic)) return s;
      }
    }
    // 未然形(〜わ)には ない・ぬ・れる 等が続く。はらわ|た(腸)等の誤解析
    if (kana && isWa && cf === "未然形" && !followsMizen(nx)) return s;

    // 語幹: 表を引いて歴史的表記へ(考え→考へ / 変わ→変は / 思い出→思ひ出 / かえ→かへ)
    //   仮名書きで語幹1字の動詞(えむ=笑む 等)は誤解析(こう|えん|で)と区別できないので語幹は変えない。
    let stem = s.slice(0, stemLen);
    const h = kana ? (stemLen >= 2 && own(SK.STEM, basic + "|" + cls) ? SK.STEM[basic + "|" + cls] : null)
                   : (own(SK.VSTEM, basic) ? SK.VSTEM[basic] : null);
    if (h) stem = h;

    // 見よ|う|によって・考えよ|う|次第: 意志ではなく 様(やう)
    if (cls === "1" && cf === "未然ウ接続" && /よ$/.test(s) && startsU(nx) && /^(によ[っりる]|次第)/.test(sf(tokens[i + 2]))) { hold(t); return stem + tail.slice(0, -1) + "や"; }

    // 語尾
    let end = tail;
    if (cls === "5") {
      if (cf === "未然ウ接続") {
        // 意志形: 行こ(う)→行か(う)。後ろに「う」が無い時(行こか・そろ|り)は変えない
        if (startsU(nx) && end && (sf(nx) === "う" || sf(nx) === "うっ" || /^うね/.test(sf(nx)) || nx.pos === "助動詞")) {   // はよお|うち の うち は う ではない
          const last = end[end.length - 1];
          const a = isWa && last === "お" ? "は" : OA_TAIL[last];
          if (a) end = end.slice(0, -1) + a;
        }
      } else if (isWa && end) {
        const c = end[0];
        if (cf === "基本形" && c === "う") {
          // ウ音便(言うて・思うた)は う のまま。それ以外は 言ふ・思ふ
          const onbin = /^(て|た|たり|たら|ても|ては|てる|とる|てん)$/.test(sf(nx));
          if (!onbin) end = "ふ" + end.slice(1);
        } else if (cf === "連用形" && c === "い") end = "ひ" + end.slice(1);
        else if (cf === "未然形" && c === "わ") end = "は" + end.slice(1);
        else if ((cf === "仮定形" || cf === "命令ｅ") && c === "え") end = "へ" + end.slice(1);
        // 連用タ接続: 促音便 買っ→買つ(下で大書き化) / ウ音便 言う(て)→言う のまま
      }
    }
    return stem + end;
  }

  // ---- 形容詞 ----------------------------------------------------------------------
  const A_OF_O = { "お": "あ", "こ": "か", "そ": "さ", "と": "た", "の": "な", "ほ": "は", "も": "ま", "よ": "や", "ろ": "ら", "ご": "が", "ぞ": "ざ", "ど": "だ", "ぼ": "ば" };
  function convertAdj(tokens, i) {
    const t = tokens[i], nx = tokens[i + 1];
    const s = t.surface_form, basic = t.basic_form || "", cf = t.conjugated_form || "";
    if (!/^形容詞/.test(t.conjugated_type || "")) return s;
    // 一緒に|いたい・見て|いたく|ない・ブレ|ていたし(痛い・手痛い と読まれた 居たい・ていた)
    if (/^いた[いく]$/.test(s) && basic === "いたい" && tokens[i - 1] && /^(に|て|で)$/.test(sf(tokens[i - 1])) && !ILL.test(sf(tokens[i - 2]))) return sure(t, "ゐ" + s.slice(1));
    if (basic === "ていたい" && ALL_HIRA.test(s)) return sure(t, "てゐ" + s.slice(2));
    // どの|くらい|まで: 暗い ではない
    //   この|くらい|部屋 は 暗い かもしれない
    if (s === "くらい" && /^(この|その|あの)$/.test(sf(tokens[i - 1])) && /^(部屋|道|色|所|ところ|場所|夜|空|森|林|家|店|穴|海|顔|気持ち|話|曲|歌|画面|写真|絵|照明|廊下|トンネル|世界|時代|過去)/.test(sf(nx))) { hold(t); return s; }
    if (s === "くらい" && /^(どの|この|その|あの|どれ|これ|それ|あれ|ちょうど)$/.test(sf(tokens[i - 1]))) return sure(t, "くらゐ");
    if (basic === "ういういしい") hold(t);
    if (s === "強い" && sf(nx) === "て") return "強ひ"; // 強ひて(動詞 強ひる)。形容詞の終止形に て は付かない
    const stemLen = basic.length - 1;
    if (ALL_HIRA.test(s)) {
      const pv = tokens[i - 1];
      // 呼び声の「おおい、おおい。」(前後が記号だけ)は 多い ではない
      if (s === "おおい" && (!pv || pv.pos === "記号") && (!nx || nx.pos === "記号")) return s;
      // 語幹だけの形(ガル接続)は がる・さ・そう 等の前だけ。惜|まずし|て 等の誤解析
      if (cf === "ガル接続" && !/^(が[らりるれろっ]|さ|そう|げ|み|すぎ|過ぎ)/.test(sf(nx))) return s;
    }
    let out = s;
    if (cf === "連用ゴザイ接続") {
      // ウ音便。シク活用 美しゅう→美しう / ク活用で語幹末がア段 ありがとう→ありがたう・危のう→危なう
      if (/ゅう$/.test(out)) out = out.slice(0, -2) + "う";
      else if (/う$/.test(out) && stemLen >= 1 && out.length === stemLen + 1) {
        const o = out[stemLen - 1], a = basic[stemLen - 1];
        if (A_OF_O[o] === a) out = out.slice(0, stemLen - 1) + a + "う";
      }
    }
    // 語幹(恥ずかし→恥づかし / めずらし→めづらし)。ウ音便で語幹末が変わった形にも前方一致で当てる
    const key = ALL_HIRA.test(basic) ? basic + "|a" : basic;
    const table = ALL_HIRA.test(basic) ? SK.STEM : SK.VSTEM;
    if (own(table, key)) {
      const h = table[key], st = basic.slice(0, stemLen);
      if (out.slice(0, stemLen) === st) out = h + out.slice(stemLen);
      else if (stemLen >= 1 && out.slice(0, stemLen - 1) === st.slice(0, -1)) out = h.slice(0, -1) + out.slice(stemLen - 1);
    }
    if (cf === "未然ウ接続" && startsU(nx)) out = out.replace(/かろ$/, "から"); // 良からう
    return out;
  }

  // ---- 名詞・副詞・連体詞・接続詞・感動詞 --------------------------------------------
  // 表の結果(変えないことも含む)が確かで、文脈モデルに直させない語
  const SURE_WORD = { "どう": 1, "もう": 1, "ついに": 1, "ひずみ": 1, "ずいぶん": 1, "いっそう": 1, "たいそう": 1, "ぼうふら": 1, "いちじく": 1, "こだわり": 1, "ちょうだい": 1, "しめじ": 1, "なりわい": 1 };
  const CLS = { "副詞": "a", "連体詞": "r", "接続詞": "c", "感動詞": "i" };
  // 比況・様態の「よう」(様=やう)に前接し得るもの。意志の「よう」(見よう・しよう)は よう のまま。
  //   非自立(ようだ・ように): 連体修飾を受ける = 直前が用言の連体形 / の・が・という / 連体詞
  //   接尾(言いよう・やりよう): 直前が五段動詞の連用形
  function yoOk(pv, suffix) {
    if (!pv) return false;
    //   一段動詞の連用形や連用形名詞に付く形は意志形(集めよう・調べよう・出来よう)と同形なので見送る
    if (suffix) return pv.pos === "動詞" && pv.conjugated_form === "連用形" && /^五段/.test(pv.conjugated_type || "");
    if (pv.pos === "連体詞") return true;                                        // このよう・同じよう
    if (pv.pos === "助詞") return /^(格助詞|連体化)$/.test(pv.pos_detail_1);      // 〜のよう・〜というよう
    if (pv.pos === "動詞" || pv.pos === "形容詞" || pv.pos === "助動詞")
      return /^(基本形|体言接続|連体形)$/.test(pv.conjugated_form || "");         // 行くよう・行ったよう・静かなよう
    return false;
  }
  function convertNounish(tokens, i) {
    const t = tokens[i], pv = tokens[i - 1], s = t.surface_form, pos = t.pos;
    let cls = CLS[pos];
    if (s === "う" && pv && /^(ちゃ|じゃ)$/.test(pv.surface_form) && tokens[i - 2] && tokens[i - 2].conjugated_form === "連用タ接続") return sure(t, "ふ");   // 乗りこん|じゃ|う(convertAux も見る)
    if (pos === "名詞") {
      const d1 = t.pos_detail_1;
      if (d1 === "固有名詞") return s; // 人名・地名などは表記を変えない(宮崎あおい・いわき市)
      cls = /^(接尾|非自立|特殊)$/.test(d1) ? "s" : d1 === "代名詞" ? "p" : "n";
      if (s === "よう" && cls === "s") {
        const after = sf(tokens[i + 1]) + sf(tokens[i + 2]) + sf(tokens[i + 3]) + sf(tokens[i + 4]);
        // 寝ようにも寝られない・始めようではないか は 意志の よう(見えようにも・〜のようにも は 様)
        if (pv && pv.pos !== "助詞" && !yoOk(pv, false) && !yoOk(pv, true) && !/^にもよ[るり]/.test(after) && /^(にも|では(ないか|ありませんか|ないです))/.test(after) && /^(見え|聞こえ|出来|でき)?$/.test(pv.surface_form) === false) { hold(t); return s; }
        if (sf(pv) === "じゃん") { hold(t); return s; }
        // 子犬ようの・見せるようの は 用(例えようのない・影のようの・肩章ようのもの は 様)
        if (sf(tokens[i + 1]) === "の" && pv && !/^(な[いくかけ]|無)/.test(sf(tokens[i + 2])) && ((pv.pos === "名詞" && !/[いきしちりみ]$/.test(sf(pv))) || (/^(動詞|助動詞)$/.test(pv.pos) && pv.conjugated_form === "基本形" && (!tokens[i + 2] || /^(助詞|記号)$/.test(tokens[i + 2].pos)))) && !/^(もの|物|者)/.test(sf(tokens[i + 2]))) { hold(t); return s; }
        if (yoOk(pv, d1 === "接尾")) return "やう";
        // 体言として働く よう(疲れようでは・つけようもない・見えようにも)は 様。意志の よう には
        // と・か・句読点が続き、も・で・に・な・の・は・を は続かない。が は「見ようが見まいが」があるので名詞の後だけ
        const nx = tokens[i + 1], n = nx ? nx.surface_form : "";
        if (nx && (nx.pos === "助詞" || nx.pos === "助動詞") && (/^(も|で|に|な|の|は|を|では|にも|には)$/.test(n) || (n === "が" && pv && pv.pos === "名詞"))) return "やう";
        return s;
      }
      // て|いた事(ゐた事)・て|いや|しない(ゐやしない): 居る の誤解析
      if (pv && /^(て|で)$/.test(pv.surface_form) && pv.pos === "助詞") {
        if (s === "いた事") return "ゐた事";
        if (s === "ろう" && sf(tokens[i + 1]) === "と") return "らう";
        if (s === "いや" && /^し/.test(sf(tokens[i + 1]))) return "ゐや";
      }
      // た|ろう(たらう): 推量の たろう が 名詞 ろう に割れた形
      if (s === "ろう" && pv && ((pv.pos === "助動詞" && pv.basic_form === "た") || pv.surface_form === "じゃ")) return "らう";
      if (s === "いた事" && pv && pv.pos === "助詞" && /^(が|に|も|は)$/.test(pv.surface_form)) return "ゐた事";
      // 〜じゅう(中): 体じゅう・一日じゅう・そこらじゅう
      if (s === "じゅう" && cls === "s" && pv && /(家|体|身体|からだ|街|町|村|国|世界|日本|日|年|夏|冬|晩|夜|そこら|部屋|学校|島|山|顔|店|クラス|世間)$/.test(pv.surface_form)) return sure(t, "ぢゆう");
      // 何人|いるか・三人|いるか(イルカではない)
      if (s === "いるか" && pv && COUNTER.test(pv.surface_form)) return sure(t, "ゐるか");
      // 所為(せゐ)も連体修飾を受ける時だけ(〜のせい・〜したせい)。「心配せい」(=せよ)・「せいの高い」(背)を除く
      if (s === "せい" && cls === "s" && !yoOk(pv, false)) return s;
      if (s === "せい" && cls === "s" && (/^(で|に|だ|です|だっ|じゃ|)$/.test(sf(tokens[i + 1])) || (sf(tokens[i + 1]) === "か" && !/^つ/.test(sf(tokens[i + 2]))))) return sure(t, "せゐ");
      if (s === "せい" && /^(の|が)$/.test(sf(tokens[i + 1])) && tokens[i + 2] && /^(高い|低い|たかい|ひくい)$/.test(tokens[i + 2].basic_form || "")) { hold(t); return s; }
      // 様態の そう(降りさうだ)。「一そう」(一層)は別語
      if (s === "そう" && cls === "s" && pv && pv.pos === "名詞" && pv.pos_detail_1 === "数") return s;
    }
    // 直(ぢき): もうじき・じきに。は|じき(弾き)・同|じき の誤分割を除く
    if (s === "じき" && pv && !(pv.pos === "記号" || pv.pos === "副詞" || (pv.pos === "助詞" && pv.surface_form !== "は"))) return s;
    // 尚(なほ)は文・句の頭か助詞の後。「突然な|お申込」「結構な|お出来」の誤分割を除く
    if (s === "なお" && pv && /^(今|いま|今日|現在|今日でも)$/.test(pv.surface_form) && !/^(客|宅|店|兄|姉|父|母)/.test(sf(tokens[i + 1]))) return sure(t, "なほ");
    if (s === "なお" && pv && (pv.pos === "名詞" || /(々|突然|いろいろ|さまざま)$/.test(pv.surface_form))) { hold(t); return s; }
    // とわ(永久)は とわに・とわの・とわなる だけ。使っていると|わからなく が とわ|からなく と割れることがある
    if (s === "とわ" && !(/^(に|の|なる|なり)$/.test(sf(tokens[i + 1])) && !(pv && /^[おと]$/.test(pv.surface_form)))) { hold(t); return s; }
    // 「臭い」って は くさい(「臭いがしない」「臭いを消す」は におい)
    if (s === "臭い" && pos === "名詞" && pv && /[「『“"（(]$/.test(pv.surface_form) && !/^[をがはものや]$/.test(sf(tokens[i + 1]))) { hold(t); return s; }
    // なおちゃん・こうしくん・とうやくん。漢字によって綴りの変はる名前
    if (/^(なお|こうし|そうし|とうや)$/.test(s) && !(s === "なお" && sf(tokens[i + 1]) === "君" && pv && (pv.surface_form === "それでも" || (pv.pos === "助詞" && /^[てで]?も$/.test(pv.surface_form) && tokens[i - 2] && (/^(今|いま|[てで])$/.test(tokens[i - 2].surface_form) || /^(動詞|助動詞)$/.test(tokens[i - 2].pos))))) && /^(さん|ちゃん|くん|さま|君|様)$/.test(sf(tokens[i + 1]))) { hold(t); return s; }
    if (t.skRest) { hold(t); return s; }   // 割れた語の残り(そう|ぞう)。片方だけ変えない
    if (own(SURE_WORD, s)) hold(t);
    // こう こう・こうこうと(鳴き声・擬音の繰り返し)は 斯う ではない
    if (s === "こう") {
      const skip = (j, d) => (tokens[j] && tokens[j].pos === "記号" && /^[\s　、]+$/.test(tokens[j].surface_form) ? j + d : j);
      if (sf(tokens[skip(i + 1, 1)]) === "こう" || sf(tokens[skip(i - 1, -1)]) === "こう") { hold(t); return s; }
    }
    // こう・そう(副詞)の後ろに仮名の名詞が付いて見えるのは、たいてい割れた語(こう|げき・そう|ぞう・こう|すけ・そう|た君)。斯う・然う に付くものだけ通す
    if (/^[こそ]う$/.test(s) && t.pos === "副詞" && /^(?:へい|た|たろう|すけ|じ|じろう|ま|いち|や|き|ご|けん|ぞう|し)(?:くん|さん|ちゃん|さま|君|様|選手)/.test(tokens.slice(i + 1, i + 7).map((x) => x.surface_form).join(""))) { hold(t); if (/^ぞう/.test(sf(tokens[i + 1]))) tokens[i + 1].skRest = true; return s; }
    if (/^[こそ]う$/.test(s) && t.pos === "副詞") {
      const nx = tokens[i + 1], w = sf(nx);
      if (s === "こう" && /^(ばか|ぼく)$/.test(w) && /^(か|の|が|は|だ|と|を|な|さん|くん|ちゃん)/.test(sf(tokens[i + 2])) && (w === "ぼく" || /^か/.test(sf(tokens[i + 2])))) { hold(t); return s; }
      if (/^[ぁ-ゖ]/.test(w) && ((nx.pos === "名詞" && (s === "こう" && /^(ぼく|ばか)$/.test(w) || !/^(だし|かも|みたい|なん|たくさん|お.|それ|ここ|あれ|これ|すか|そこ|とき|こちら|めった|いつ|よ$|まっすぐ|たび|ど[これっ]|だれ|なに|ほか|いま|みんな|わたし|ぼく|ひとり|ふたり|にぎやか|りっぱ|まじめ|ばか|だめ|しずか|ひま|べた|ほこり)/.test(w)) && !(w === "そ" && /^(、|。|$)/.test(sf(tokens[i + 2])))) ||
          (nx.pos === "動詞" && /^(すけ|けん)$/.test(w)) || (nx.pos === "助動詞" && /^(たろ|た|じ)$/.test(w) && !/^[ゃゅょ]/.test(sf(tokens[i + 2]))))) { hold(t); nx.skRest = true; return s; }
    }
    if (s === "たいそう" && /^(する|し|せ)$/.test(sf(tokens[i + 1]))) return sure(t, "たいさう");      // 体操
    if (own(SK.LEXICON, s)) return SK.LEXICON[s]; // 手動の上書き(lexicon.js)
    if (ALL_HIRA.test(s)) {
      const k = s + "|" + cls;
      return own(SK.KANA, k) ? SK.KANA[k] : s;
    }
    return own(SK.WORD, s) ? SK.WORD[s] : s;
  }

  // ---- 助詞・助動詞 -----------------------------------------------------------------
  function convertParticle(tokens, i) {
    const t = tokens[i], pv = tokens[i - 1], s = t.surface_form;
    if (s === "さえ" && pv && pv.pos === "副詞" && /^な[いくか]/.test(sf(tokens[i + 1]))) { hold(t); return s; }   // なんだか冴えない
    if (s === "さえ" && (!pv || /^[「『（(]$/.test(pv.surface_form))) return hold(t) || s;   // 「さえ…」(名前・さえぎる の断片)
    if (s === "さえ" && pv.pos === "記号") return s; // 冴え冴え 等の誤解析(係助詞は文頭に立たない)
    if (own(PARTICLE, s)) return PARTICLE[s];
    if (s === "くらい" && /^(まし|ます|ませ|ましょ|まく[っりる])$/.test(sf(tokens[i + 1])) && !(pv && pv.pos === "連体詞")) return sure(t, "くらひ");
    if (s === "くらい" || s === "ぐらい") {
      // 位=くらゐ。「部屋がくらい」(暗い)のような誤解析を避け、体言・連体詞・用言に付く時だけ
      if (pv && (/^(名詞|連体詞|動詞|形容詞|助動詞|副詞)$/.test(pv.pos) || pv.surface_form === "って")) return s.slice(0, 2) + "ゐ";
    }
    return s; // は・へ・を は既に歴史的表記
  }
  function convertAux(tokens, i) {
    const t = tokens[i], s = t.surface_form, pv = tokens[i - 1];
    // よごすまい・見まい(打消の推量)。語の見分けが 舞ひ と取り違えないように
    if (s === "まい" && pv && pv.pos === "動詞" && !/^(連用タ接続|命令)/.test(pv.conjugated_form || "")) return sure(t, s);
    // 乗りこん|じゃ|う・作っ|ちゃ|う: ちゃう(てしまふ)の割れた形
    if (s === "う" && pv && /^(ちゃ|じゃ)$/.test(pv.surface_form) && tokens[i - 2] && tokens[i - 2].conjugated_form === "連用タ接続") return sure(t, "ふ");
    if (startsU(tokens[i + 1])) {
      // 心配で|しょうがない は しやうがない(語句の規則が直す)
      if (own(AUX_U, s) && !(s === "でしょ" && sf(tokens[i + 2]) === "が" && /^(ない|なく|なかっ|なけれ|ねえ)$/.test(sf(tokens[i + 3])))) return AUX_U[s];
      // である の推量: あろ(う)→あら(う)
      if (/^五段/.test(t.conjugated_type || "") && t.conjugated_form === "未然ウ接続" && OA_TAIL[s[s.length - 1]]) return s.slice(0, -1) + OA_TAIL[s[s.length - 1]];
    }
    // ない・たい のウ音便: 切のうございます→切なう / 願いとうございます→願ひたう
    if (t.conjugated_form === "連用ゴザイ接続") { if (s === "のう" && sf(tokens[i - 1]) !== "ゐ" && !/^た/.test(sf(tokens[i + 1]))) return "なう"; /* ゐのうへ(井上)は ゐ|のう|へ に割れる */ if (s === "とう") { if (/^(ご|存|御|は|て|な|も|思|ぞ)/.test(sf(tokens[i + 1])) && sf(tokens[i - 1]) && tokens[i - 1].pos === "動詞") return "たう"; hold(t); return s; } }
    if (s === "じゃん" && pv && pv.surface_form !== "じゃん" && sf(tokens[i + 1]) !== "じゃん" && !/^る/.test(sf(tokens[i + 1]))) return sure(t, "ぢやん");    // いいじゃん。
    // いずこ・いずく(何処)が い|ず|こ と割れた形
    if (s === "ず" && sf(tokens[i - 1]) === "い" && /^[こく]/.test(sf(tokens[i + 1]))) { const pp = tokens[i - 2]; if (!pp || pp.pos !== "助詞" || !/^(て|で)$/.test(pp.surface_form)) return "づ"; }
    // じゃ が じ|ゃ… と割れた形(それ|じ|ゃおとなしく)
    if (s === "じ" && /^[ゃや]/.test(sf(tokens[i + 1]))) return "ぢ";
    return own(AUX, s) ? AUX[s] : s;
  }

  // ---- トークン1つを変換。返り値は [変換結果, 規則名(診断用)] ---------------------------
  function convertToken(tokens, i) {
    const t = tokens[i], s = t.surface_form;
    if (!HAS_HIRA.test(s)) return [s, ""]; // 平仮名を含まない(漢字のみ・片仮名・記号・英数)
    let out, rule;
    switch (t.pos) {
      case "動詞": out = convertVerb(tokens, i); rule = "verb"; break;
      case "形容詞": out = convertAdj(tokens, i); rule = "adj"; break;
      case "助詞": out = convertParticle(tokens, i); rule = "particle"; break;
      case "助動詞": out = convertAux(tokens, i); rule = "aux"; break;
      case "名詞": case "副詞": case "連体詞": case "接続詞": case "感動詞":
        out = convertNounish(tokens, i); rule = "word"; break;
      case "接頭詞": if (s === "向こう") { out = convertNounish(tokens, i); rule = "word"; } else { out = s; rule = ""; } break;   // 向こう５年間
      default: out = s; rule = "";
    }
    out = SK.fullSizeSokuon(out);
    return [out, out === SK.fullSizeSokuon(s) ? "" : rule];
  }

  // ---- 既に歴史的仮名遣いの文は触らない ------------------------------------------------
  // 旧仮名の引用・古文は kuromoji の解析が乱れ、変換すると崩れる。現代文にはまず現れない
  // 綴りを含む文(句点・改行で区切った単位)は、そのまま通す。
  const HIST_MARK = /ゐ[るたてまなられりつ]|(?:[ぁ-ゖ一-鿿](?!ゑ(?:びす|み)))ゑ|でせう|ませう|だらう(?!ま|れ|な|ご|だら|ち[にのはでがも]|がい[しをや薬]|る[させ]|しろ|け[たてるよ]|か[っんぶ]|とう)|[はがもで]あらう|たらう(?=[。、ねよ」]|と(?!う)|が(?!い)|か(?!が|れ|っ|ん|ぶ|り)|$)|やう(?:に|な(?![ぎじずづ]|され|り[声ごを]))|さう[しで]|(?<![一-鿿むたかつ])かう(?:し(?!ろ|な[いっ])|い(?!て|た))|[言云思]ふ|といふ|[言云思]ひ[まて]|(?<![一-鿿])[言云思]は[なれずぬ]|なほ(?:、|さら|さう)|まづ[、は第]|候ふ|(?<![補支供配])給[ふひ]|わづか/;
  function historicalSpans(text) {
    if (!HIST_MARK.test(text)) return null;
    const spans = [];
    const re = /[^。！？!?\n]+[。！？!?\n]*/g;
    let m;
    while ((m = re.exec(text))) if (HIST_MARK.test(m[0])) spans.push([m.index, m.index + m[0].length]);
    return spans.length ? spans : null;
  }

  // --- Tier 4: 仮名ラン・フォールバック(拡張機能とウェブ版ではいつも使う) -----------------------
  // kuromoji が仮名書き和語を誤分割・誤品詞化して「未変換の平仮名」のまま残した箇所を拾う。
  // ガードレール:
  //   1) エンジンが変換済みの文字は触らない(候補=「未変換の平仮名トークン」の文字のみ)。
  //   2) トークン境界からのみ一致(語中一致=誤爆を防ぐ)。
  //   3) 長さ保存の項目のみ。ラン再配分・ルビ境界を壊さない。
  //   4) 辞書は検証済みホワイトリスト SK.FALLBACK(lexicon.js)だけ。
  const FB = SK.FALLBACK || {};
  let FB_MAX = 2;
  for (const k in FB) { if (k.length > FB_MAX) FB_MAX = k.length; }
  function kanaFallback(str, mask, starts) {
    const c = str.split("");
    let i = 0;
    while (i < c.length) {
      if (!mask[i] || !starts[i]) { i++; continue; }
      let hit = null;
      const maxL = Math.min(FB_MAX, c.length - i);
      for (let L = maxL; L >= 2; L--) {
        let allCand = true;
        for (let k = 0; k < L; k++) if (!mask[i + k]) { allCand = false; break; }
        if (!allCand) continue;
        const sub = str.substr(i, L);
        const h = FB[sub];
        if (h && h !== sub && h.length === L) { hit = h; break; }
      }
      if (hit) { for (let k = 0; k < hit.length; k++) c[i + k] = hit[k]; i += hit.length; }
      else i++;
    }
    return c.join("");
  }

  // ---- 漢字トークン直後の送り仮名(IPADIC に無い漢字書きの語) -----------------------------
  // kuromoji は辞書に無い 顫える・掩う・類い を「顫|え|た」「掩|い|、」「類|い|の」と砕く。漢字だけの
  // トークンの直後の仮名を SK.OKURI(Wiktionary の語から build-dict.cjs が作る)と突き合わせる。
  //   ・活用語尾まで含めた形がトークン境界で終わる時だけ(事|えらい のような別語の頭を拾わない)。
  //   ・長さは変えない。返り値は { n: 文字数, conv: 置き換える仮名 } または null。
  const OKURI = SK.OKURI || {};
  const KANJI_ONLY = /^[一-鿿㐀-䶿々]+$/;
  // どの漢字にも当てはまる形: 〜わしい は ハ行四段の未然形+し(痛はしい・憂はしげ・厭はしく)
  const OKURI_ANY = [["わし", "はし", "a"]];
  const GODAN_ROW = { "う": "わいうえお", "く": "かきくけこ", "ぐ": "がぎぐげご", "す": "さしすせそ", "つ": "たちつてと",
    "ぬ": "なにぬねの", "ぶ": "ばびぶべぼ", "む": "まみむめも", "る": "らりるれろ" };
  const GODAN_ONBIN = { "う": "っ", "く": "い", "ぐ": "い", "つ": "っ", "る": "っ", "ぬ": "ん", "ぶ": "ん", "む": "ん" };
  const HA_ROW = { "わ": "は", "い": "ひ", "う": "ふ", "え": "へ" };
  const ICHIDAN_NEXT = /^(ます|まし|ませ|ない|なか|なが|なく|なけ|られ|させ|たり|つつ|そう|ちゃ|がた|にく)/;
  function okuriAfter(text, pos, ents, boundary, posAt) {
    for (const [sm, sh, c] of ents.concat(OKURI_ANY)) {
      if (!text.startsWith(sm, pos)) continue;
      const n = sm.length, x = text[pos + n] || "", y = text[pos + n + 1] || "";
      if (c === "n") {
        // 対い|て(向いて)・附い|た のような 五段の音便形は名詞の 対い ではない
        if (boundary(pos + n) && !(sm === "い" && /^[てた]/.test(x))) return { n, conv: sh };
        continue;
      }
      if (c === "1") {
        // 語幹の直後がトークン境界か、一段の語幹に続く形(了|えて・顫|えながら のように次の語へ食い込む)
        if (boundary(pos + n) || (x && "るれろよてたずぬ".includes(x)) || ICHIDAN_NEXT.test(x + y)) return { n, conv: sh };
        continue;
      }
      if (c === "a") {
        if (x && "いくかけさきげそ".includes(x) && (boundary(pos + n) || boundary(pos + n + 1) || boundary(pos + n + 2))) return { n, conv: sh };
        continue;
      }
      const row = GODAN_ROW[c];
      if (!row || !x) continue;
      if (!boundary(pos + n + 1)) {
        // 語尾が次の語へ食い込む形(掩|われ・随|いなさ|れ)は、その活用形に続く形の時だけ
        const z = y + (text[pos + n + 2] || ""), col = row.indexOf(x);
        const ok = col === 0 ? /^(れ|せ|ず|ぬ|ない|なか|なけ|なく|ん[、。で]|ざ)/.test(z)
          : col === 1 ? /^(ます|まし|ませ|たい|たく|たが|なが|つつ|そう|なさ)/.test(z)
          : col === 2 ? /^(べ[きくし]|まい)/.test(z)
          : col === 3 ? /^(ば|ど|る|れ|ない|ます)/.test(z) : false;
        if (!ok) continue;
      }
      if (x === GODAN_ONBIN[c] && !row.includes(x)) return { n, conv: sh };   // 促音便・撥音便(語尾は変わらない)
      if (!row.includes(x)) continue;
      // 五段連用形(〜い)に て・た は続かない(音便になる)。随いて(ついて)・附いた 等の別語
      if (c === "う" && x === "い" && /^[てた]/.test(y)) continue;
      // 漢字+い+名詞 は形容詞の連体形と見分けられない(逸い奴)。複合動詞(掩い隠す・憶い出す)は動詞が続く
      if (c === "う" && !sm && x === "い" && posAt(pos + 1) === "名詞") continue;
      let e = x;
      if (x === row[4]) { if (y === "う") e = c === "う" ? "は" : row[0]; }    // 意志形: 掩おう→掩はう / 行こう→行かう
      else if (c === "う") {
        // ウ音便(云うて・思うた)は う のまま
        if (!(x === "う" && /^[てた]/.test(y))) e = HA_ROW[x] || x;
      }
      return { n: n + 1, conv: sh + e };
    }
    return null;
  }

  // ---- 入力の踊り字(ゝゞヽヾ) ---------------------------------------------------------
  const DAKU_A = "かきくけこさしすせそたちつてとはひふへほカキクケコサシスセソタチツテトハヒフヘホ";
  const DAKU_B = "がぎぐげござじずぜぞだぢづでどばびぶべぼガギグゲゴザジズゼゾダヂヅデドバビブベボ";
  const isKanaCh = (c) => (c >= "ぁ" && c <= "ゖ") || (c >= "ァ" && c <= "ヶ");
  function expandOdoriji(text) {
    if (!/[ゝゞヽヾ]/.test(text)) return text;
    const c = text.split("");
    for (let i = 1; i < c.length; i++) {
      const ch = c[i], b = c[i - 1];
      if (!isKanaCh(b)) continue;
      if (ch === "ゝ" || ch === "ヽ") { const k = DAKU_B.indexOf(b); c[i] = k < 0 ? b : DAKU_A[k]; }        // 清音で繰り返す(たゞ ではない方)
      else if (ch === "ゞ" || ch === "ヾ") { const k = DAKU_A.indexOf(b); c[i] = k < 0 ? b : DAKU_B[k]; }   // 濁音で繰り返す(たゞ=ただ)
    }
    return c.join("");
  }
  // 踊り字だった位置のうち、その字も直前の字も変換で変わらなかったものを元の踊り字へ戻す。
  function restoreOdoriji(src, text, pieces) {
    let prevSame = false; // 直前の字が出力でも元のまま(長さの変わったトークンの後は不明=false)
    for (const p of pieces) {
      if (p.conv.length !== p.L) { prevSame = false; continue; }
      let c = null;
      for (let k = 0; k < p.L; k++) {
        const at = p.start + k, same = p.conv[k] === text[at];
        if (src[at] !== text[at] && same && prevSame) (c = c || p.conv.split(""))[k] = src[at];
        prevSame = same;
      }
      if (c) p.conv = c.join("");
    }
  }

  // ---- 語句の規則(lexicon.js の SK.PHRASE) ---------------------------------------------
  //   字の並びと前後の字で決まる語句を書き換え、文脈モデル・語の見分けから守る。長さの変わる綴りは SK.spanReplace で置き換える。
  //   表は長いので、頭の 2 字から引く索引を作り、この文に出る語句だけを、表の順に(後の規則が勝つ)当てる。
  let phraseIndex = null;
  function phrasesIn(text, names) {
    if (!phraseIndex) {
      phraseIndex = { all: [...(SK.PHRASE || []), ...(SK.PHRASE_NAMES || [])], from: (SK.PHRASE || []).length, two: new Map(), one: new Map() };
      phraseIndex.all.forEach((r, k) => { const m = r[0].length > 1 ? phraseIndex.two : phraseIndex.one, key = r[0].slice(0, 2); if (m.has(key)) m.get(key).push(k); else m.set(key, [k]); });
    }
    const hit = new Set();
    for (let i = 0; i < text.length; i++) for (const l of [phraseIndex.two.get(text.substr(i, 2)), phraseIndex.one.size && phraseIndex.one.get(text[i])]) if (l) for (const k of l) if (names || k < phraseIndex.from) hit.add(k);
    return [...hit].sort((a, b) => a - b).map((k) => phraseIndex.all[k]);
  }
  // 漢字（かな）の括弧の中の読みか(運動公園（うんどうこうえん）の どうこう は語ではない)。読みは親文字で決める(applyReadings)ので、語句の規則では変えない
  function inReading(text, i) {
    const o = Math.max(text.lastIndexOf("（", i), text.lastIndexOf("(", i));
    return o > 0 && i - o < 60 && /[一-鿿々〆ヶ]/.test(text[o - 1]) && /^[ぁ-ゖー・\s　]+[）)、,\/／]/.test(text.slice(o + 1, o + 80)) && !/[）)、,\/／。]/.test(text.slice(o + 1, i));
  }
  function applyPhrases(text, pieces, names) {
    let at = null; // 位置 → トークンの番号(初めて要る時に作る)
    for (const [lit, conv, prev, next, any] of phrasesIn(text, names)) {
      for (let i = text.indexOf(lit); i >= 0; i = text.indexOf(lit, i + lit.length)) {
        const end = i + lit.length;
        if (prev && !prev.test(text.slice(Math.max(0, i - 12), i))) continue;
        if (next && !next.test(text.slice(end, end + 12))) continue;
        if (!at) { at = new Int32Array(text.length); pieces.forEach((p, k) => at.fill(k, p.start, p.start + p.L)); }
        const a = at[i], b = at[end - 1];
        if (!any && pieces[a].start !== i) continue;
        if (conv && inReading(text, i)) continue;
        let ok = true;
        for (let k = a; k <= b; k++) if (pieces[k].keep || pieces[k].conv.length !== pieces[k].L) ok = false;
        if (!ok) continue;
        const to = conv || SK.fullSizeKana(lit);
        if (to.length !== lit.length) {                          // 長さの変わる綴り(じゅうぶん → じふぶん)
          if (SK.spanReplace(pieces, i, lit.length, to, "phrase")) for (let k = a; k <= b; k++) { pieces[k].t.skHold = true; pieces[k].t.skFix = true; }
          continue;
        }
        for (let k = a; k <= b; k++) {
          const p = pieces[k], c = p.conv.split("");
          for (let j = Math.max(i, p.start); j < Math.min(end, p.start + p.L); j++) c[j - p.start] = to[j - i];
          const c2 = c.join("");
          if (c2 !== p.conv) { p.conv = c2; p.rule = "phrase"; }
          p.cand = false; p.t.skHold = true; p.t.skFix = true;
        }
      }
    }
  }

  // ---- 漢字（かな）の読み仮名 ----------------------------------------------------------
  //   楕円（だえん）・磔刑（たっけい）のような括弧の中の読みは、ルビと同じく親文字で決まる(ruby.js の表)。
  //   括弧の前の漢字の並びを、長い方から順に引く(脳腫瘍（しゅよう）→ 腫瘍)。表で決まらない時は、これまでどおりの変換に任せる。
  const READING = /([一-鿿㐀-䶿々]+)[（(]([ぁ-ゖ]{2,})(?=[）)、，,・　 ])/g;
  //   送り仮名のある語(重い（おもい）・向こう（むこう）)は、読みが同じ送り仮名で終はる時だけ、語ごとの表で決める(楽しい（かも）は読みではない)。
  const READ2 = /([一-鿿㐀-䶿々]+([ぁ-ゖ]{1,3}))[（(]([ぁ-ゖ]{2,})(?=[）)、，,・　 ])/g;
  const READ_NG = new Set("ごうら しばい さえき あこう ごうはら こうら ほうらん とくしょう おしん じんぼう すがい おけつ そくい".split(" "));
  function applyReadings(text, pieces, common) {
    if (!SK.rubyHist || !/[（(]/.test(text)) return;
    READ2.lastIndex = 0;
    for (let q; (q = READ2.exec(text));) {
      const at = q.index + q[1].length + 1, n = q[3].length;
      if (n <= q[2].length || !q[3].endsWith(q[2])) continue;
      let base = q[1], h = null;
      do h = SK.rubyHist(base, q[3], common, true); while (h === null && (base = base.slice(1)).length > q[2].length);     // 長い方から引く(今日重い（おもい）)
      if (h === null && q[1].length - q[2].length > 0 && q[1][q[1].length - q[2].length - 1] === "入" && /^はい(?:[らりるれろ]|っ[たて])/.test(q[3])) h = SK.fullSizeKana("はひ" + q[3].slice(2).replace(/^ろう/, "らう").replace(/^るよう/, "るやう").replace(/^りそう/, "りさう"));
      if (h === null && q[1][q[1].length - q[2].length - 1] === "入" && /^[らりるれろっ]/.test(q[2]) && q[3][n - q[2].length - 1] === "い" && !/^はい/.test(q[3])) {
        const o = at + n - q[2].length - 1, p = pieces.find((p) => p.start <= o && o < p.start + p.L);
        if (p && p.conv.length === p.L) { p.conv = p.conv.slice(0, o - p.start) + "い" + p.conv.slice(o - p.start + 1); p.cand = false; p.t.skHold = p.t.skFix = true; }
        continue;
      }
      if (h === null) continue;
      const ps = pieces.filter((p) => p.start < at + n && p.start + p.L > at);
      if (ps.map((p) => p.conv).join("") !== h && !SK.spanReplace(pieces, at, n, h, "reading")) continue;
      for (const p of ps) p.t.skHold = p.t.skFix = p.t.skRead = true;
    }
    READING.lastIndex = 0;
    let m;
    while ((m = READING.exec(text))) {
      const at = m.index + m[1].length + 1, n = m[2].length;
      let h = null;
      // 親文字で決まる綴りを先に、どの長さでも決まらなければ「その読みの語がどれも同じ綴り」で決める(五浦（ごうら）→ がうら のやうな、別の語しか無い読みは除く)
      for (const strict of [true, false]) for (let i = Math.max(0, m[1].length - 6); i < m[1].length && h === null && (strict || !READ_NG.has(m[2])); i++) h = SK.rubyHist(m[1].slice(i), m[2], common, strict);
      if (h === null) {                                        // 表に無い読みは、見分けのモデル(sense.js)にも当て推量をさせない
        for (const p of pieces) if (p.start < at + n && p.start + p.L > at) p.t.skFix = true;
        continue;
      }
      let cur = "";
      const ps = pieces.filter((p) => p.start < at + n && p.start + p.L > at);
      for (const p of ps) cur += p.conv;
      if (cur !== h && !SK.spanReplace(pieces, at, n, h, "reading")) continue;
      for (const p of ps) { p.t.skHold = true; p.t.skFix = true; }
    }
  }

  // 解析器に渡す。返り値のトークンの字を足すと、必ず元の文になる。
  //   ・絵文字(サロゲートペア)が続くと、解析器は後ろの字を落とし、片割れだけの字や U+0000 では止まる。BMP の 1 字に置き換へて渡し、字は位置で戻す
  //   ・解析器は 、。 の間を一度に解き、時間は長さの 2 乗で増える。1,500 字を超える所は、行の終はり・空白・記号・仮名と漢字の境目で分けて渡す
  const LONG = 1500;
  function tokenize(tokenizer, text) {
    const s = text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF\u0000]/g, "★"), parts = [];
    if (s.length <= LONG) parts.push(s);
    else {
      let from = 0, at = 0;
      for (const seg of s.split(/(?<=[、。])/)) {
        for (let a = 0; seg.length - a > LONG;) {
          const w = seg.slice(a + LONG - 500, a + LONG), last = (re) => { let k = 0, m; while ((m = re.exec(w))) k = m.index + 1; return k; };
          a += LONG - 500 + (last(/\n/g) || last(/\s/g) || last(/[^ぁ-ゖァ-ヺー一-鿿々\uE000a-zA-Z0-9]/g) || last(/[ぁ-ゖ](?=[一-鿿])/g) || 500);
          parts.push(s.slice(from, at + a)); from = at + a;
        }
        at += seg.length;
      }
      parts.push(s.slice(from));
    }
    const tokens = parts.length === 1 ? tokenizer.tokenize(s) : parts.flatMap((x) => tokenizer.tokenize(x));
    let a = 0;
    for (const t of tokens) { const from = a; for (let k = t.surface_form.length; k > 0; k--) a += /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text.substr(a, 2)) ? 2 : 1; t.surface_form = text.slice(from, a); }
    return tokens;
  }

  // ---- 解析: 文字列 → トークンごとの変換結果 -------------------------------------------
  //   返り値 [{ t(kuromoji トークン), start, L, conv, rule }]。convert / convertRun / 評価ツールが共用。
  //   model: 文脈モデルを使うか(true = 既定のしきい値、数値 = しきい値)。
  //   sense: 仮名で書いた語の見分け(sense.js)を使うか(true = 既定、{ tau, keep, noLen } = 指定)。
  //   common: 昔の本に多い綴り(ずゐぶん・どぜう)を優先するか(ruby.js・common-table.js)
  //   names: 仮名で書いた名前も変えるか(names.js・names-table.js)
  SK.analyze = function (text, tokenizer, useFallback, model, sense, common, names) {
    // 入力にある踊り字(いたゞく・こゝ)は解析器が読めない(て|い|た|ゞ|く → 誤って てゐたゞく)。
    // 展開した文(同じ長さ)で解析・変換し、最後に、変わらなかった字だけ踊り字へ戻す。
    const src = text;
    text = expandOdoriji(text);
    const tokens = tokenize(tokenizer, text);
    const spans = historicalSpans(text);
    const pieces = [];
    let si = 0, acc = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      // 位置は表層形を順に足して求める。kuromoji の word_position は、サロゲート対(絵文字・𠮷)や
      // 記号の未知語(⁉。)の後ろで 1 字ずつずれる。
      let start = acc;
      if (!text.startsWith(t.surface_form, start)) { const at = text.indexOf(t.surface_form, start); start = at >= 0 ? at : (t.word_position || 1) - 1; }
      acc = start + t.surface_form.length;
      let keep = false;
      if (spans) {
        while (si < spans.length && spans[si][1] <= start) si++;
        keep = si < spans.length && spans[si][0] <= start;
      }
      const [conv, rule] = keep ? [t.surface_form, ""] : convertToken(tokens, i);
      // フォールバック候補 = 変換されなかった平仮名だけのトークン
      const cand = !!useFallback && !keep && !rule && ALL_HIRA.test(conv);
      pieces.push({ t, start, L: t.surface_form.length, conv, rule, cand, keep });
    }
    // 漢字だけのトークンの直後の送り仮名(SK.OKURI)
    {
      const startsAt = new Map();
      for (const p of pieces) startsAt.set(p.start, p.t.pos);
      const boundary = (pos) => pos >= text.length || startsAt.has(pos);
      const posAt = (pos) => startsAt.get(pos) || "";
      for (let i = 0; i < pieces.length - 1; i++) {
        const p = pieces[i];
        const P = p.t.surface_form;
        if (p.keep || !KANJI_ONLY.test(P) || !/[ぁ-ゖ]/.test(pieces[i + 1].t.surface_form[0])) continue;
        const pos = p.start + p.L;
        let hit = null;
        // 表にある語(類い→類ひ)が 類|い と割れた時: 漢字トークン+直後の仮名で SK.WORD を引く
        for (let L = Math.min(4, text.length - pos); L >= 1 && !hit; L--) {
          const w = P + text.substr(pos, L);
          if (boundary(pos + L) && own(SK.WORD, w) && SK.WORD[w].length === w.length && SK.WORD[w].startsWith(P)) hit = { n: L, conv: SK.WORD[w].slice(P.length) };
        }
        if (!hit) hit = okuriAfter(text, pos, own(OKURI, P) ? OKURI[P] : [], boundary, posAt);
        if (!hit) continue;
        // 対象の文字を持つトークンへ文字単位で書き戻す(長さの変わったトークン・素通しの文には触らない)
        const cover = [];
        for (let j = i + 1; j < pieces.length && pieces[j].start < pos + hit.n; j++) cover.push(pieces[j]);
        if (cover.some((q) => q.keep || q.conv.length !== q.L)) continue;
        for (const q of cover) {
          const c = q.t.surface_form.split("");   // 誤解析に基づく変換(い→ゐ 等)は捨てて元の表記から作る
          for (let k = 0; k < q.L; k++) { const at = q.start + k - pos; if (at >= 0 && at < hit.n) c[k] = hit.conv[at]; }
          const c2 = c.join("");
          if (c2 !== q.t.surface_form) { q.conv = c2; q.rule = "okuri"; q.cand = false; }
          else if (q.start + q.L <= pos + hit.n) { q.conv = c2; q.rule = ""; q.cand = false; }
        }
      }
    }
    if (useFallback) {
      let full = "";
      const mask = [], starts = [];
      for (const p of pieces) { for (let k = 0; k < p.conv.length; k++) { mask.push(p.cand); starts.push(k === 0); } full += p.conv; }
      const full2 = kanaFallback(full, mask, starts);
      let off = 0;
      for (const p of pieces) { const n = p.conv.length, c2 = full2.substr(off, n); if (c2 !== p.conv) { p.conv = c2; p.rule = "fallback"; } off += n; }
    }
    // 小書き仮名→大書き(平仮名)。既に歴史的仮名遣いの文は触らない。
    for (const p of pieces) if (!p.keep) p.conv = SK.fullSizeKana(p.conv);
    applyPhrases(text, pieces, names);
    applyReadings(text, pieces, common);
    // 文脈モデル(任意): 規則と辞書が変えなかった仮名を、前後の文脈から直す(context.js)
    if (model && SK.contextApply) SK.contextApply(text, pieces, model === true ? 0 : model, SK.CONTEXT_OPTS);
    // 仮名で書いた語の見分け(任意): 同音の語のある読み・長さの変はる綴り(sense.js)
    if (sense && SK.senseApply) SK.senseApply(text, pieces, Object.assign({ names: !!names }, sense === true ? null : sense));
    if (SK.commonApply) SK.commonApply(text, pieces, !!common);
    if (names && SK.namesApply) SK.namesApply(text, pieces);
    if (text !== src) restoreOdoriji(src, text, pieces);
    return pieces;
  };

  // ---- 表記の好み(任意): 合略仮名・変体仮名 ---------------------------------------------
  //   style = { ligature, hentaigana, model, sense, common, names, kyuji, kata, oldwords }(model・sense・common・names はSK.analyze に渡すだけ。kyuji は旧字体への変換で kyuji.js が、kata は片仮名の変換で kata.js が、oldwords は戦前の表記の語で oldwords.js が行う)。どちらも語の特定に kuromoji の品詞を使い、迷ったら変えない。
  //   既に歴史的仮名遣いの文(keep)には触らない(旧仮名の 言は|ば 等を助詞 は と誤解析するため)。
  //   合略仮名: 助詞 より → ゟ / 名詞 こと → 𛄣(U+1B123 HIRAGANA DIGRAPH KOTO, Unicode 18)
  //   変体仮名: 助詞 は → 𛂦(者, HA-9) / に → 𛂋(爾・尓, NI-5)。
  //     へ は変えない: 江戸・明治初期の版本では助詞 へ もほぼ普通の へ(江 は主に候文の写本、辺 系はまれ)。
  const LIG_YORI = "ゟ", LIG_KOTO = "\u{1B123}";
  const HENTAI_PARTICLE = { "は": "\u{1B0A6}", "に": "\u{1B08B}" };
  function applyStyle(pieces, style) {
    if (!style || (!style.ligature && !style.hentaigana)) return;
    for (const p of pieces) {
      const t = p.t, s = t.surface_form;
      if (p.keep || p.conv !== s) continue;
      const was = p.rule; p.rule = "style";
      if (style.ligature && s === "より" && t.pos === "助詞") p.conv = LIG_YORI;
      else if (style.ligature && s === "こと" && t.pos === "名詞" && t.pos_detail_1 !== "固有名詞") p.conv = LIG_KOTO;
      else if (style.hentaigana && t.pos === "助詞" && own(HENTAI_PARTICLE, s)) p.conv = HENTAI_PARTICLE[s];
      else p.rule = was;
    }
  }
  // 片仮名の合略仮名 コト → ヿ / トキ → 𛄤(U+1B124) / トモ → 𪜈。漢字片仮名交じり文(平仮名を含まない文)で、
  // 漢字+片仮名の送り仮名に続く時だけ(為スコト・来ルトキ・少クトモ)。kuromoji はこの文体を解析できず、
  // 単独の コト・トキ・トモ は人名や鳥の名(トモさん・トキが飛ぶ)なので、品詞ではなく字の並びで見る。
  const KATA_LIG = { "コト": "ヿ", "トキ": "\u{1B124}", "トモ": "\u{2A708}" };
  function kataLigatures(s) {
    return s.replace(/[^。！？!?\n]+/g, (seg) => /[ぁ-ゖ]/.test(seg) ? seg
      : seg.replace(/(?<=[一-鿿㐀-䶿々][ァ-ヶ]{1,3})(?:コト|トキ|トモ)/g, (m) => KATA_LIG[m]));
  }
  const finish = (s, useOdoriji, style, cuts, map) => {
    if (useOdoriji) s = SK.odoriji(s, cuts, map);
    return style && style.ligature ? kataLigatures(s) : s;
  };
  // 踊り字を使ってよい所の印(SK.odoriji の cuts)を、語 1 つの出力の字ごとに作る
  function cutsOf(p, prev) {
    const m = new Array(p.conv.length).fill(0), f = p.t.surface_form;
    if (m.length) m[0] = /^[とのて]$/.test(p.conv) || (p.conv === "のち" && prev && prev.conv === "その") ? 2 : 1;
    if (p.conv.length === f.length) for (let i = f.indexOf("っ"); i >= 0; i = f.indexOf("っ", i + 1)) if (i + 1 < m.length && !m[i + 1]) m[i + 1] = 3;
    return m;
  }

  // ---- 長さの変わる置き換え(共通) -------------------------------------------------------
  // 元の文の [start, start+n) を s に置き換える。s の長さは n と違ってよく(かじ → くわじ、ラディオ → ラヂオ)、
  // 範囲はトークンの境目に合っていなくてよい。返り値: 置き換えたか。
  //   ・既に歴史的仮名遣いの文(keep)と、範囲の端で長さの変わっているトークンには触らない(false)。
  //     keepOk: 既に歴史的仮名遣いの文でも置き換える(漢字だけの語)
  //   ・同じ長さなら 1 字ずつ書く。違う長さなら、先頭のトークンに「範囲より前の字＋s」、最後のトークンに
  //     「範囲より後ろの字」を持たせ、間のトークンは空にする。head / tail は、元の位置のまま残った字数で、
  //     convertRun が s を範囲の字のあったノードへ、残りを元のノードへ配るのに使う
  SK.spanReplace = function (pieces, start, n, s, rule, keepOk) {
    const end = start + n;
    let lo = 0, hi = pieces.length - 1, first = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (pieces[mid].start + pieces[mid].L > start) { first = mid; hi = mid - 1; } else lo = mid + 1; }
    if (first < 0 || pieces[first].start > start) return false;
    let last = first;
    while (last + 1 < pieces.length && pieces[last + 1].start < end) last++;
    if (pieces[last].start + pieces[last].L < end) return false;
    const plain = (p) => p.conv.length === p.L && !p.span;
    if (!keepOk) for (let i = first; i <= last; i++) if (pieces[i].keep) return false;
    const A = pieces[first], B = pieces[last], a = start - A.start, b = B.start + B.L - end;
    if ((a > 0 && !plain(A)) || (b > 0 && !plain(B))) return false;
    const cont = (p) => !!p && p.span && !p.head && p.conv.length === (p.tail || 0);      // 前の置き換えの続き(うかつ|い)。途中から上書きすると、同じ字が二度出る
    if (cont(A) || cont(pieces[last + 1])) return false;
    let same = s.length === n;
    for (let i = first; i <= last && same; i++) same = plain(pieces[i]);
    if (same) {
      for (let i = first; i <= last; i++) {
        const p = pieces[i], c = p.conv.split("");
        for (let k = 0; k < p.L; k++) { const at = p.start + k - start; if (at >= 0 && at < n) c[k] = s[at]; }
        p.conv = c.join(""); p.rule = rule; p.cand = false;
      }
      return true;
    }
    const tailStr = b > 0 ? B.conv.slice(B.L - b) : "";
    for (let i = first; i <= last; i++) { const p = pieces[i]; p.conv = i === first ? p.conv.slice(0, a) + s : ""; p.head = i === first ? a : 0; p.tail = 0; p.span = true; p.rule = rule; p.cand = false; }
    B.conv += tailStr; B.tail = b;
    return true;
  };

  // 解析から表記の好み・旧字体・片仮名までの共通の手順(convert / convertRun)
  function process(text, tokenizer, useFallback, style) {
    const pieces = SK.analyze(text, tokenizer, useFallback, style && style.model, style && style.sense, style && style.common, style && style.names);
    applyStyle(pieces, style);
    if (style && style.kyuji && SK.kyujiApply) SK.kyujiApply(text, pieces, 0, !!style.common);
    if (style && style.oldwords && SK.oldwordsApply) SK.oldwordsApply(text, pieces, !!style.kyuji, !!style.common);
    if (style && style.kata && SK.kataApply) SK.kataApply(text, pieces);
    return pieces;
  }

  // 1文字列の変換(単独ノード・ルビ読み・単体テスト用)
  SK.convert = function (text, tokenizer, useOdoriji, useFallback, style) {
    if (!tokenizer) return SK.convertString(text);
    const pieces = process(text, tokenizer, useFallback, style);
    let out = "", cuts = useOdoriji ? [] : null;
    pieces.forEach((p, i) => { out += p.conv; if (cuts) for (const x of cutsOf(p, pieces[i - 1])) cuts.push(x); });
    return finish(out, useOdoriji, style, cuts);
  };

  // 長さの変わる語がノードで割れている時の切り方。was の at 字目の切れ目は、now(字の配列)の何字目か: 前後の字の一番合う所、同点なら割合の近い所
  //   (れん|しゅう → れん|しふ・か|じ → くわ|じ・き|ょう → け|ふ)
  function cutAt(was, now, at, lo, hi) {
    const mid = at * now.length / was.length;
    let best = lo, top = -1;
    for (let c = lo; c <= hi; c++) {
      if (Math.abs(c - mid) > 1.5 && hi > lo) continue;
      let n = 0;
      for (let j = -3; j < 3; j++) if (now[c + j] && now[c + j] === was[at + j]) n++;
      if (n > top || (n === top && Math.abs(c - mid) < Math.abs(best - mid))) { top = n; best = c; }
    }
    return best;
  }

  // 複数テキストノードを1語として解析するための「ラン」変換。
  // strings を連結して解析し、出力を元のノード境界へ配り直す。
  //   ・長さが変わらないトークンは元の文字境界どおりに分配(ルビ 買|ふ が綺麗)
  //   ・長さが変わる語は、どのノードにも 1 字は残るように分ける(cutAt)。空にすると、強調が消え、頁がそのノードを外した時に元の字も無くなる。
  //     字がノードより少ない時(き|ょ|う → け|ふ|)だけ、後ろのノードが空になる
  //   ・SK.spanReplace が置き換えた範囲の前後の字は、元のノードへ
  //   trace(省略可): 配列を渡すと、出力に足した順に [ノードの番号, 字数, pieces の要素] を入れる(explainRun 用)
  SK.convertRun = function (strings, tokenizer, useOdoriji, useFallback, style, trace) {
    if (!tokenizer) return strings.map((s) => SK.convertString(s));
    const concat = strings.join("");
    const out = strings.map(() => "");
    if (!concat) return out;
    const starts = [];
    let acc = 0;
    for (const s of strings) { starts.push(acc); acc += s.length; }
    const segOf = (pos) => {
      let lo = 0, hi = starts.length - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    };
    const pieces = process(concat, tokenizer, useFallback, style);
    const cuts = strings.map(() => []);
    let mark = null, off = 0, prev = null;
    const put = (k, x, p) => { out[k] += x; if (mark) { cuts[k].push(...mark.slice(off, off + x.length)); off += x.length; } if (trace) trace.push([k, x.length, p]); };
    if (trace) { trace.pieces = pieces; trace.maps = strings.map(() => []); }
    // 元の [start, start+n) が s になった。サロゲート対(𛄣 等)は割らない
    const share = (start, n, s, p) => {
      const to = [segOf(start)], at = [0], now = Array.from(s);
      for (let i = 1; i < n; i++) { const k = segOf(start + i); if (k !== to[to.length - 1]) { to.push(k); at.push(i); } }
      for (let j = 0, a = 0; j < to.length && a < now.length; j++) {
        const left = to.length - 1 - j, b = left ? cutAt(concat.substr(start, n), now, at[j + 1], a + 1, Math.max(a + 1, now.length - left)) : now.length;
        put(to[j], now.slice(a, b).join(""), p); a = b;
      }
    };
    const cont = (p) => !!p && p.span && !p.head && p.conv.length === (p.tail || 0);      // spanReplace の範囲の続き
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (useOdoriji) { mark = cutsOf(p, prev); off = 0; prev = p; }
      // 文字ごとに配るのは長さが同じ時だけ
      if (p.span) {
        const h = p.head || 0, tl = p.tail || 0, mid = p.conv.length - h - tl;
        for (let i = 0; i < h; i++) put(segOf(p.start + i), p.conv[i], p);
        if (mid > 0) {
          let z = p, k = i; while (!z.tail && cont(pieces[k + 1])) z = pieces[++k];
          share(p.start + h, z.start + z.L - (z.tail || 0) - p.start - h, p.conv.substr(h, mid), p);
        }
        for (let i = 0; i < tl; i++) put(segOf(p.start + p.L - tl + i), p.conv[h + mid + i], p);
      } else if (p.conv === p.t.surface_form || (p.conv.length === p.L && !/[\uD800-\uDFFF]/.test(p.conv))) {
        for (let i = 0; i < p.L; i++) put(segOf(p.start + i), p.conv[i], p);
      } else {
        share(p.start, p.L, p.conv, p);
      }
    }
    return out.map((x, k) => finish(x, useOdoriji, style, cuts[k], trace && trace.maps[k]));
  };

  // 変えた所の訳(設定画面の「変換の訳を見る」)。convertRun と同じ変換をして、変わった語ごとに
  //   { seg, at, len, start, from, to, rules, base, pos, p } を返す。
  //   seg・at・len = 出力のどのノードの、何字目から何字か / start = つないだ元の文での位置 / from・to = 元の字と変えた後の字
  //   rules = 変えた規則(convertToken 等が付けた名前。漢字だけ変わった所は kyuji) / base・pos = 解析器の基本形と品詞 / p = 語の見分けの確率
  //   促音・拗音の大書きだけの所は返さない。
  SK.explainRun = function (strings, tokenizer, useOdoriji, useFallback, style) {
    const trace = [], out = SK.convertRun(strings, tokenizer, useOdoriji, useFallback, style, trace), pieces = trace.pieces || [], at = strings.map(() => 0), where = new Map();
    for (const [k, n, p] of trace) {
      const l = where.get(p) || [], e = l[l.length - 1];
      if (e && e[0] === k && e[1] + e[2] === at[k]) e[2] += n; else if (n) l.push([k, at[k], n]);
      where.set(p, l); at[k] += n;
    }
    const big = (s) => SK.fullSizeKatakana ? SK.fullSizeKatakana(SK.fullSizeKana(s)) : SK.fullSizeKana(s);
    const res = [], src = strings.join("");
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i], t = p.t, spots = (where.get(p) || []).slice(), rules = (p.rule || "").split("+").filter(Boolean);
      let from = t.surface_form, to = p.conv;
      // spanReplace が複数の語をまとめて置き換えた所は、後ろの語も合わせて 1 つにする
      while (p.span && i + 1 < pieces.length && pieces[i + 1].span && pieces[i + 1].rule === p.rule && !pieces[i + 1].head && pieces[i + 1].conv.length === (pieces[i + 1].tail || 0)) {
        const q = pieces[++i]; from += q.t.surface_form; to += q.conv; spots.push(...(where.get(q) || []));
        if (q.conv) break;
      }
      if (big(from) === big(to) || big(src.substr(p.start, from.length)) === big(to)) continue;      // 後の方は、元から踊り字の語(こゝ)
      const han = (s) => s.replace(/[^一-鿿㐀-䶿]/g, "");
      if (han(from) !== han(to) && !rules.includes("oldword")) { if (big(from.replace(/[^ぁ-ゖァ-ヺ]/g, "")) === big(to.replace(/[^ぁ-ゖァ-ヺ]/g, ""))) rules.length = 0; rules.push("kyuji"); }
      const m = /(\d\.\d+)/.exec(p.why || "");
      for (const [seg, a0, n0] of spots) {
        const mp = trace.maps && trace.maps[seg], odo = mp && mp.length > 0, a = odo ? mp[a0] : a0, len = odo ? mp[a0 + n0] - a : n0;
        if (out[seg].length === (odo ? mp[mp.length - 1] : at[seg])) res.push({ seg, at: a, len, start: p.start, from, to, rules, base: t.basic_form && t.basic_form !== "*" ? t.basic_form : t.surface_form, pos: t.pos, p: m && rules.includes("sense") ? +m[1] : 0 });
      }
    }
    return { out, marks: res };
  };

  // --- フォールバック(解析器読み込み前): 手動辞書の最長一致のみ --------------------
  const MAX = 12;
  function convertJapaneseRun(run) {
    const lex = SK.LEXICON || {};
    let out = "", i = 0;
    while (i < run.length) {
      let matched = null;
      const max = Math.min(MAX, run.length - i);
      for (let len = max; len >= 1; len--) {
        const sub = run.substr(i, len);
        if (own(lex, sub)) { matched = sub; break; }
      }
      if (matched) { out += lex[matched]; i += matched.length; }
      else { out += SK.fullSizeSokuon(run[i]); i += 1; }
    }
    return out;
  }
  SK.convertString = function (text) {
    let out = "", buf = "";
    const flush = () => { if (buf) { out += convertJapaneseRun(buf); buf = ""; } };
    for (const ch of text) {
      if (SK.isJapaneseChar(ch)) buf += ch;
      else { flush(); out += ch; }
    }
    flush();
    return out;
  };
})(globalThis.SK);
