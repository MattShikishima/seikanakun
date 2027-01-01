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
  const COUNTER = /^(人|匹|疋|頭|羽|名|人組|人目)$/;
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
  const NEED_NOUN = /^(金|お金|資金|費用|元手|時間|手間|暇|勇気|根気|覚悟|技術|技|力|体力|気力|能力|才能|知識|経験|資格|免許|判子|印鑑|印|道具|材料|人手|助け|必要|もの|物|こと|事|何|なに|コツ|こつ|カード|ビザ|パスポート|証|証明|証拠|理由|慣れ|教養|料|インク|薬|レシート|保険|お釣り|釣り|切符|チケット|電池|根性|センス|許し|傘|餌|えさ|エサ|鍵|燃料|ガソリン|切手|着替え|工具)$/;
  // 〜のいる(勇気のいる仕事・金のいる時)も 要る。人(担当・警備)とも読めるサ変名詞と、もの・こと は除く
  const NEED_NO = /^(?!(?:人手|もの|物|こと|事|何|なに|証)$)/, NEED_SA = /^(?:注意|修理|努力|決断|決意|辛抱|忍耐|許可|予約|準備|説明|練習|申請|証明|装備)$/;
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
  const LIVING = SK.LIVING;                                              // 人や生き物の語で終わる(lexicon.js)
  // tokens[i] から後の文字列(5 語まで)
  const rest = (tokens, i) => tokens.slice(i, i + 6).map(sf).join("");
  // 前の語との間に置いた …… ・、・空白(そこに……いる・誰も、いない)
  //   居る・をる と読めるのは、所や人を受ける助詞の後だけ。間を抜いた並びと、その中の位置を返す。
  //   いる は 要る(旅行に、いるもの・ハンコまで……いるのか)、いて は 痛え・射て と紛れるので、形ごとに条件を足す
  const PAUSE = /^(?:[…―─・‥、 　]|\.\.\.)+$/;
  const ME_YOU = /(?:[私俺僕君]|わたし|あたし|ぼく|おれ|お前|おまえ|おまへ|きみ|あんた|あなた|貴様)$/;
  // い・お から後の続きが 居る・をる の形か(lexicon.js の IRU_TAIL・ORU_TAIL)
  const IRU_TAIL = new RegExp("^い" + SK.IRU_TAIL), ORU_TAIL = new RegExp("^お" + SK.ORU_TAIL);
  // に……いる が 居る と読める、所の語(BBQに、いるのは炭・最後に……いるのは、覚悟だ・明日までに、いるんだ は 要る)
  const PLACE = /(?:[こそど]こ|あそこ|[こそあど]っち|(?<![日月年週最前午])中|(?<!以|年|食)前|[上下奥外内横隣側脇裏表傍端隅底間家室屋館場所店駅園国町村市区県都島山森林川河海浜港庭院校城塔寺社殿堂街路道門窓階席船胸腹心頭空郷宿湖池丘谷宮世夢宅寮]|(?<!最|直|午|食|前|以)後|左|右|近く|遠く|そば|となり|なか|うえ|した|まえ|うしろ|後ろ|いえ|うち|へや|ところ|とこ|むこう|向こう|世界|会社|大学|教室|公園|学校|部屋|廊下|玄関|屋上|ホテル|ベンチ|ベッド|クラス|チーム|グループ|バス|ビル|トイレ|リビング|キッチン|ロビー|カフェ|ホーム|ステージ|テント|ソファ|ベランダ|コタツ|こたつ|エレベーター|エスカレーター|スタジオ|オフィス|アパート|マンション|スーパー|コンビニ|レストラン)$/;
  function acrossPause(tokens, i) {
    let k = i - 1;
    while (k >= 0 && tokens[k].pos === "記号" && PAUSE.test(sf(tokens[k]))) k--;
    const q = tokens[k], pq = tokens[k - 1], gap = tokens.slice(k + 1, i).map(sf).join(""), r = rest(tokens, i), iru = /^いる/.test(r);
    if (!q || k === i - 1 || /^い(?:て(?:座|[てえぇーっッ〜～！!]|まう|まえ|もう[たてろ]|こま)|れ(?!ば)|た[っッー！!]|ま(?![すせし]))/.test(r) || (iru && (!IRU_TAIL.test(r) || /^いるなら/.test(r) || /^いる(?:もの(?!の)|物|書類|道具|袋|お金|材料)/.test(r.replace(/[ 　]/g, ""))) && !/^[てで]$/.test(sf(q)) && !(sf(q) === "に" && /^いる(?:なら|[猫犬女男娘客敵彼俺私僕君皆]|お[前客]|あなた|みんな|仲間|先生|連中)/.test(r)))) return null;
    const joined = [[...tokens.slice(0, k + 1), ...tokens.slice(i)], k + 1], own = before(tokens, k);
    // 先生……いる？・犬……いた。(助詞も無い)
    if (/^(名詞|接頭詞)$/.test(q.pos)) return /^[…‥.]+$/.test(gap) && LIVING.test(before(tokens, k + 1)) && !(iru && (ME_YOU.test(sf(q)) || /^いる[？?][ 　]*[こそあ]の/.test(r))) && !(/^いて/.test(r) && ME_YOU.test(sf(q))) && (/^お/.test(r) || IRU_TAIL.test(r)) ? joined : null;
    if (q.pos !== "助詞" || (ILL.test(sf(pq)) && !/[入出戸窓裏表門河川]口$/.test(own))) return null;
    const alive = LIVING.test(own) || (pq || {}).pos_detail_2 === "人名" || /(?<![前後])者$|(?:[のたるいなうくぬ]|知らぬ)人$/.test(own), p = sf(q);
    const clear = /^(?:い(?:な[いかくけさ]|ま[すせし])|お[らり])/.test(r);               // 要る・痛い とは読めない形
    let ok = false;
    const at = (n, x) => PLACE.test(x) || (n || {}).pos_detail_2 === "地域" || /(?:一緒|いっしょ|滞在|避難|待機)$/.test(x) || LIVING.test(x);
    // 母に、いるって言われた・娘が、いると言うので は 要る
    const told = iru && /^いる(?:って|と|の[？?]?[」』]?と|から捨)(?:言|い[っうわ]|聞|伝|おっしゃ|仰|頼)/.test(r.replace(/[、 　]/g, ""));
    if (told && alive) return null;
    if (p === "に") ok = !iru || (at(pq, own) && !/登山$/.test(own) && !(alive && /^いる(?:のは|なら|から)/.test(r)));
    else if (p === "から") ok = clear || (q.pos_detail_1 === "格助詞" && (pq || {}).pos_detail_1 === "副詞可能" && !(iru && /(?:明日|あした|あす|今日|きょう|来[週月年]|再来[週月年]|今度|次)から$/.test(own + p)));
    else if (/^(しか|だけ|ばかり|まで|でも)$/.test(p)) ok = clear || alive || sf(pq) === "に" || (p === "ばかり" && /[てで]$/.test(own));
    else if (/^(が|は|も|って|と|か|なんて|なんか)$/.test(p)) ok = (sf(pq) === "に" && (!iru || (tokens[k - 2] && tokens[k - 2].pos === "名詞" && at(tokens[k - 2], before(tokens, k - 1)) && !LIVING.test(before(tokens, k - 1))))) || (p === "が" && iru && /(?:何|なに)か$/.test(own)) || (p === "か" && /^(?:誰|だれ|何|なに)$/.test(sf(pq)) && !(/^[何な]/.test(sf(pq)) && /^いる(?:の|ん)?[？?]/.test(r))) || (alive && !(iru && (/^いるなら/.test(r) || (/^[はも]$/.test(p) && /^いる(?![時間限場以])[一-鿿]/.test(r)) || (/^[はも]$/.test(p) && ME_YOU.test(own)) || /誰$/.test(own) && /^いる(?:って|ん)/.test(r))));
    else if (/^[てで]$/.test(p)) ok = q.pos_detail_1 === "接続助詞" && !/[、 　]/.test(gap) && !(iru && /(?:ないで|貸して|ください|下さい|(?:取|と|残し|のこし|持|買)(?:っ?て)(?:おいて|きて)?|といて)$/.test(own + p));
    return ok ? joined : null;
  }
  function itaOk(tokens, i) {
    const n = tokens[i + 2], n2 = tokens[i + 3], end = !n || n.pos === "記号", s = sf(n);
    let k = i - 1;
    while (k >= 0 && tokens[k].pos === "記号") k--;
    const marks = tokens.slice(k + 1, i).map(sf).join(""), q = tokens[k], clause = before(tokens, k + 1);
    const opened = /[「『（(〈《]/.test(marks), joined = !!q && !/[「『（(〈《」』）)〉》。．！？!?]/.test(marks);   // joined: 前の句と 1 つの文
    if (joined && (/を$/.test(clause) || q.pos === "連体詞")) return false;      // 矢を、いた(射た)・この、いたさ(痛さ)
    if (/^[…―─・]/.test(s) && /^[いっ]/.test(sf(tokens.slice(i + 2).find((t) => !/^[…―─・]+$/.test(t.surface_form))))) return false;   // いた……い
    if (sf(tokens[i + 1]) === "たら") return !/^いたらな[くさかけ]/.test(rest(tokens, i));       // もし、いたら(至らない は いたら|ない、至らなくて は い|たら|なく と割れる)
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
  // お金が……いるんだ・お茶、いる？・これ、いる？・いるもの(要る、か 居る か決められない)
  function needPaused(tokens, i) {
    if (/^いる(?:もの|物|分)/.test(rest(tokens, i).replace(/[ 　]/g, ""))) return true;
    if (/^いる[ 　・\/／]+い(?:ない|ません)/.test(rest(tokens, i))) return false;                // お子様　いる・いない
    let k = i - 1;
    while (k >= 0 && tokens[k].pos === "記号" && PAUSE.test(sf(tokens[k]))) k--;
    const q = tokens[k];
    if (!q) return false;
    if (/(?:取って|とって|残して|持って|買って)(?:おいて|きて)?$|(?:取っ|とっ|残し)といて$/.test(before(tokens, k + 1))) return true;                             // 取っておいて……いるから
    if (/(?:人[前分]|人数分|時間|おやつ|どうしても)$/.test(before(tokens, k + 1))) return true;
    if (q.pos === "動詞") return !!q.conjugated_form && /^連用/.test(q.conjugated_form) && /^いる(?:[？?]|の[？?。]|よ|なら)/.test(rest(tokens, i));      // のり、いる？・はさみ、いるの？
    if (q.pos === "名詞") return q.pos_detail_1 !== "副詞可能" && !(q.pos_detail_2 === "人名" && /^[一-鿿々]{2,}$/.test(sf(q)) && !/^(?:小豆|若菜|松明|若布|山葵|胡椒)$/.test(sf(q)) && !/^いる(?:もの|物)/.test(rest(tokens, i))) && !QTY.test(sf(q)) && !counted(tokens, k) && !/(?:[どこそ]こ|あそこ|中|前|上|下|横|隣)$/.test(sf(q)) && !(LIVING.test(before(tokens, k + 1)) && !ME_YOU.test(sf(q)));
    return q.pos === "助詞" && !(sf(q) === "も" && /^(いつ|とて)$/.test(sf(tokens[k - 1]))) && !/^[てで]$/.test(sf(q)) || /ないで$/.test(before(tokens, k + 1));
  }
  const NEED_BARE = /[こそど]いつ$|(?:保証|証|代理|立会|仲介|後見|助っ|付添|添|介)人$|(?:保護|業|医|責任|同伴|介護)者$|[人男女]手$|助手$|(?:^|[^ぁ-ゖ一-鿿])(?:後|あと)$|[何数0-9０-９一二三四五六七八九十百千](?:枚|個|本|冊|つ|杯|台|缶|袋|箱|円)$|(?:人数分|人前|用|おやつ|おつり|大勢用)$|(?:飴|あめ)ちゃん$|(?:芋|いも|豆|まめ|いなり|揚げ|あげ|粥|かゆ)さん$/;
  const lineTo = (tokens, i) => tokens.slice(Math.max(0, i - 24), i).map(sf).join("").replace(/^.*[。．！？!?\n「『」』]/s, "");
  const needBare = (end, r, line = end) => /^いる/.test(r) && ((/^いる(?:もの|物|分(?!か)|だけ(?![でだ。、！…」]|$))/.test(r) && !(/(?:大勢|おおぜい|多勢|多数)$/.test(end) && /^いるもの/.test(r))) || (ME_YOU.test(end) && /^いる(?:[？?]|か(?:な|[？?。]|$))/.test(r)) || NEED_BARE.test(end) || (/(?:[猫犬魚鳥虫]|菓子|誰か|だれか)$/.test(end) && /^いる(?:人|方)/.test(r)) || (/(?:[子仔][猫犬]|金魚|[焼煮]き?魚)$/.test(end) && /^いる(?:[？?]|の[？?])/.test(r)) || (/[一-鿿]とり$/.test(end) || (/(?:^|[^ぁ-ゖ])ここ$/.test(end) && !/^いる(?:から|ので)/.test(r))) || thingFirst(line) ||
    /(?:[うくぐすつぬぶむる]には|ために|(?<!い|て|で|あ)[うくぐすつぬぶむる]のに|するなら|るなら)[、，]?[^、。，．！？!?はがもで]{1,8}$/.test(line));
  // 物の名を先に言って人が続く時は 要る(お茶、お父さんいる？・この鍵、あんたいるんでしょ？)。部室、先輩いる？ は 居る
  const thingFirst = (line) => { const m = /(?:^|[、，])([^、，]*(?:[一-鿿々ァ-ヺー]|これ|それ|あれ|どれ))[、，]([^、，]{1,8})$/.exec(line); return !!m && LIVING.test(m[2]) && !/[たるいなうくむぶぬすつぐ]人$/.test(m[2]) && !LIVING.test(m[1]) && !PLACE.test(m[1]) && !/(?:電車|バス|船|車両|番組|映画|ドラマ|漫画|動画|写真|会議|会|授業|試合|話|チーム|クラス|県|市|町|村|国|今|昔|時|頃|日|朝|昼|夜|晩|夕方|夕べ|[週月年]|放課後|結局|実際|最近|正直|一応|多分|途中|以外|本当|[ァ-ヺー]{3,})$/.test(m[1].replace(/(?:コーヒー|チケット|プリント|アイス|ジュース|クッキー|ケーキ)$/, "物")); };
  function iruOk(tokens, i) {
    const t = tokens[i], pv = tokens[i - 1], nx = tokens[i + 1], s = t.surface_form;
    if (s === "い" && !followsIchidanStem(nx)) return false;
    // 言うといたら・洗うといて(ておく)。う を変えなかった所(skFix)の後の と|い は 居る ではない
    if (s === "い" && sf(pv) === "と" && tokens[i - 2] && tokens[i - 2].skFix && /う$/.test(sf(tokens[i - 2]))) return hold(t);
    // 躊躇いなく・揶揄いました・見境いなく・相違いない・100メートルいない(以内)。これらの語が居ることは無い
    if (s === "い" && nx && /(?:躊躇|揶揄|微笑|嘲笑|流離|相違|見境|遠慮|際限|メートル|キロ|センチ)$/.test(before(tokens, i))) return false;
    // いたらなくて・いたらなさ(至らない)が い|たら|なく|て と割れた形
    if (s === "い" && sf(nx) === "たら" && (!pv || pv.pos === "記号") && /^いたらな(?:く(?!な)|さ)/.test(rest(tokens, i))) return hold(t);
    // いずこ・いずく(何処)が い|ず|こ と割れた形
    if (s === "い" && sf(nx) === "ず" && /^[こく]/.test(sf(tokens[i + 2]))) return hold(t);
    // 〜て いただけません(頂けません)が い|た|だけ|ませ|ん と割れた形。「見て いた だけ です」は 居た
    if (s === "い" && sf(nx) === "た" && sf(tokens[i + 2]) === "だけ" && tokens[i + 3] && /^(ます|ない|ぬ)$/.test(tokens[i + 3].basic_form || "")) return hold(t);
    // 正直いない・友達とかいない・ほとんどいない
    if (s === "い" && pv && nx && nx.basic_form === "ない" && (pv.pos === "副詞" || /^(など|とか|なんか|なんて|正直|あまり|あんまり|ほぼ|全然|まったく|全く|実際|普通|現在|そんなに)$/.test(pv.surface_form))) return true;
    // 蒼|ざめて|いた・蹲|って|いる: 解析器が知らない漢字の動詞の、送り仮名ごと 1 語になった て
    if (pv && pv.word_type === "UNKNOWN" && /^[ぁ-ゖ]+て$/.test(pv.surface_form) && /[一-鿿々]$/.test(sf(tokens[i - 2]))) return true;
    if (pv && sf(pv) === "か" && (/^(?:誰|だれ)$/.test(sf(tokens[i - 2])) || (s === "い" && /^(?:何|なに)$/.test(sf(tokens[i - 2])))) && IRU_TAIL.test(rest(tokens, i)) && !(s === "いる" && /^いる[人方]/.test(rest(tokens, i)))) return (t.skHold = t.skFix = true);          // 誰か(、)いませんか
    const bare = !!pv && (/^(名詞|接頭詞)$/.test(pv.pos) || (/^(動詞|形容詞|感動詞)$/.test(pv.pos) && LIVING.test(before(tokens, i))));      // 助詞の無い 先生|いる・お|化け|いる
    if (t.pos_detail_1 === "非自立" && !(bare && LIVING.test(before(tokens, i)))) return !!pv && pv.pos === "助詞"; // 〜て いる / 〜ては いない
    // 「居て いる」とは言わない。靴は|い|て|い|て は 履いて いて(吐いて・掃いて も同じ)
    if (s === "い" && sf(nx) === "て" && tokens[i + 2] && tokens[i + 2].basic_form === "いる" && tokens[i + 2].pos_detail_1 === "非自立") return hold(t);
    // 文頭・記号の直後: 「います」「いない」と、痛い の叫びではない「いた」
    if (s === "い" && sf(nx) === "ぬ" && (!pv || pv.pos === "記号" || (sf(pv) === "は" && !/^[てで]$/.test(sf(tokens[i - 2]))))) return hold(t);   // 犬(これはいぬです・（いぬ）)。生きてはいぬ は 居ぬ
    // そこに……いる・誰も　いない。いた・いたい は 痛い・至る と紛れるので、に の後の いたの・いたよ・いた時 だけ
    if (pv && pv.pos === "記号" && PAUSE.test(sf(pv)) && !(nx && nx.basic_form === "たい") && !(s === "い" && sf(nx) === "た" && itaOk(tokens, i))) {
      const ap = acrossPause(tokens, i);
      if (!ap && s === "いる" && needPaused(tokens, i)) { t.skNeed = t.skFix = true; return hold(t); }
      if (ap && (sf(nx) !== "た" || ap[0][ap[1] - 1].pos === "名詞" || (sf(ap[0][ap[1] - 1]) === "に" && /^(が|の|ん|から|けど|よ|ね|な|って|ぞ|わ|時|時分|頃|ころ|とき|人|奴|やつ|はず)$/.test(sf(tokens[i + 2]))))) return (s === "いる" && /(?:には|[何に]かが)$/.test(before(...ap)) && (t.skHold = t.skFix = true)) || iruOk(ap[0], ap[1]);
    }
    if (s === "い" && nx && nx.basic_form === "ます" && (!pv || pv.pos === "助詞" || pv.pos === "記号") && /^いま(?:したくし|したい(?!た)|してる|せんたくし|すぐ|すご[くい]|すんで[るい])/.test(rest(tokens, i))) return hold(t);
    if (!pv || pv.pos === "記号") return s === "い" && !!nx && nx.pos === "助動詞" && (/^(ます|ない|ぬ)$/.test(nx.basic_form) || (nx.basic_form === "た" && itaOk(tokens, i) && (t.skHold = t.skFix = true)));   // 文脈モデルに戻させない
    // 40人近くいます・3人以上いた。２週間ほどいた|だく は別
    if (s === "い" && aux0(nx) && /^(以上|以下|近く|ほど|程度|あまり|余り|前後|も)$/.test(pv.surface_form) && counted(tokens, i - 2) && !(sf(nx) === "た" && /^(だ|[いきくけこ])/.test(sf(tokens[i + 2])))) return true;
    // 昭和にいたり・結論にいたり は 至り
    if (s === "い" && sf(nx) === "たり" && sf(pv) === "に" && /(昭和|大正|明治|平成|令和|時代|世紀|現在|今日|結論|年)$/.test(sf(tokens[i - 2]))) return hold(t);
    // 食い|いる(食ひ入る)は 居る ではない
    if (/[食喰]い$/.test(pv.surface_form)) return hold(t);
    // 助詞を落とした会話。人や生き物の後は 居る(先生いるの？・あいついないな・犬いたよ)。後の段(文脈・見分け)に戻させない
    if (bare) {
      const yes = () => (t.skHold = t.skFix = true), no = () => { t.skFix = true; return hold(t); }, end = before(tokens, i), r = rest(tokens, i);
      // 今すぐ・今仕事中 / 俺いてえ(痛)・いてまうぞ・いて座 / いたらない(至) / 一週間いないに(以内) / 立会いない(立ち会ひ)
      const living = LIVING.test(end) || (pv.pos_detail_2 === "人名" && pv.surface_form.length > 1 && !(s === "いる" && (/[ァ-ヺー]$/.test(pv.surface_form) || sf(pv) === "松明")));
      const place = /(?:^|[^ぁ-ゖ]|いま|もう|まだ|ずっと|さっき|さつき)(?:[どこそ]こ|あそこ)$|(?<![一-鿿])(?:隣|後ろ)$/.test(end);
      if (s === "い" && (((living || place || (nx && nx.basic_form === "ます")) && !IRU_TAIL.test(r)) || /^いないに(?!違|ちが|決|きま|等|ひと|越|こし)/.test(r) ||
          /(?:立会|立合|出会|見合|付合|打合)$/.test(end) || (/魚$/.test(end) && /^いたんで/.test(r)) || (/(?:予算|時間|期限|期間|範囲|[日分円月年間])$/.test(end) && /^いない(?:で|か|内|の発)/.test(r)) || (/(?:時間|[日週月年]間|円|分)$/.test(end) && /^いない(?:の|なら|に|で)/.test(r)))) return no();
      if (s === "い" && nx) {
        const word = living || place || (nx.basic_form === "ます" && /方$/.test(end)) || pv.pos_detail_1 === "副詞可能" || (pv.word_type !== "UNKNOWN" && /[一-鿿]{2}$|[ァ-ヺー]$/.test(pv.surface_form));
        if (nx.pos === "助動詞" && /^(ない|ぬ|ます)$/.test(nx.basic_form) && sf(nx) !== "ん" && word && !(nx.basic_form === "ます" && /敵$/.test(end))) return yes();          // 要らない は いら|ない。敵いません は 敵ひません かもしれない
        if ((living || (place && /^(の|ん|よ|？|\?)$/.test(sf(tokens[i + 2])))) && sf(nx) === "た" && !/^(り|って|いた?|だ[いくけ].*|し|わ[らりるれ].*)$/.test(sf(tokens[i + 2]))) return yes();
        if (living && sf(nx) === "て" && nx.pos === "助詞") return yes();
        if ((living || place) && sf(nx) === "たら") return yes();
      }
      // 要る(かもしれない): 俺いる物だけ持つよ・明日いるもの / お前いる？・こいついる？(あげる) / 保証人いるの・業者いる / 子猫いる人 / あと、ここいるよね・後いるのは / 何枚いる・大人用いる？
      if (s === "いる" && needBare(end, r, lineTo(tokens, i))) { t.skNeed = true; return no(); }
      if (s === "いる" && living && !IRU_TAIL.test(r)) return no();
      if (s === "いる" && living && !(nx && /^(ない|ぬ)$/.test(nx.basic_form))) return yes();
      if (s === "いる" && place && /^(の|ん|よ|ね|ぞ|から|？|\?)$/.test(sf(nx)) && !(/そこ$/.test(end) && !/あそこ$/.test(end) && !/^いるの(?:は|[、 　]|誰|だれ)/.test(r))) return yes();
    }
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
    // 物の後の いる は 要る(傘いる？・電池いるよ)
    if (pv.pos === "名詞" && s === "いる" && (/^(一般|サ変接続)$/.test(pv.pos_detail_1) || (pv.pos_detail_1 === "固有名詞" && pv.pos_detail_2 !== "地域" && !(pv.pos_detail_2 === "人名" && !/[ァ-ヺー]$/.test(pv.surface_form)))) && !/[0-9０-９一二三四五六七八九十百千何数].?$/.test(before(tokens, i)) && (/[一-鿿ァ-ヺー]$/.test(pv.surface_form) || (pv.word_type === "KNOWN" && pv.surface_form.length > 1)) && /^(？|\?|よ|の|か|ん|ね|な|じゃん|っけ|なら|って|だろ|でしょ|から|し|わ|ぞ|人|方|日)$/.test(sf(nx))) { t.skFix = true; return hold(t); }
    // 簡単そうでいて・強気でいて・きれいでいたい: で が助動詞 だ の連用形と読まれた所
    if (((s === "い" && aux) || (s === "いよ" && sf(nx) === "う")) && sf(pv) === "で" && pv.pos === "助動詞" && tokens[i - 2] && (tokens[i - 2].pos_detail_1 === "形容動詞語幹" || (/^(そう|さう|よう|やう|みたい)$/.test(sf(tokens[i - 2])) && tokens[i - 2].pos === "名詞")) && !/^いて(?:座|[えぇ])/.test(rest(tokens, i))) return true;
    if (pv.pos !== "助詞" || !IRU_PREV.test(pv.surface_form)) return false;
    // 仕事でいる物・学校でいるもの は 要る
    if (s === "いる" && sf(pv) === "で" && pv.pos_detail_1 === "格助詞" && tokens[i - 2] && tokens[i - 2].pos === "名詞" && !LIVING.test(before(tokens, i - 1)) && /^いる(?:物|もの(?![のだで])|書類|道具|材料)/.test(rest(tokens, i))) return hold(t);
    // 頭が|い|たい・目に|い|たい は 痛い
    if (s === "い" && nx && nx.basic_form === "たい" && ((pv.surface_form === "が" && !PERSON.test(sf(tokens[i - 2]))) || (/^[にで]$/.test(pv.surface_form) && ILL.test(sf(tokens[i - 2]))))) return hold(t);
    // 1字の語幹「い」は の・と の後では他の語の断片が多い(立ちの|い|て=退いて、結び目と|い|て=解いて)
    if (s === "い" && /^(の|と)$/.test(pv.surface_form)) return false;
    if (s === "いろ") return /^(に|で|て|って)$/.test(pv.surface_form);   // 「色」の誤解析(銀のいろ)を避ける
    const pp = tokens[i - 2];
    // 扉を開けるには鍵がいる・勝つためには金がいる は 要る
    if (s === "いる" && pv.surface_form === "が" && pp && pp.pos === "名詞" && !LIVING.test(before(tokens, i - 1)) && !PERSON.test(sf(pp)) && !ANIMAL.test(sf(pp)) && pp.pos_detail_1 !== "代名詞" && pp.pos_detail_2 !== "人名" && /(?:[うくぐすつぬぶむる]には|ためには?|のには?)[、，]?[^、。，．！？!?]{1,8}が$/.test(lineTo(tokens, i))) { t.skFix = true; return hold(t); }
    // 行の初めの はいる・はいれ は 入る
    if (pv.surface_form === "は" && /^(いる|いれ)$/.test(s) && (!pp || /^[\s　、。！？!?…]+$/.test(sf(pp)))) return hold(t);
    // 「部屋には いる / 中へは いる」は に+入る(はいる)の誤分割がある。「〜せずには いられない」は別
    const ppp = tokens[i - 3];
    //   いるにはいる は、前の いる と同じに
    if (s === "いる" && pv.surface_form === "は" && sf(pp) === "に" && ppp && sf(ppp) === "いる" && i > 3) return convertVerb(tokens, i - 3)[0] === "ゐ" || /(?:人|匹|誰|だれ)か$/.test(before(tokens, i - 3));
    //   がっ|こう|に|は|いる のように、前の語が名詞と読まれなかった所も同じ
    if (s === "いる" && pv.surface_form === "は" && /^(に|へ)$/.test(sf(pp)) && !/^(ず|ずに)$/.test(sf(ppp))) return hold(t);
    //   に|は|い には た・ます・ない が続く形だけ(そこにはいた・誰もここにはいません)。無料にはいた|し(致し)は別
    //   足に|は|い|た(履いた)・地面に|は|い|た(吐いた) も別
    if (pv.surface_form === "は" && pp && /^(に|へ)$/.test(pp.surface_form) && ppp && ppp.pos === "名詞" &&
        !(pp.surface_form === "に" && !ILL.test(ppp.surface_form) && !/(地面|床|道|庭|トイレ)$/.test(ppp.surface_form) && s === "い" && nx && nx.pos === "助動詞" && !(sf(nx) !== "ない" && /^(し|だ|る|ち)/.test(sf(tokens[i + 2]))))) return false;
    if (s === "いる" || s === "いれ") {
      // 基本形・仮定形は 要る と同形。主語が無生物・サ変名詞なら 要る とみて見送る
      if (pv.surface_form === "の" && pp && pp.pos === "名詞" && (NEED_SA.test(pp.surface_form) || (NEED_NOUN.test(pp.surface_form) && NEED_NO.test(pp.surface_form)))) { t.skFix = true; return hold(t); }
      if (/^(が|は|も)$/.test(pv.surface_form) && pp && pp.pos === "名詞" &&
          NEED_NOUN.test(pp.surface_form) && !/^(もの|物|こと|事|何|なに)$/.test(pp.surface_form)) { t.skFix = true; return hold(t); }
      if (/^(が|は|も)$/.test(pv.surface_form) && pp && pp.pos === "名詞" &&
          (pp.pos_detail_1 === "サ変接続" || NEED_NOUN.test(pp.surface_form))) return /^(もの|物|こと|事|何|なに)$/.test(pp.surface_form) ? false : hold(t);
    }
    return true;
  }

  // ---- ウ音便(西の言葉) ---------------------------------------------------------------
  // 言うとった・買うたる・言うとんねん・洗うといた の う は ふ にしない。解析器は後ろを とっ|た・と|ん|ねん・とい|た のように
  // まちまちに割るので、1 トークンではなく、つないだ文字列で見る。助詞の と・連体形の後の語(言うと、こうやって・使うと、くれた・使うたれ・
  // 会うたった一人・とっておき・とんかち・らんぷ・いたわる)と紛れるので、後ろに来る字まで決まっている形だけを並べる
  const U_END = "[。！!？?」』…～〜ー♪♡]|$";
  const U_ONBIN = new RegExp("^(?:" + [
    "とっ(?:た|て(?!も|お[きい]|つ[きけ]|[がを]|い(?=的|き)|の(?!う))|とる|と(?=[？?。」]|$|よ))", "とつ(?:た(?![わえなう])|て(?!も|おき))", "とっても(?:え[えぇ]|聞か|始ま|しゃあ|あかん|無駄)", "とら(?:ん(?!らん|ぼう|どせる|ぷ|く(?!せ)|ち|にんぐ|だむ|ぽ|な[ーあ])|へん|ず|れ(?=ま(?:した|す)|た[。！」]))",
    "とん(?:ね[んや]|の|か(?!つ|ち|ん)|で(?=[。！!…」]|$|、(?!は[ねし]|跳|飛|と[びん]|逃|にげ|走|回|まわ)|え|わ|な)|な(?=よ|[。！!」]|$)|じゃ(?!く|う)|ぢや)", "とる(?!すばん|いべつ|い(?:[はもを]|じ(?!ゃ))|り|す[にをだで]|[ーう]る)", "とり(?=ま[すしせ]|ゃ)", "とろうが(?=[、。！!」…]|$)", "とれ(?=[、。！!…」]|$|[やよ](?=[。！!」]|$))",
    "とくれ(?=[、や]|よ(?!ん)|な(?=[。！!」はん])|ん(?=[か。？?])|まへん|" + U_END + ")",
    "とく(?:わ(?=[、よ]|い(?=[。！!」]|$)|な(?=[。、！!」]|$)|" + U_END + ")|で(?=[、え]|" + U_END + ")|よ(?!く|う)|ね(?!く)|か(?=[、らて]|な(?=[。、！!？?」…]|$)|" + U_END + ")|ぞ|が(?=、)|な(?=[よ。！!」]|$)|けど|さかい|" + U_END + ")",
    "とこう(?=か(?=、|な(?!し)|" + U_END + ")|[ねやぜよ](?=" + U_END + ")|" + U_END + ")", "とかん(?:と(?=[、。！!」…一-鿿]|$|あか|いか|いけ|なら|あと|忘|怒|困|遅|だめ|ダメ)|か(?!ん|く|い[をにで]))", "とかな(?:あか|いかん|い(?:と|かん)(?=[、。！!」…]|$|あか|いか|いけ|なら|だめ|困)|なら)",
    "とき(?:や(?=[。！!」]|$|、(?=損|得|お得|安|今|絶対|ぜったい|早|はよ|ほんま))|なはれ|なさい|ます(?!ま)|まし(?=た|ょ))",
    "といた(?=ほう|方|はず(?!み)|[。、！!？?」…]|$|ん(?:や|です|だ(?=けど|よ|が|から)|で(?=[、。！!」]|$))|で(?!す)|わ(?=[。、！!？?」…よな]|$)|よ|ぞ|から|けど|さかい|や(?=ろ|ん|" + U_END + ")|る(?!ところ|所|まで)|ろ|ら(?!な|し)|げ[るたて]|った|って(?:[。！!」や]|$))",
    "といて(?=[、くやねはほよ一-鿿]|な(?!い|く|か)|もら|あげ|おくれ|いただ|え[なや]|から|ん(?=[かね])|" + U_END + ")",
    "といで(?=[。！!」やよなね]|$)", "とけ(?:[よや](?![うご])|ば(?=よ[かい]|ええ|良|いい|[、。]|大丈夫|安心|間違い)|って(?=[。、！!？?」…言]|い[うわっ]|$)|へん|(?=[。！!」…]|$))", "ちょ(?:る|っ[たて]|ら[んれ]|れ|い(?:て|た)|け(?=[。！!よ」]|$)|く(?=[。れよけわ]|$))", "ちゃ(?:っ[たて]|る|(?=い[けか]ん|いけ[なま]|だめ|ダメ|なら[んな])|ろう(?=[かとぞ。！!…」]|$)|ら(?=[んな])|り(?=ま[すし]))",
    "た(?:ろ(?=[か。！!」]|$)|る(?=[わかねよぞでな一-鿿]|ん(?=[やか。？?」]|けど|で|ね|$)|から|けど|さかい|" + U_END + ")(?!から[がに]|で[^。！!」]|か[らつ]?[をに])|れ(?=[！!」]|や(?=[。！!」]|$)|よ(?=[。！!」]|$)|$)|った(?=[わぞ、]|で(?!す)|ん[やだで]|から|のに|のや|けど|さかい|やろ|" + U_END + ")|って(?!の(?:願|望|頼|希望|要望|お|ご|ねが|のぞ|たの|申))|げ[るたて]|かて|らし(?=[いくか])|そう(?=な(?![かい])|じゃ|や)|ん(?=[やか](?![いを])|は(?=[一-鿿、]|だれ|どこ|どう|なん|いつ|わし|おれ|うち)|じゃ|ぢや|だ(?!ん)|" + U_END + ")|か(?=[。？?」…覚知]|$|わか|分か)|こと(?=[がはもあのな]))",
    "て(?=え[なや]|たも)"
  ].join("|") + ")");
  const following = (tokens, i, n = 6) => { let r = ""; for (let k = i + 1; k < tokens.length && k <= i + n; k++) r += tokens[k].surface_form; return r; };
  // 後ろの字だけでは決まらない形は、ておく・てやる の付きやすい動詞に限る(使うたれ・食欲を誘うたれ は たれ、戦うときや は 時や、
  //   会うとかないと・使うとかないと は とか、こう使うとこう・会うといてほしくなる は と)
  const TEOKU = /^(言う|いう|買う|かう|洗う|あらう|払う|はらう|習う|ならう|縫う|ぬう|拾う|ひろう|貰う|もらう|しまう)$/, TEYARU = /^(?:(?:笑|歌|祝|狙|奪|救|雇|養|食|食ら)う|わらう|うたう|くらう|てつだう)$/;
  const onbinAfter = (tokens, i) => {
    const after = following(tokens, i), b = tokens[i].basic_form || "";
    if (!U_ONBIN.test(after)) return false;
    if (after.startsWith("たれ")) return TEOKU.test(b) || TEYARU.test(b);
    if (after.startsWith("とこう")) return !/^(?:似?合う|あう|違う|ちがう)$/.test(b) && !/(?:こう|こ[こをが]+)$/.test(before(tokens, i));
    if (/^と(?:かない|れ|られ)/.test(after)) return TEOKU.test(b);
    if (/^といて(?:ほ|もら)/.test(after)) return !/^(?:.*[会合逢遭]う|あう|違う|ちがう)$/.test(b);
    if (after.startsWith("ときや")) return TEOKU.test(b) && !/(?:のは[^。]*|が|こそ[^。]*)$/.test(before(tokens, i));
    return true;
  };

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
    if (pv && pv.pos === "記号" && PAUSE.test(sf(pv)) && ((basic === "おりる" && s === "おり" && nx && nx.basic_form === "ます") || (cls === "5" && s === "いる"))) {
      const ap = acrossPause(tokens, i);
      if (s === "おり" && sf(nx) === "ましょ") { hold(t); return s; }                                                                     // 川原に、おりましょうか
      if (ap && s === "おり") return /^[てで]$/.test(sf(ap[0][ap[1] - 1])) ? sure(t, "をり") : convertVerb(...ap);          // お待ちして……おりました
      if (!ap && (s === "おり" ? /(?:[はがもをでら]|から)[…―─・‥、 　.]*$/.test(tokens.slice(0, i).map(sf).join("")) : needPaused(tokens, i))) { t.skFix = true; hold(t); return s; }      // 階段を……おります(降りる)・許可が、おりません
      if (ap && /^(に|は|も|が)$/.test(sf(ap[0][ap[1] - 1])) && !NEED_NOUN.test(sf(ap[0][ap[1] - 2]))) return "ゐる";      // 解析器が 要る(五段)と読んだ形
    }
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
    if (cls === "5" && basic === "いる" && s === "いる" && pv && pv.pos === "名詞" && (LIVING.test(before(tokens, i)) || needBare(before(tokens, i), rest(tokens, i), lineTo(tokens, i)))) return iruOk(tokens, i) ? "ゐる" : s;
    if (cls === "5" && basic === "いる" && s === "いる" && pv && pv.pos === "名詞" && COUNTER.test(pv.surface_form) && needed(tokens, i)) { hold(t); return s; }
    if (cls === "5" && basic === "いる" && s === "いる" && pv && pv.pos === "名詞" && (counted(tokens, i - 1) || /^(多く|大勢|おおぜい|誰か|何人か)$/.test(pv.surface_form))) return "ゐる";
    // 近くに|いて|たら・こっちも|いて|る(居てる。関西弁)
    if (cls === "1" && basic === "いてる" && pv && ((pv.pos === "助詞" && /^(に|も|が)$/.test(pv.surface_form)) || (pv.pos === "名詞" && LIVING.test(before(tokens, i)) && IRU_TAIL.test(rest(tokens, i))))) return sure(t, "ゐ" + s.slice(1));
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
    if (basic === "いたむ" && s === "いたん" && /^(だ|です|でし|でしょ)$/.test(sf(nx)) && pv && pv.pos === "名詞" && LIVING.test(before(tokens, i)) && !/魚$/.test(sf(pv))) return sure(t, "ゐたん");      // 客いたんだ(魚いたんだ は 傷んだ)
    if (basic === "いたむ" && s === "いたん" && /^(だ|です|でし|でしょ)$/.test(sf(nx)) && pv && pv.pos === "助詞" && (!tokens[i + 2] || /^(助詞|助動詞|記号)$/.test(tokens[i + 2].pos) || sf(tokens[i + 2]) === "よっ") &&
        !ILL.test(sf(tokens[i - 2])) && (pv.surface_form === "に" || (/^(が|も|は|と)$/.test(pv.surface_form) && PERSON.test(sf(tokens[i - 2]))))) return sure(t, "ゐたん");
    if (basic === "いたむ" && s === "いたん" && sf(nx) === "で" && sf(pv) === "が" && PERSON.test(sf(tokens[i - 2]).replace(/隊$/, "者")) && !ILL.test(sf(tokens[i - 2])) && !/^(い|る|は|も|し)/.test(sf(tokens[i + 2]))) return sure(t, "ゐたん");
    if (cls === "5" && basic === "おる") {
      // 〜て おります / ここに おる。折る も をる。直前が助詞の時だけ(語の断片「お」や複合の後項は見送る)
      //   おり|た・おり|て は 降りる(五段なら おった・おって)
      if (s === "おり" && /^(た|て|たり|たら)$/.test(sf(nx))) return s;
      // そこに……おらんな・野々宮さんは、おらんぜ・先生おるか
      //   おっ|て は 追って(犬が……おってくる)、おった布 は 織った、おっせえ・おっはよー は別の語。人や生き物の後では、居った と決まる終わりだけ
      if (s.length >= 2 && pv && pv.pos === "記号" && PAUSE.test(sf(pv))) {
        const ap = acrossPause(tokens, i), p = ap && sf(ap[0][ap[1] - 1]);
        if (ap && !/(から|階段|電車|バス|車|山|駅)/.test(before(...ap)) && (ORU_TAIL.test(rest(tokens, i)) || (s === "おっ" && p === "に" && !/^おって[きくこ]/.test(rest(tokens, i)))) && !(/を[^。！？!?]{0,12}$/.test(lineTo(tokens, i)) && !/[てで]$/.test(p))) return s === "おっ" ? "を" + s.slice(1) : sure(t, "を" + s.slice(1));
        if (!ap && s === "おり" && /[はがもを][…―─・‥、 　.]*$/.test(tokens.slice(0, i).map(sf).join(""))) return sure(t, s);       // 許可が、おりません
      }
      if (/^お[らるっ]$/.test(s) && pv && pv.pos === "名詞" && LIVING.test(before(tokens, i))) return ORU_TAIL.test(rest(tokens, i)) ? sure(t, "を" + s.slice(1)) : ((t.skFix = true), hold(t), s);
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
    if (s === "いい" && basic === "いう" && /^(です|でし|でしょ|だろ|ね|よ|なあ|けど|けれど|のに|ん|の|わ)$/.test(sf(nx))) { hold(t); return s; }      // 合うといいですね
    // 行こう: 〜で・に・へ の後は 憩う ではない
    if (s === "いこ" && basic === "いく" && startsU(nx) && pv && /^(で|に|へ)$/.test(pv.surface_form)) return sure(t, "いか");
    // 〜を|さそ|う: 刺さう・差さう か 誘ふ か、前の語で決まるもの(lexicon.js)のほかは変えない。さそうと|する・思う、さそうだ。 は 刺さう
    if (s === "さそ" && basic === "さす" && sf(nx) === "う" && /^(?:を|も|へ|また|でも|だれか|誰か|どうやって)$/.test(sf(pv)) && !/^(?:と|として|とし|とする)$/.test(sf(tokens[i + 2])) && !/^だ(?:[。、！!？?…」]|$)/.test(following(tokens, i + 1))) { hold(t); return s; }
    let jimau = false;
    if (/^(ちゃう|じゃう)$/.test(basic) && kana) {
      t.skHold = true;
      if (/^(ちゃ|じゃ)い$/.test(s) && nx && nx.basic_form === "られる") return s === "ちゃい" ? "ちゃゐ" : "ぢゃゐ";      // 話しちゃ|いられない(ては居られない)
    }
    // 死ん|じまう・脱い|じまう(〜でしまふ)は ぢまふ。食い|じまい(仕舞ひ)は じまひ のまま。なん|じまえ は 何時前(じまへ)、肯ん|じまい は まい
    if (basic === "じまう" && pv) {
      if (pv.pos === "動詞" && pv.basic_form !== "なる" && (/ん$/.test(sf(pv)) || (/い$/.test(sf(pv)) && /ぐ$/.test(pv.basic_form)))) {
        t.skHold = true;                                                                                     // 文脈モデルは じまつた に戻しがち
        if (cf === "未然形" && /^[あぁア]/.test(sf(nx))) return "ぢまわ";                                        // 死んじまわあ(しまふわ)
        jimau = true;
      } else if (/ん$/.test(sf(pv))) return s === "じまえ" && sf(pv) === "なん" ? "じまへ" : s;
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
          // 朝に飲むといい・元気だといい10のこと(句点が無い)。厭だといい出す は 言ふ
          if (s === "いい" && basic === "いう" && sf(pv) === "と" && (!nx || nx.pos === "記号" || /^[0-9０-９]/.test(sf(nx))) && tokens[i - 2] && (/^(?:動詞|形容詞)$/.test(tokens[i - 2].pos) || (tokens[i - 2].pos === "助動詞" && tokens[i - 2].conjugated_form === "基本形" && !/^(?:う|よう)$/.test(sf(tokens[i - 2]))))) hold(t);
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
    if (jimau) stem = "ぢま";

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
          if (onbinAfter(tokens, i)) sure(t, s);
          else if (!/^(て|た|たり|たら|ても|ては|てる|てん)$/.test(sf(nx))) end = "ふ" + end.slice(1);
        } else if (cf === "連用形" && c === "い") end = "ひ" + end.slice(1);
        else if (cf === "未然形" && c === "わ") end = "は" + end.slice(1);
        else if ((cf === "仮定形" || cf === "命令ｅ") && c === "え") end = "へ" + end.slice(1);
        // 連用タ接続: 促音便 買っ→買つ(下で大書き化) / ウ音便 言う(て)→言う のまま
        else if (cf === "連用タ接続" && c === "う" && (onbinAfter(tokens, i) || (kana && stemLen >= 2 && /^(て|た)$/.test(sf(nx))))) sure(t, s);
        else if (cf === "連用タ接続" && c === "う" && /^ちゃ(?:わん|いろ|のま|づけ|ばしら|がし)/.test(following(tokens, i))) end = "ふ" + end.slice(1);     // 使うちゃわん(茶碗)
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
  // 終助詞 よ を伸ばした よう(寒いよう・もうだめだよう！・行くよう！)か。違えば false(様 = やう)、そうか、決められない時は true(よう のまま)
  //   だ・です・う・〜のよ・〜なよ・命令の形 の後は 様 ではありえない。ほかは 様 の方がずっと多い(遅れないよう。・人気は高いよう。・ご無事でありますよう)ので、
  //   叫びと分かる印のある所だけ。せりふ(「」の中)では、気持ちや体の感じ(寒い・帰りたい・おなかがすいた)、したくてもできないこと(歩けない・終わらない)、
  //   〜ちゃう、おばけが来る、それ 1 語だけの文。せりふの外と（ ）の中(注記の方が多い)では、それ 1 語だけの文(もう帰りたいよう！)にほぼ限る。
  //   せりふの中でも、他人のこと(彼女は頭が痛いよう)、控えめな見立て(少し辛いよう)、指図(九時までに寝るよう！・押さないよう！)、伝聞(「…よう」と警察は話す)、
  //   落ち着いた言葉の続く所(電車が来ないよう。事故かしら)は 様。指図になる動詞は数え切れないので、叫びになる動詞の方を並べる。
  //   気持ちの語のほかは、後に文が続くなら、それが助けを求める文か同じ叫び(YO_PLEA)の時だけ叫びとみる(血が止まらないよう。どうしよう / 血が止まらないよう。医者を呼べ)。
  //   「、」の前は目的の 様 が多い(寂しくないよう、・よく眠れるよう、・見つからないよう、)
  const YO_END = /^(?:[。、！？!?…‥」』）)～〜ー♪♡☆―─ \t　\n\u2600-\u27bf\ud83c-\ud83e★]|[（(](?:笑|泣|涙|汗|怒)|[wｗ笑泣]+(?![a-zａ-ｚぁ-ゖ一-鿿])|っ(?:[。！!…」』～〜]|$)|ぅ|う(?:[。、！!…」』]|$)|$)/;
  // 感じる当人にしか言えない形容詞(〜が の人が主語になる。娘が嬉しいよう)と、相手や物にも言うもの(弟が怖いよう・荷物が重いよう・妹が欲しいよう は当人の叫び)
  const FEEL_SELF = /^(痛い|いたい|寒い|さむい|暑い|熱い|あつい|眠い|ねむい|眠たい|ねむたい|苦しい|くるしい|寂しい|淋しい|さびしい|さみしい|悲しい|かなしい|辛い|つらい|嬉しい|うれしい|楽しい|たのしい|痒い|かゆい|だるい|しんどい|恥ずかしい|はずかしい|悔しい|くやしい|まぶしい|眩しい|くすぐったい|心細い)$/;
  const FEEL = new RegExp(`${FEEL_SELF.source}|^(怖い|恐い|こわい|重い|おもい|ひどい|おいしい|美味しい|欲しい|ほしい|たい)$`);
  const JOY = /^(楽しい|たのしい|おいしい|美味しい|嬉しい|うれしい)$/;
  // ほかの形容詞で、見立てには使わず、口をついて出るもの。遠い・高い・古い・少ない・いい などは、見て言うことの方が多い
  const YO_ADJ = /^(くらい|暗い|やばい|ずるい|うるさい|すごい|つめたい|冷たい|きたない|汚い|くさい|臭い|にがい|苦い|まずい|不味い|からい|しょっぱい|すっぱい|きつい|きもちわるい|気持ち悪い|めんどくさい|面倒くさい|かわいい|可愛い|かっこいい|えらい|むずかしい|難しい)$/;
  const TIRED = /^(疲れる|つかれる|くたびれる|負ける|まける|飽きる|あきる|困る|こまる|転ぶ|ころぶ)$/;
  const GOING = "行く|いく|やる|食べる|たべる|飲む|のむ|帰る|かえる|寝る|ねる|起きる|おきる|遊ぶ|あそぶ|あげる|言う|いう|できる|出来る|わかる|分かる|見える|みえる|聞こえる|きこえる|歩ける|あるける|帰れる|かえれる|頑張る|がんばる|頼む|たのむ|始める|はじめる", COMING = "来る|くる|出る|でる|落ちる|おちる|逃げる|にげる|死ぬ|しぬ|壊れる|こわれる|溶ける|とける|消える|きえる|溺れる|おぼれる|倒れる|たおれる|沈む|しずむ";
  const CRY_VERB = new RegExp(`^(?:${GOING})$`), CRY_COME = new RegExp(`^(?:${COMING})$`);
  const CRY_TA = new RegExp(`^(?:${GOING}|${COMING}|終わる|おわる|忘れる|わすれる|なくす|無くす|落とす|おとす|間違える|まちがえる|見つける|みつける|会う|会える|勝つ|かつ|受かる|当たる|もらう|着く|つく|ある|いる|見つかる|みつかる|届く|とどく|入る|はいる|沸く|わく|咲く|さく|かなう|叶う|伸びる|のびる)$`);
  // しくじり・手がら。もう・やっと が付いても当人のこと(もう帰ったよう・もう死んだよう は人のこと)
  const MY_TA = /^(終わる|おわる|忘れる|わすれる|なくす|無くす|落とす|おとす|間違える|まちがえる|見つける|みつける|会える|勝つ|かつ|受かる|着く|つく|できる|出来る|わかる|分かる|食べる|たべる|飲む|のむ)$/;
  // 〜ない が、できない・困る意になる動詞。ほかの 〜ないよう！ は指図(走らないよう！)か願い
  const CANNOT = /^(できる|出来る|わかる|分かる|判る|知る|しる|いる|来る|くる|見える|みえる|聞こえる|きこえる|足りる|たりる|終わる|おわる|届く|とどく|治る|直る|なおる|やむ|止む|(?:歩|行|飲|読|書|泳|走|眠|動|帰|勝|会|言|登|脱|取|弾|歌|買|払|笑|座|待|話|解|抜|思い出|追いつ)[けげせてねべめれえ]る|(?:ある|い|うご|およ|ぬ|つづ)[けげ]る|(?:のめ|よめ|はしれ|ねむれ|かえれ|かて|まて|のぼれ|とれ|もて|はいれ|すわれ|おもいだせ|はなせ|あえ)る)$/;
  const CANNOT_GA = /^(開く|あく|ひらく|動く|うごく|止まる|とまる|見つかる|みつかる)$/;
  const CRY_MASU = /^(違い|ちがい|わかり|分かり|判り|知り|しり|行き|いき|やり|し|食べ|たべ|言い|聞き|信じ|頑張り|がんばり|帰り|起き|て|てい|い)$/;
  const YO_WISH = /どうか|早く|はやく|ちゃんと|しっかり|きちんと|もっと|どうぞ|くれぐれも|[決け][っつ]?して|二度と|必ず|かならず|なるべく|できるだけ|出来るだけ|絶対に|今後|直ちに|ただちに|早々に|早めに|速やかに|全員|各自|皆さ[んま]|みなさ[んま]|(?:合格|成功|優勝|勝利|回復|完治|上達|実現|完成|当選|入賞|昇進|出世|繁盛|復活|再会|到着)し?$/;
  const YO_POLITE = /(?:お|ご|御)[^、。]{1,6}(?:に?な[らりるっさ]|くださ|下さ)|なさ[いるっれら]|お加減|よろし|祈り|願い(?!し)|なされ|くださ|下さ|いらっしゃ|召[さし]|参[るりら]|お忘れ|お怪我|殿|様[がはの、]|さま[がはの、]|ご存[じ知]|お変わり/;
  const ME = "(?:ぼく|ボク|わたし|わたくし|あたし|あたい|おれ|オレ|うち|僕|私|俺)", YO_ME = new RegExp(`${ME}(?:は|も|が|って|、)`);
  // ほかの人や生き物のこと。この子、 は呼びかけではないので、は が無くても同じ。お母さん、 は呼びかけかもしれない
  const YO_WHO = "(?:彼女|彼|かのじょ|(?:[あこそ]の|うちの)[人子方]|[あこそ]いつ|先方|相手|敵|犯人|父|母|兄|姉|弟|妹|祖[父母]|夫|妻|主|主人|旦那|息子|娘|(?<![椅菓格障梯調様帽餃冊扇団玉硝])子|子ども|子供|こども|赤ちゃん|赤ん坊|たち|達|人|者|客|選手|先生|先輩|後輩|生徒|学生|員|さん|さま|様|ちゃん|くん|君|殿|犬|猫|鳥|馬|ネコ|イヌ|いぬ|ねこ|奴ら?|(?<!お)やつら?|[あこ]やつ|追っ?手|みんな|皆|衆|ママ|パパ)";
  // 話し相手(聞き手)。おぬし、 は呼びかけでも、その人のことを言う。あなた、・お前、 は後の文で決める(YO_REST)
  const YO_YOU = "(?:おぬし|お主|そなた|そち|貴様|きさま|お前さん|お前|おまえ|あんた|あなた|きみ)";
  const YO_OTHER = new RegExp(`(?:${YO_WHO}|${YO_YOU})(?:に|と|で)?(?:は|も|って|まで)|${YO_YOU}が|(?:彼女|彼|かのじょ|(?:[あこそ]の|うちの)[人子方]|赤ちゃん|赤ん坊|奴ら|やつら|おぬし|お主|そなた|そち|貴様|きさま)、`);
  const YO_YOU_CALL = new RegExp(`${YO_YOU}、`), ME_GA = new RegExp(`${ME}が`), ME_NI = /(?:ぼく|ボク|わたし|わたくし|あたし|あたい|おれ|オレ|僕|私|俺)に$/;
  const YO_WHO_GA = new RegExp(`(?:${YO_WHO}|${YO_YOU}|誰か|だれか|先方|チーム|高校|学校|会社)が`);
  const YO_WHO_NI = new RegExp(`(?:${YO_WHO}|誰|だれ)に(?:も|は)?$`);
  // よその人(担当者がいないよう・お客様が帰っちゃったよう は見立て。お兄ちゃんが返してくれないよう は叫び)
  const YO_FORMAL = /(?:担当者?|係|店員(?:さん)?|社員|業者|先方|部長|課長|社長|店長|上司|部下|お?客(?:さん|さま|様)?|利用者|彼女?|誰か|だれか|相手|敵|犯人|夫|妻|娘|息子)が/;
  const YO_HEDGE = /(?<!もう)(?:少し|すこし)|やや|かなり|よほど|よっぽど|余程|相当|幾分|いくぶん|いくらか|多少|それほど|さほど|あまり(?!に)|あんまり|特に|(?:割|わり)に|意外[とに]|だいぶ|思ったより|より(?:も|は)?、?$|によ(?:ると|れば)/;
  // それ 1 語だけの文の、前に付いてよいもの(感動詞・もう・呼びかけ)と、体の部分
  const YO_LEAD = /^[、…‥―─]*(?:(?:[あうえおわひふぇ][あうえおぁぅぇぉいぃーっ～〜]*ん?(?![あうえおぁぅぇぉいぃーっ～〜])|ぐす[んっ]*|ひっく|い?や[あぁー]+|やだ|きゃ[あぁーっ]*|はあ+|ね[えぇ]|ちょっと|だって|でも|べつに|別に|平気|へいき|だいじょうぶ|大丈夫|ぜんぜん|全然|ちっとも|もう|やっと|やっぱり|ほんとに|本当に|今|いま|よ[ーおぉ]*し(?=、|…|$)|(?:(?:助け|たすけ|待っ|まっ|やめ)て|ほら|さあ|(?:それ)?じゃあ?)(?=[、…])|(?:お?(?:母|父|兄|姉|かあ|とう|にい|ねえ|じい|ばあ)(?:さん|ちゃん|さま|様|上)|ママ|パパ|[^、。はがもを]{1,6}(?:さん|ちゃん|くん|さま|様|先輩|先生)|先生|先輩)(?=[、…]))[、…・]*)*$/;
  const YO_BODY = /(?:^|[、…]|もう)(?:お腹|おなか|腹|頭|あたま|足|あし|手|歯|のど|喉|目|耳|胸|腰|背中|お?ひざ|膝|肩|腕|指|おでこ)(?:が|、)?(?:もう)?$/;
  const YO_HOME = /^(?:(?:もう|早く|はやく|どうしても|また|それでも|もう一度|いつか|絶対|ぜったい|(?:お?うち|お?家|いえ)[にへ]|(?:ママ|パパ|お?(?:母|父|かあ|とう)さん)に)、?)*$/;                  // 早く帰りたいよう。
  // 有る無しを見て言う物(返事がないよう・別状はないよう・問題ないよう)と、無いように気をつける・祈る物(忘れ物がないよう！)。お金がないよう は叫び
  const YO_SEEN = /(?:返事|返答|反応|応答|気配|元気|意識|興味|関心|問題|異常|別状|別条|影響|変化|変わり|変更|自覚|悪気|悪意|敵意|食欲|効果|意味|人気|人影|姿|跡|心当たり|覚え|記憶|自信|やる気|その気|(?<![ァ-ヺ一-鿿])気|様子|被害|怪我|けが|ケガ|間違い|違い|差|害|脈|熱|支え|支障|必要|つもり|関係|心配|言葉|忘れ物|わすれもの|後悔|悔い|くい|心残り|未練|漏れ|もれ|抜け|不足|不備|失敗|しくじり|ミス|見落とし|落ち度|手違い|手落ち|抜かり|ぬかり|粗相|失礼|無礼|事故|事件|争い|けんか|喧嘩|犠牲|犠牲者|死者|迷惑|無駄|むだ|無理|遅れ|隙|すき|トラブル)(?:が|は|も)?$/;
  // 後に続く、落ち着いた文。YO_REST は、だれのことでも、休ませる・気の毒がる・人に用を言いつける文
  const YO_CALM = /かしら|みたい|らしい|ましょう|(?:て|を)(?:あげ|やっ|さしあげ)|どうぞ|なさい|もの$|[一-鿿]かな$|黙って|黙ら|[てで]おこう$|引き返|調べ|取り替え|取り換え|気をつけ|見てき|(?<!帰|かえ)ろう$|てくる$|にしよう$|急ごう$/;
  const YO_REST = /休んで$|[食飲][うむ]か$|食べるか$|[てで]やれ$|もう休め|今日はここまで|用意を$|お持ちし|気の毒|かわいそう|可哀想|無理もな|察して|早めに|上着を|寝かせ(?:て(?:おけ|やれ)|よう|ろ)/;
  // 後の文が、当人には言えない様子(ぐっすり眠ってる)か、言う人の見た証拠(目をこすってるもの・手が震えてるぞ)
  const YO_SIGN = /(?:眠|寝|いびき)[^。、]{0,6}(?:[てで]い?(?:る|ます)|とる)(?:わ|ね|ぞ|な|もの|もん)*$|(?:震え|ふるえ|泣|こす|あくび|しょんぼり|うとうと|ぐうぐう|そわそわ|もじもじ|ふらふら|ぐったり|青ざめ|うつむ|うなだれ|ため息)[^。、]{0,8}(?:[てで]い?(?:る|ます)|とる)(?:わ|ね|ぞ|な|もの|もん)+$/;
  const YO_SIGN2 = /(?:震え|ふるえ|泣|こす|あくび|しょんぼり|うとうと|そわそわ|もじもじ|ふらふら|ぐったり|青ざめ|うつむ|うなだれ|ため息)[^。、]{0,8}(?:[てで]い?(?:る|ます)|とる)/;
  const YO_LOOK = new RegExp(`(?:^|、)(?:あらあら|あら|まあ|おやおや|おや|ほら|さすがに|すっかり|${YO_YOU}、)`);              // 人を見て言う
  // 後に続く、助けを求める文・同じ叫び
  const YO_PLEA = /^(?:[うえふぐひ][あうえおぁぅぇぉっんー～〜…]|あ[あぁーっん～〜]|や[だぁあー]|いや|ねえ|ばか|バカ|ひど|早く(?!寝|休|逃)|はやく|ごはん|ご飯|おうち|おなか|お腹|お水)|助けて|たすけて|待って|まって|教えて|おしえて|起こして|おんぶ|[抱だ]っこ|手伝って|てつだって|返して|かえして|許して|ゆるして|ごめん|どうし(?:よう(?!も)|たら)|どうすれば|(?:だれか|誰か)(?!が|に|の|も|と)|(?:お?(?:母|父|兄|姉|かあ|とう|にい|ねえ|じい|ばあ)(?:さん|ちゃん|さま|様)|ママ|パパ|先生)(?![がはにをものとで])|やだ|いやだ|嫌だ|もう(?:だめ|駄目|ダメ|無理|むり|限界|いや|嫌|[^、。]{1,8}ないよ?$)|こわ|怖|痛[いっ]|さむい|寒い|苦し|つら|つかれた|疲れた|うるさ|ずる|たい(?:よ|$)|よう(?:[っぅう]?[。、！!…]|$)|よ[おぉー～〜]|(?<!も)もん$|の[にい]$|まだ(?:あ|ぁ)?[？?]?$|ちょうだい|てば$|だけなのに|ほめて|褒めて|[てで][？?]$|みて$|見て$|もっと大きな声で$|目[がを](?:あ|開)けられな|(?:近く|こっち|そば)[にへ]来て|む(?:にゃ|ぅ)|そんなの|くたくた|へとへと|おやすみ|(?:取|と)って$|[ちじ]ゃった(?:よ)?$|うよ$|(?:いい|なに|何|なんで|どうして)[？?]$|^(?:まだ|どこ)[^。]*[？?]$|どこ[？?]$/;
  // 〜ないよう！・〜ないよう…… の後に続く、そうならないための指図(動けないよう！　しっかり縛っておけ！)
  const YO_THEN = /縛|しば[るっれ]|鍵|かぎを|鎖|巻[けいく]|閉(?:め(?!ら)|じ(?!こめ|込め|られ))|塞|ふさ[ぐげい]|隠|かく[しせ]|小声|静かに|しずかに|見張|そっと|そうっと|しっかり|きちんと|固定|押さえ|おさえ|気をつけ|用心|祈|よく(?:見|聞|確)|全力|全部|書き出|持って(?:い|お)|用意|準備|[てで]お[けい]|守る/;
  const YO_REPORT = /^」(?:と|って)?(?:書|呼びかけ|呼び掛け|求め|指示|指導|伝え|通達|注意|念を押|命じ|命令|促|頼|お願い|依頼|要請|要望|言いつけ|釘を|言われ(?!て[もな困]))/;     // 「早めに避難するよう」呼びかけた
  const YO_TOLD = /^」(?:と|って)(?:の(?:声|見方|情報|報告|指摘|評価|意見|感想|こと|判断)|[^。「]{0,12}?(?:話[すしさ]|語[るっり]|説明|分析|指摘|みる|みて|見る|見て|判断|推測|発表|報告|コメント|述べ|評価|好評|書[いかき]|記[さしす])|あ(?:る|り|っ)|(?:警察|消防|家族|関係者|運転手|担当者|専門家|店員|店長|医師|住民|広報|目撃者|[一-鿿]{1,4}(?:署|省|庁|課|社|氏))(?:[。はが]|$)|[^。「]{1,8}から(?:メール|電話|手紙|連絡))/;
  const YO_PRAY = /^」(?:と|って)[^。「]{0,8}(?:祈|願|書[いかき]|唱え|手を合わせ|短冊|絵馬)/;
  const YO_SCARY = /(?:おばけ|オバケ|お化け|幽霊|ゆうれい|虫|化け物|怪物|かいじゅう|怪獣|くま|熊|クマ|クモ|蜘蛛|ヘビ|へび|蛇|ゴキブリ|ハチ|蜂|おに|鬼|ゾンビ|魔物|悪魔|どろぼう|泥棒|(?:変|へん|怪し|あやし|知らな|しらな|怖|こわ|くさ|臭|嫌|いや)[ない][^、。]{0,5})が$/;
  // 「、」の後が、もう 1 つの叫び(寒いよう、怖いよう)。あげよう・まとめよう・隠れていよう(意志)は、前が目的の 様 である印
  const YO_AGAIN = /^、[^、。]{0,10}?(?:(?<![てで])い|[だた]|[ちじ]ゃう|ます|ません|(?:助け|たすけ|待っ|まっ|やめ|返し|許し|教え|おしえ|つけ|どい|開け|あけ|おんぶし|[抱だ]っこし)て)よう(?:[。、！!…」っぅう]|$)/;
  // 「、」の後が呼びかけか捨てぜりふ(届かないよう、お兄ちゃん取って・知らないよう、あたし見てないもん)
  const YO_CALL = /^、(?:(?:お?(?:母|父|兄|姉|かあ|とう|にい|ねえ|じい|ばあ)(?:さん|ちゃん)|ママ|パパ|先生)(?![がはにをものとで])|(?:助|たす)けて|待って|まって|ねえ|むにゃ|[^、。]{0,8}(?:教え|おしえ|つけ|どい|開け|あけ|おんぶし|[抱だ]っこし)てよう?(?:[。！!…」]|$)|おんぶ|[抱だ]っこ|そんなの|そんなもの|こんなの|どうしよう|[^、。」]{1,14}もん[。！!…」]?)/;
  // 寂しくないよう、・痛くないよう…… の後に続く、強がりの言葉(さみしくないよう、みんながいるもん)
  const YO_BRAVE = /平気|へいき|だいじょうぶ|大丈夫|ほんと|本当|もん[。！!…」]?$|^(?![^。]*(?:を|てあ))[^。]*[ただ]から[。！!…」]?$|^、?(?:これ|それ|まだ|そんなの|全然|ぜんぜん)|ないよう?$/;
  function yoCry(tokens, i) {
    const pv = tokens[i - 1], pp = tokens[i - 2], p3 = tokens[i - 3], bare = (x) => x.replace(/[ \t　]+/g, "");
    let after = following(tokens, i, 40);
    if (!pv || !(YO_END.test(after) || (pv.pos === "形容詞" && after.startsWith(pv.surface_form + "よう")))) return false;
    if (/^[ \t　]*\n[\s　]*(?:に(?![げんい])|な(?![んに])|だ(?!って|から|け)|で(?!も)|の(?!ど))/.test(after)) return false;     // 文の途中の改行(見つからないよう↵に)
    if (/^[ \t　]*\n[\s　]*[^。、「」\n]{0,8}(?:うなが|促|言いつけ|言い付け|命じ|言われ|頼ま|勧め|すすめ|指示)/.test(after)) return false;                // もう帰るよう↵うながした
    const broke = /^[ \t　]*\n[\s　]*\S/.test(after), cont = after.replace(/^\s*\n[\s　]*/, "");              // 改行の後にも文が続く
    if (broke) after = "";
    const p = pv.surface_form, ct = pv.conjugated_type || "", base = pv.basic_form;
    if ((p === "だ" && (ct === "特殊・ダ" || (pp && !/[んい]$/.test(sf(pp))))) || p === "です" || p === "ってば" || (p === "う" && pv.pos === "助動詞")) return true;
    let depth = 0, s = "", prior = "";                                                                   // depth: かぎ括弧の中(せりふ)か / s: 同じ文の前の部分 / prior: その前の文
    let from = i - 1;                                                                                    // 長い文では、400 語より前の行の頭から数える
    while (from > 0 && i - from < 4000 && (i - from < 400 || !/\n/.test(tokens[from - 1].surface_form))) from--;
    for (let j = from; j < i - 1; j++) {
      const w = tokens[j].surface_form;
      if (/^[「『]/.test(w)) depth++; else if (/^[」』]/.test(w)) depth = Math.max(0, depth - 1);
      if (/[「『（(]$/.test(w)) s = prior = ""; else if (/[。！？!?\n]$/.test(w)) { if (s) prior = s; s = ""; } else s += w;
    }
    s = bare(s).replace(/^[^、。：:はがをに]{1,8}[：:]/, "").replace(/^.*よう[…‥]+/, "");                                                 // 太郎：寒いよう(名札)
    if (/まるで|あたかも|さながら|どうやら|どうも|ちょうど/.test(s) || /ほうが$|方が$/.test(s) || (/今にも|いまにも/.test(s) && !/^(ちゃう|じゃう)$/.test(base))) return false;      // あちらのほうが美味しいよう
    if (p === "の" && pp && ((/^(動詞|形容詞|助動詞)$/.test(pp.pos) && pp.conjugated_form === "基本形") || (sf(pp) === "な" && (pp.pos === "助動詞" || /^(なんで|だから|そう)$/.test(sf(p3)))))) return true;   // 知らないのよう・そうなのよう(夢のよう は名詞の後)
    if (p === "な" && pp && pp.pos === "動詞") return true;                                                // やめなよう・言うなよう
    if (p === "ください") return true;                                                                      // やめてくださいよう
    if (pv.pos !== "形容詞" && pv.pos !== "助動詞" && pv.pos !== "動詞") return false;
    if (/^[」』）)](?:に(?!げ)|な(?!ん)|だ(?!って|から|け)|で(?!も))/.test(after)) return false;                  // 「歌うよう」に話す
    // 述語の初めの語 v と、その後ろの助動詞など tail(歩|けない・壊れ|ちゃった)、述語の前 lead(もう|歩けない の もう)
    let k = i - 1;
    while (k > 0 && ((tokens[k].pos === "助動詞" && !(sf(tokens[k]) === "ない" && !/^(動詞|形容詞|助動詞)$/.test(tokens[k - 1].pos))) || (tokens[k].pos === "動詞" && /^(接尾|非自立)$/.test(tokens[k].pos_detail_1)) || (tokens[k].pos === "助詞" && /^(?:[てで]|ちゃ|じゃ)$/.test(sf(tokens[k])) && k < i - 1))) k--;
    // まってる は まう ではない。あえない は 形容詞 と読まれる
    const v = tokens[k], vb = sf(v) === "まっ" && v.basic_form === "まう" ? "まつ" : v.basic_form || "", tail = tokens.slice(k + 1, i).map(sf).join("");
    const lead = k < i - 1 ? s.slice(0, s.length - tokens.slice(k, i - 1).map(sf).join("").length) : s;
    const said = depth > 0, comma = after.startsWith("、"), shout = /^[！!っぅう～〜ー♪♡☆★\u2600-\u27bf\ud83c-\ud83e]|^[（(](?:笑|泣|涙|汗|怒)|^[wｗ笑泣]/.test(after), dots = /^[…‥]/.test(after), stop = after.startsWith("。");
    const me = YO_ME.test(lead), alone = YO_LEAD.test(lead.replace(/^.*(?:いよう、*|よう、+)/, "")), ga = /が$/.test(lead), topic = !me && /は/.test(lead);
    // 同じせりふの次の文
    const next = comma ? "" : bare((broke ? cont : after).split(/[」』]/)[0].replace(/^[。…‥、！!？?♪～〜ーっぅう\s　]+/, "").split(/(?<=[。！？!?\n])/)[0]).replace(/[。…！!\s]+$/, "");
    const rest = said && YO_REST.test(next), calm = said && !shout && (rest || YO_CALM.test(next)), told = YO_TOLD.test(after);
    const other = (!me && YO_OTHER.test(lead)) || (rest && YO_YOU_CALL.test(lead));
    // 同じ文の前の句も叫び(いたくないよう、いたくないよう。・出たよう、またあれが出たよう)
    if (said && /(?:^|、)([^、]+)よう、\1$/.test(s + p)) return true;
    if (said && /(?:[いだたう]|ます|ません)よう、/.test(s) && !topic && !other && !calm && !/ない$/.test(p) && !next && YO_AGAIN.test("、" + p.slice(-2) + "よう")) return true;
    if (/^(こい|来い)$/.test(p) && /(?:また|早く|はやく|こっち[にへ]?|ここ[にへ]|ついて|持って|もって|出て)$/.test(s)) return true;                 // またこいよう
    if (/^(お|ご|御)$/.test(sf(tokens[k - 1])) && tokens[k - 1].pos === "接頭詞") return false;                   // お寂しいよう・お変わりないよう
    if ((/(?:顔|目|のど|喉|口|鼻)から(?:火|手|心臓|血)が$/.test(lead) && /^で?出?る$/.test(vb)) || (/(?:ほ(?:っぺた?|お)|頬)が$/.test(lead) && /^(落ちる|おちる)$/.test(vb))) return false;   // 顔から火が出るよう！
    // 丁寧な形: 違いますよう・起きてますよう は叫び。ご無事でありますよう・かないますよう・お忘れになりませんよう は願い
    const masu = /^(ます|まし|ませ)$/.test(p) ? 1 : /^(ませ|まし)$/.test(sf(pp)) ? 2 : 0;
    if (masu) {
      const stem = sf(tokens[i - 1 - masu]);
      if (/(?:お願い|おねがい)し$/.test(s) && masu === 1) return said;                                   // お願いしますよう
      if (YO_PRAY.test(after) || (/が[^、]{0,6}$/.test(lead) && !me)) return false;                            // 事故が起きませんよう・家族が元気でいますよう
      if (YO_WISH.test(s) || YO_WISH.test(lead) || YO_POLITE.test(s)) return false;                        // 合格しますよう
      if (masu === 2 && (p === "た" || /(?:じゃ|では|そんなこと|なんか|なんて)あり$/.test(s.slice(0, -sf(pp).length)) || (alone && stem === "あり"))) return said;
      return said && CRY_MASU.test(stem) && !/うまく/.test(s);
    }
    // 気持ちや体の感じ(寒い・帰りたい・行きたくない・怖かった・疲れた・おなかがすいた・のどがかわいた)
    const past = base === "た" || p === "だ", chau = /(?:ちゃ|じゃ)った$/.test(s + p);
    const want = tokens.slice(k, i).some((t) => t.basic_form === "たい" && t.pos === "助動詞");
    const body = (/^(すく|空く|へる|減る)$/.test(vb) && /(?:お腹|おなか|腹)(?:が|、|も)?(?:もう)?$/.test(lead)) || (/^(かわく|渇く|乾く)$/.test(vb) && /(?:のど|喉)(?:が|、|も)?(?:もう)?$/.test(lead)) || TIRED.test(vb);
    if (want || (FEEL.test(vb) && v.pos === "形容詞" && (said || !/ない$/.test(tail))) || (body && past)) {
      if (other || YO_HEDGE.test(lead) || (told && !alone)) return false;
      // 娘がピアノを習いたいよう・夫が返金してほしいよう・娘が嬉しいよう・お客様が困ったよう・私に会いたいよう は、人のこと
      if (!me && YO_WHO_GA.test(lead) && (want || past || FEEL_SELF.test(vb) || (/^(ほしい|欲しい)$/.test(vb) && /[てで]$/.test(lead)))) return false;
      if (want && ME_NI.test(lead)) return false;
      // 寂しくないよう、・痛くないよう……そっと は目的。後に何も続かないか、強がりが続くなら叫び。うれしくないよう、 は目的にならない
      if (!want && /ない$/.test(tail)) return ((alone || (me && !ME_GA.test(lead))) && (comma ? YO_AGAIN.test(after) || YO_BRAVE.test(after.split(/[。」』]/)[0]) : !next || YO_BRAVE.test(next))) || (JOY.test(vb) && !topic && !ga);
      if (comma && JOY.test(vb) && !YO_AGAIN.test(after) && (!said || (!alone && !me) || YO_MAKE.test(after))) return false;     // おいしいよう、心を込めて作る
      if (said) return !(rest || (calm && (topic || YO_LOOK.test(lead) || /(?:て|を)(?:あげ|やっ|さしあげ)/.test(next)))) && !(topic && /(?:着|羽織っ|気をつけ)て$/.test(next)) &&   // 外は寒いよう。上着を着て
        !(next && !shout && (YO_SIGN.test(next) || (YO_SIGN2.test(next) && YO_LOOK.test(lead)))) && !(!next && /ます?(?:わ|ね|な)$/.test(prior) && YO_SIGN2.test(prior)) && !(/(?:手紙|日記|顔)に[^。]{0,8}(?:書いて|出て)/.test(next));
      if ((body && !shout && !dots) || (stop && lead && JOY.test(vb) && !want)) return false;                         // 疲れたよう。・本当においしいよう。
      return alone || me || YO_BODY.test(lead) || (want && YO_HOME.test(lead)) || ((shout || dots) && !topic && !/も$/.test(lead));
    }
    if (told && !alone) return false;
    if (comma) {
      if (pv.pos === "形容詞" && v === pv && p !== "ない" && ((after.startsWith("、" + p + "よう") || s.endsWith("よう、")) || (said && YO_ADJ.test(p) && !topic && !ga && !other))) return true;      // ずるいよう、お姉ちゃんばっかり
      if (said && alone && (/^(違う|ちがう)$/.test(vb) || (v === pv && /^(いい|よい)$/.test(p)))) return true;      // ちがうよう、・いいよう、あげる
      if (other || sf(pp) === "の") return false;
      if (said && /^(ちゃう|じゃう|ちまう|じまう)$/.test(base)) return true;                                   // 怒られちゃうよう、どうしよう
      if ((said || /^、[^、。]{0,6}いよう/.test(after)) && YO_AGAIN.test(after)) return !/ない$/.test(p) || cannot(v, tail, lead);
      if (!said) return false;
      if (alone && tail && /^(ない|ん|へん)$/.test(p) && cannot(v, tail, lead)) return /^(?:わかん|分かん|しら|知ら)$/.test(sf(v)) || YO_CALL.test(after);
      if (alone && !tail && /^(頼む|たのむ)$/.test(vb)) return true;                                            // 頼むよう、一回だけ
      return (past && !topic && /^(忘れる|わすれる|なくす|無くす|落とす|おとす|終わる|おわる|見つける|みつける|わかる|分かる|やる|ちゃう|じゃう)$/.test(chau ? "ちゃう" : vb)) ||
        (alone && tail === "てる" && /^(知る|しる|わかる|分かる|やる|聞く|きく)$/.test(vb));                              // わかってるよう、もう
    }
    if (p === "ぬ") return false;                                                                         // 油断なされぬよう
    if (/^(違う|ちがう)$/.test(vb) && (base === vb || past)) {
      if (other || YO_HEDGE.test(lead) || /と(?:は|も)?(?:ちょっと|全然|ぜんぜん|まったく|全く)?$/.test(lead) || calm || (ga && said && !shout && !dots && !/(?:話|約束)が$/.test(lead))) return false;     // 写真とは違うよう・サイズが違うよう。
      return said || (alone && !(stop && lead)) || shout;
    }
    if (YO_REPORT.test(after) && !alone) return false;
    if (/^(ちゃう|じゃう|ちまう|じまう)$/.test(base) || chau) {                                                            // 死んじゃうよう……・落ちちゃったよう
      if (other || calm || (/^(寝る|ねる)$/.test(vb) && lead && !me)) return false;                          // 犯人はもう逃げちゃったよう・先輩、寝ちゃったよう
      if (chau && !shout && YO_FORMAL.test(lead)) return false;                                              // 担当者が忘れちゃったよう
      if (chau && said && next && !shout && !YO_PLEA.test(next) && !/^(忘れる|わすれる|なくす|無くす|落とす|おとす|転ぶ|ころぶ|こぼす|負ける|まける|間違える|まちがえる|壊す|こわす|汚す|よごす)$/.test(vb)) return false;   // みんな帰っちゃったよう。明かりが消えてる
      return said || ((alone || me) && !(chau && stop));
    }
    // 言い返す わかってるよう・聞いてるよう
    const retort = /^(知る|しる|わかる|分かる|やる|聞く|きく|起きる|おきる|待つ|まつ|覚える|おぼえる|頑張る|がんばる)$/.test(vb);
    const teru = base === "てる" || (past && sf(pp) === "て" && pp.basic_form === "てる");
    // 後に文が続くなら、助けを求める文か同じ叫びの時だけ
    if (said && stop && me && !ME_GA.test(lead) && v !== pv && /^(ない|ん)$/.test(p) && !calm) return true;             // わたし、邪魔しないよう。静かにしてるね
    if (said && next && !(teru && retort && alone) && !(alone && ((!tail && CRY_VERB.test(vb)) || (past && /^(見つける|みつける)$/.test(vb)))) && !(pv.pos === "形容詞" && v === pv && YO_ADJ.test(p)) && !YO_PLEA.test(next) && (!shout || YO_THEN.test(next))) return false;
    if (teru) {                                                                                           // SNSで話題になってるよう。・犬が吠えてるよう。 は 様
      if (other || calm || /夢/.test(lead)) return false;
      if (!said) return shout && alone && retort;
      if (/^(?:ちゃんと|ずっと)$/.test(lead)) return true;
      if (/(?:誰|だれ)か|みんなが$/.test(lead)) return shout || (dots && !/^(泣く|なく|笑う|わらう|歌う|うたう|呼ぶ|よぶ|話す|はなす)$/.test(vb));   // 誰か見てるよう……
      if (retort) return shout || alone || me;
      return (shout || /よう$|助け|たすけ|こわ[いっ]|怖[いっ]/.test(next)) && !/^(生きる|いきる)$/.test(vb) && !/[をに]$/.test(lead);                                    // 鏡を見てるよう！・魔法にかかってるよう！ は 様
    }
    if (/^(ない|ん|へん)$/.test(p)) {
      // 無い(お金がないよう……)。返事がないよう・別状はないよう・忘れ物がないよう は見立てか願い
      if (v === pv) {
        if (/の$/.test(lead) || calm || YO_POLITE.test(s) || YO_SEEN.test(lead)) return false;                // 失礼のないよう
        return /は$/.test(lead) ? said && shout : said || (ga && shout);
      }
      if (other && !/(?:誰|だれ|みんな|一人|ひとり)も[^、]*$/.test(lead)) return false;
      if (calm || YO_POLITE.test(s)) return false;
      const can = cannot(v, tail, lead);
      if (!said) return can && !topic && (shout ? alone || ga : (alone && (!stop || /いよう、/.test(s))) || (dots && /^(?:どうしても|全然|ぜんぜん|なかなか)$/.test(lead)));
      if (v.pos === "形容詞") return shout;                                                                 // それほど悪くないよう
      if (/^(?:て|で)い?な|^てな/.test(tail)) return tail[1] !== "い" && (shout || alone || me || /^(聞く|きく)$/.test(vb));              // まだ届いてないよう・まだ来ていないよう は 様、聞いてないよう は叫び
      if (can) return !(!shout && (YO_FORMAL.test(lead) || (topic && !dots)));                                // 担当者がいないよう・この橋は渡れないよう
      if (YO_WISH.test(s) || /(?:誰|だれ|一人|ひとり)も$/.test(lead) || /[をに]$/.test(lead) && !me && !/もう/.test(lead)) return false;
      return (me && !ME_GA.test(lead)) || (/もう/.test(lead) && !YO_HURRY.test(vb)) || (alone && /^(行く|いく|やる|負ける|まける)$/.test(vb));      // もうしないよう！・負けないよう！(わたしが泣かないよう は目的)
    }
    if (pv.pos === "形容詞") {
      if (!said) return alone && !stop;                                                                     // もう古いよう。
      if (/(?:気持ち|きもち|気味|きみ|意地)が?$/.test(lead) && /^(悪い|わるい)$/.test(p)) return true;
      if (p === "あえない") return !/(?:誰|だれ)に/.test(lead);                                                   // きみに　あえないよう(敢へない と読まれる)
      if (other || calm || YO_HEDGE.test(lead) || YO_POLITE.test(s) || /(?:顔色|機嫌|体調|具合|調子|様子|仲|気分)[がはも]?[^、。]{0,3}$/.test(s)) return false;           // 顔色が悪いよう
      return shout || YO_ADJ.test(p) || alone || me || (dots && !topic && !ga) || /[、で]も?$/.test(lead);                    // 熱は高いよう・在庫が少ないよう は 様
    }
    if (past) {
      if (other || calm || YO_POLITE.test(s) || /に$/.test(lead)) return false;
      if (/^(だめ|駄目|ダメ|いや|嫌|イヤ|大変|たいへん)$/.test(sf(v)) || v.pos === "形容詞") return (said && !topic) || (alone && !stop);
      if (tail === "れた" && /^(とる|取る|やる|食べる|たべる|怒る|おこる|叱る|しかる|殴る|なぐる|ぶつ|盗む|ぬすむ)$/.test(vb)) return said && alone && (shout || !!next);      // とられたよう！　ぼくのおやつ！
      if (/(?:雨|雪|あめ|ゆき)が$/.test(lead) && /^(降る|ふる)$/.test(vb) && /^てきた$/.test(tail)) return said && shout;
      if (/^(する|やる)$/.test(vb) && shout && said && /^(?:やっと|とうとう|ついに|ぼく|わたし|、)*(?:合格|成功|優勝|完成|勝利)$/.test(lead)) return true;
      const come = /^て(?:き|くれ)た$/.test(tail) ? /くれ/.test(tail) || /^(帰る|かえる|戻る|もどる|持つ|もつ|連れる|つれる|行く|いく|やる|買う)$/.test(vb) : tail === p && CRY_TA.test(vb);   // 春が降ってきたよう・時が止まったよう！ は 様
      if (!come || (topic && !shout) || /^(寝る|ねる|行く|いく|起きる|おきる|遊ぶ|あそぶ|見える|みえる|聞こえる|きこえる)$/.test(vb)) return false;
      if (/(?:春|夏|秋|冬|朝|夜|花|星|月|虹|光|お?日さま|太陽|天使|女神|時|夢)が$/.test(lead) && !(shout && /^(?:もう|やっと|とうとう)?[^、にで]{1,3}が$/.test(lead) && !/^時/.test(lead))) return false;     // 部屋に春が来たよう！・ぱっと花が咲いたよう！
      if (!said) return (me && !stop) || (shout && /(?:やっと|今|いま|ついに|とうとう)、?$/.test(lead)) || (alone && !stop && MY_TA.test(vb));
      return shout || (dots && !/[誰何れに]かが?$/.test(lead)) || me || (alone && (!/もう$/.test(lead) || MY_TA.test(vb)));      // もう帰ったよう は人のこと
    }
    if (pv.pos === "助動詞") return false;
    // おばけがいるよう！。夢を見ているよう！・天国にいるよう！・お姉さまがいるよう…… は 様
    if (vb === "いる" && !tail) return said && ga && !calm && (YO_SCARY.test(lead) || (shout && !/(?:客|さん|さま|様|見張り|番人|兵士?|敵)が$/.test(lead)));
    if (YO_WISH.test(s) || YO_POLITE.test(s) || /うまく/.test(s) || other || calm) return false;
    if (said && ga && /^(いじめる|怒る|おこる|たたく|叩く|ぶつ|つねる)$/.test(vb)) return true;                // お兄ちゃんがいじめるよう
    if (said && !tail && /^(?:先生|せんせい|ママ|パパ|お?(?:母|父|かあ|とう)さん)に$/.test(lead) && /^(言う|いう|言いつける|いいつける)$/.test(vb)) return true;     // 先生に言うよう！
    if (said && /^目が$/.test(lead) && /^(回る|まわる)$/.test(vb)) return true;
    if (tail) return said && ((/^(れる|られる)$/.test(tail) && /^(怒る|おこる|叱る|しかる|食べる|たべる|殺す|ころす|つかまる|捕まえる|いじめる|やる)$/.test(vb)) || (shout && /^てくる$/.test(tail) && !/(?:話|本|夢|映画|物語|小説|漫画|マンガ|ドラマ|アニメ|ゲーム)(?:の中)?[にから]+$/.test(lead) && /^(追う|おう|追いかける|おいかける|つく|ついてくる|近づく|ちかづく|出る|でる|入る|はいる|襲う)$/.test(vb)));
    if (!said) return (alone || me) && (shout || (!after && !broke)) && CRY_VERB.test(vb);
    if ((alone || (me && !/に(?:は|も)$/.test(lead))) && (CRY_VERB.test(vb) || CRY_COME.test(vb))) return true;
    if (/^(見える|みえる)$/.test(vb)) return shout && ga && !/(?:情景|光景|風景|景色|場面|様子|姿|顔|故郷の[^、。]*)が$/.test(lead);                   // 情景が見えるよう！ は 様
    if (/^(聞こえる|きこえる|する)$/.test(vb)) return shout && (YO_SCARY.test(lead) || /(?:悲鳴|うめき声|泣き声|足音|誰かの声|だれかの声)が$/.test(lead) || (vb === "する" && /(?:におい|匂い|臭い|音|声)が$/.test(lead)));     // 波の音が聞こえるよう！ は 様
    if (!/(?:が|か)$/.test(lead) || !CRY_COME.test(vb)) return false;
    return YO_SCARY.test(lead) || /(?:誰|だれ|何|なに)か$/.test(lead) || (shout && !/(?:体|からだ|身体|心|胸|命[^、。]{0,3}|[火灯]|滝|雪|星|月|時|夢|水|光|元気|力|勇気|涙|芽)が$/.test(lead));   // 体が溶けるよう・灯が消えるよう は 様
  }
  // おいしいよう、・楽しいよう、の後の、そうなるようにする文
  const YO_MAKE = /^、[^。]{0,16}?(?:工夫|心を込め|こころをこめ|考え|かんがえ|準備|用意|作[っりる]|選[んび]|入れ[てた]|味付け|煮込|飾[っり]|焼[いき])/;
  // もう遅れないよう！・もう間違えないよう！ は指図
  const YO_HURRY = /^(遅れる|おくれる|忘れる|わすれる|間違える|まちがえる|離れる|はなれる|落とす|おとす|なくす|無くす|転ぶ|ころぶ|なる)$/;
  // 〜ない の前が、できない・わからない・いない・来ない のように、したくてもできない・困る意か
  function cannot(v, tail, lead) {
    const b = v.basic_form || "", ct = v.conjugated_type || "";
    if (/^て?(?:くれ|もらえ)(?:な|ん|へ)/.test(tail) || /^でくれ/.test(tail)) return true;                         // 遊んでくれないよう
    if (YO_WHO_NI.test(lead) && (/^れ?られ/.test(tail) || /^(見える|みえる|聞こえる|きこえる|わかる|分かる|判る|見つかる|みつかる|届く|とどく|知れる)$/.test(b))) return false;                              // だれにも見られないよう・お母さんに聞こえないよう
    if (/^られ(?:な|ん|へ)/.test(tail) && /^(見る|みる|知る|気づく|聞く)$/.test(b) && !/を$/.test(lead)) return false;      // 見られないよう……そっとね
    if (/^られ(?:な|ん|へ)/.test(tail) || (/^れ(?:な|ん|へ)/.test(tail) && /^一段/.test(ct))) return true;             // 起きられない・寝れない
    if (!/^(?:な|ん|へ)/.test(tail)) return false;
    if (/^(見える|みえる|聞こえる|きこえる)$/.test(b) && /(?:(?<!な|なん)に|から)(?:は|も)?$/.test(lead)) return false;               // 外から見えないよう
    if (CANNOT.test(b) || (/^(出る|でる|入る|はいる)$/.test(b) && /(?:声|こえ|力|ちから|涙|言葉|ことば)が$/.test(lead))) return true;
    return CANNOT_GA.test(b) && !/[をに]/.test(lead) && (/(?:が|も)$/.test(lead) || YO_LEAD.test(lead) || /(?:全然|ぜんぜん|ちっとも|びくとも|なかなか|どうしても)$/.test(lead));     // ドアが開かないよう！(そこを動かないよう！ は指図)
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
        if (yoCry(tokens, i)) return sure(t, s);
        // 寝ようにも寝られない・始めようではないか は 意志の よう(見えようにも・〜のようにも は 様)
        if (pv && pv.pos !== "助詞" && !yoOk(pv, false) && !yoOk(pv, true) && !/^にもよ[るり]/.test(after) && /^(にも|では(ないか|ありませんか|ないです))/.test(after) && /^(見え|聞こえ|出来|でき)?$/.test(pv.surface_form) === false) { hold(t); return s; }
        if (sf(pv) === "じゃん") { hold(t); return s; }
        // 子犬ようの・見せるようの は 用(例えようのない・影のようの・肩章ようのもの は 様)
        if (sf(tokens[i + 1]) === "の" && pv && !/^(な[いくかけ]|無)/.test(sf(tokens[i + 2])) && ((pv.pos === "名詞" && !/[いきしちりみ]$/.test(sf(pv))) || (/^(動詞|助動詞)$/.test(pv.pos) && pv.conjugated_form === "基本形" && (!tokens[i + 2] || /^(助詞|記号)$/.test(tokens[i + 2].pos)))) && !/^(もの|物|者)/.test(sf(tokens[i + 2]))) { hold(t); return s; }
        if (yoOk(pv, d1 === "接尾") || (sf(pv) === "の" && /まるで|あたかも|さながら/.test(before(tokens, i)))) return "やう";       // まるで跳ねる蛙(かえる)のよう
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
    if (s === "まい" && pv && pv.pos === "動詞" && !/^(連用タ接続|命令)/.test(pv.conjugated_form || "") && sf(pv) !== "おす" && !(sf(pv) === "し" && /^(?:まで|にゃ|です|の)/.test(following(tokens, i)))) return sure(t, s);      // しまいまで・おすまいは(住まひ)は別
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

  // 終助詞・間投助詞の のう(喃) → なう: よいのう・すまんのう・じゃろうのう・それがのう、・何かのう。
  //   てんのう(天皇)・さいのう(才能)・むのう(無能)の切れ端と分けるため、前の語の品詞と活用で決める。の・な の後(いいのう？・そうなのう)と問いの前は、
  //   の を伸ばした形かもしれない。行くのう・できたのう・痛いのう・おもちゃがないのう も、幼い子の の〜 と同じ形なので、老人の言葉の印(じゃ・わし・おる 等)が
  //   同じ段落にある時だけ変える。知らないのう！ も決められないので変えない(もったいないのう・金がないのう は変える)。
  //   仮名の名詞の後の かのう(さいせいかのう)は 可能、仮名だけの文の は・と の後(うごかすのはのう。)は 脳 かもしれないので、これも印のある時だけ
  const NOU_END = /^(?![。、！!…‥ー～〜]*[？?])(?:[。、，！!…‥・」』）)～〜ー♪♡\s　]|$)/;
  const NOU_CUT = /(?:^|[、。，．！？!?…「『（(・\s　はがもをにのとでな])(?:む|ゆう|さん|しょ|しょう|かく|へん|はん|きん|さい|てん|ほう|こう|たん|せん|いん|ばん|ろう|ぞう|しゅう|じゅ|かん|けい|ち|ぎ|き)$/;
  //   印は、別の語の中に出ないように前後の字まで見る(こわして・まわして の わし、のぞいて の ぞい、えほんに の ほんに、宮殿 の 殿、んじゃない・いいじゃない の じゃ、
  //   きっと|るす の とる、おじいさん の じいさん、幼い子も呼ぶ じいちゃん・ばあちゃん は印ではない)
  const ELDER = new RegExp([
    "(?:^|[^ぁ-ゖ]|[はがもをにのとで])わし(?=[はもがのにをらと、。…じ！!」]|$)", "(?<=[ぁ-ゖ一-鿿ァ-ヺー])[のん]じゃ(?=[。、！!…」〜ーよぞろけ]|$|が[、。…]|のう)", "[一-鿿ァ-ヺー]じゃ(?=[。！!…」]|$)",
    "じゃ(?:ろう|ろ(?=[。、！!？?…」])|のう|[ぞよ](?=[。、！!…」]|$)|け[んえぇ](?!か)|から(?=[、。のな])|(?<!それじゃ|それぢゃ)な(?=[。、！!…」])|が(?=[、。…]))", "(?<!ん)じゃっ[たて]",
    "[似見来寝着][とっ]る(?=のう)", "[てで]お(?:る(?![すく])|ら[んぬず]|っ[たて]|れ(?=[。！!…」]|ば)|り(?!ま|がみ|こう))", "(?:(?<![ずきもょやそじぱはふほさ])っ|し)と(?:る(?=[。、！!…」のなよわかんぞけがじ]|$)|っ[たて])", "おるか(?!が)", "おら[ぬん]",
    "おぬし|お主|そなた|妾|拙者|それがし|たもれ|小僧|若造|達者", "わらわ(?=[はがもをにのと、。])", "ござ[るらりっ]", "(?:もう|[はがもでてば])ええ(?=[のわ。、！!…」]|$)", "(?:^|[^ぁ-ゖ]|[はがもでてば])よい(?=のう|わ|か(?:[。、！!？?]|のう))",
    "すまん(?!じゅう|なか)", "(?:しもう|もろう)(?=[たて])", "(?<!お)(?:[婆爺]|(?:じい|ばあ)(?:さん|さま))", "[いきしちにひみりぎじびえけせてねべめれげ]おった", "(?:ろ|しゅ?|は?よ|[^き]の|遅|早)うなっ[たて]", "[あこ]やつ|きゃつ", "いたそう(?=[かぞ。])", "(?<![宮御神本社拝仏])殿(?![下堂舎方])", "(?:^|[^ぁ-ゖ])ほんに(?!ん)", "[るいただうん]ぞい(?=[。、！!…」]|$)", "(?:[るただんうすくぬむぶつ]|(?<![おわ])い)わい(?=[。、！!…」]|$)"
  ].join("|"));
  const CHILDLIKE = /^(いい|いたい|痛い|こわい|怖い|恐い|ほしい|欲しい|たい|ねむい|眠い|ねむたい|眠たい|さみしい|さびしい|おもい|くらい|とおい|すごい|うれしい|たのしい|かゆい|さむい|あつい|おいしい)$/;
  const CHILD_TALK = /ちゃっ|じゃっ|ぼく|あたし|わたし|ママ|パパ|お(?:母|父|兄|姉|かあ|とう|にい|ねえ|じい|ばあ)さん|ちゃん|やだ|いや[だあ]|ねえ|(?:あの|それで|えっと|んと|きのう)ね|おもちゃ|だもん/;
  // 幼い子が自慢する・報告する 〜た(上手に描けたのう)
  const CHILD_DID = /(?:[描書作]けた|でき(?:て)?た|出来た|[作取]った|もらった|くれた|勝った|(?:一人|ひとり|自分)で[^、。]{0,6}れた|(?:先生|せんせい|ママ|パパ|お?(?:母|父|かあ|とう)さん)に[^、。]{0,4}られた)$/;
  // 印が無くても老人の言葉と読める 〜た。これの無い、仮名だけの文(ひとりでできたのう)と 〜たのう！ は決めない
  const OLD_TA = /(?:^|[「『、。…！!\s　])よ(?:う(?!やく)|く(?:来|き|ぞ|や|参))|こまっ|困[っり]|参[っり]|弱[っり]|しまった|たまげ|でかし|よかっ|まいっ|(?:く|う|に)なっ|(?:で|つ)あった|ました$|ひさしぶり|久しぶり|なつかし|懐かし|立派|りっぱ|世話|苦労|年を/;
  // 仮名だけでも 可能 と紛れない、かのう の前の語
  const KA_WORD = /(?:しあわせ|だいじょうぶ|だめ|ほんとう?|ほんま|ほう|おしまい|もうすぐ|まだ|げんき|よい|いい|する|くる|ある|できる|やめとく|たしか|ゆめ|うそ|むり|です|ます|(?:^|もう|そろそろ|そろ|では|じゃ|ちと|[をにへ])(?:い|ゆ)こう|(?:かえ|もど|や|だ|じゃ|あ|な|すわ|おく)ろう|(?:もら|あ|か)おう|(?:の|よ|たの|やす)もう|あそぼう|はなそう|(?<=どう)しよう|としよう|[んいうっ][ただ])$/;
  // 店や案内の文(現金かのう・前日かのう)でも 可能 とは読めない、漢字の名詞
  const KA_KANJI = /(?:雨|雪|嵐|風|天気|春|秋|夢|幻|狐|狸|熊|鬼|化け物|神様|仏様|大丈夫|本当|元気|無事|達者|何者|何事|誰)$/;
  // か+のう の前の語。実現かのう・二十四時間かのう・以上かのう・さいせいかのう(可能)は除く
  const kaNoun = (t) => /^(まだ|もう|そう|どう|なぜ)$/.test(sf(t)) || (t.pos === "名詞" && !/^(サ変接続|接尾|数)$/.test(t.pos_detail_1) && (t.pos_detail_1 === "代名詞" || (/[一-鿿]/.test(sf(t)) && !/^(以[上下内外前後降]|未満|同時|単独|常時|随時|無料|有料|可|不)$/.test(sf(t)))));
  // 印は同じせりふの中だけで探す(「まだ遊ぶのう！」と孫がだだをこねるのを、わしは笑って見ておった)。せりふの外の のう には、地の文だけを見る
  const VOICES = new WeakMap();   // 長い文で何度も数え直さない
  function sameVoice(tokens, i) {
    let v = VOICES.get(tokens);
    if (!v) {
      const text = tokens.map(sf).join(""), said = [];
      let d = 0, from = 0, out = "", at = 0;
      for (let k = 0; k < text.length; k++) {
        if (/[「『]/.test(text[k])) { if (!d++) from = k + 1; }
        else if (/[」』]/.test(text[k]) && d) { if (!--d) said.push({ from, to: k, all: text.slice(from, k), said: true }); }
        else if (!d) out += text[k];
      }
      if (d) said.push({ from, to: Infinity, all: text.slice(from), said: true });
      VOICES.set(tokens, v = { said, told: { all: out, said: false }, at: tokens.map((t) => { const p = at; at += t.surface_form.length; return p; }), n: 0 });
    }
    const at = v.at[i];
    while (v.n > 0 && v.said[v.n - 1].to >= at) v.n--;
    while (v.n < v.said.length && v.said[v.n].to < at) v.n++;
    const s = v.n < v.said.length && v.said[v.n].from <= at ? v.said[v.n] : v.told;
    if (s.elder === undefined) { s.elder = ELDER.test(s.all); s.child = CHILD_TALK.test(s.all); }
    return s;
  }
  function nouOk(tokens, i, ka) {
    const pv = tokens[i - 1], pp = tokens[i - 2], p = sf(pv), after = following(tokens, i);
    if (!pv) return false;
    const { all, said, elder, child } = sameVoice(tokens, i);
    if (/(?:くれ|もらえ)[んぬ]か$/.test(before(tokens, ka ? i + 1 : i).replace(/のう$/, ""))) return true;                     // 預かってくれぬかのう
    if (/^[？?]/.test(after)) {
      const w = ka ? pv : p === "か" ? pp : null;                                                           // 飯はまだかのう？・元気にしておるかのう？
      if (/(?:くれ|もらえ)[んぬ]か?$/.test(before(tokens, i))) return true;                                     // 手伝ってくれんかのう？
      return !!w && (sf(w) === "まだ" || (elder && w.pos === "名詞" && !/^(サ変接続|接尾|数)$/.test(w.pos_detail_1)) || (/^(動詞|形容詞|助動詞)$/.test(w.pos) && w.conjugated_form === "基本形" && elder));
    }
    if (!NOU_END.test(after)) return false;
    if (/^(うて|ええ|すまん|すみません|すんません|いかん|あかん|ならん|けしからん|ほんに|まことに|なるほど|もんじゃ|もんぢゃ|けえ|だから|じゃから)$/.test(p)) return true;
    if (/じゃけ[えん]$/.test(before(tokens, i))) return true;                                               // じゃけえのう
    if (/[らんたいるう]けん$/.test(before(tokens, i)) && elder) return true;                                  // 知らんけんのう
    if (ka || p === "か") {
      const w = ka ? pv : pp, q = sf(w);
      if (!ka && /[うっいん][ただ]か$/.test(before(tokens, i))) return true;                                  // 人ちごうたかのう
      // よ|やく|かのう・せ|ん|たく|かのう・い|どう|かのう(予約可能・選択可能・移動可能)
      const head = before(tokens, ka ? i : i - 1);
      if (!elder && !/^(もの|もん|こと|の|ん|なに|だれ|どこ|いつ)$/.test(q) && /^[ぁ-ゖ]+$/.test(head) && head !== q && !KA_WORD.test(head)) return false;
      if (/^(来る|ある|もの|もん|こと|何|なに|なん|誰|だれ|どこ|いつ|いくつ|そう|どう|の|ん)$/.test(q)) return true;                  // 手伝ってくれんかのう・行くのかのう
      if (KA_WORD.test(head)) return !/^しよう$/.test(head);
      if (w && /^(名詞|副詞)$/.test(w.pos)) return (kaNoun(w) && (elder || said || !/[一-鿿]/.test(q) || KA_KANJI.test(q))) || (elder && !/^(サ変接続|接尾|数)$/.test(w.pos_detail_1));      // 明日は雨かのう・まだかのう
      if (w && w.pos === "助詞") return false;                                                               // だれでもかのう・一回だけかのう(可能)
    }
    if (NOU_CUT.test(before(tokens, i)) && !(/^(ん|ぬ)$/.test(p) && pp && pp.pos === "動詞" && pp.surface_form.length > 1)) return false;
    if (p === "ない") return !child && ((elder && !!pp && pp.pos === "助詞" && !/^(て|で)$/.test(sf(pp))) || /(?:仕方が?|しかたが?|しょうが|しようが|[一-鿿][がも]|かね[がも]|もったい|とんでも|どこにも|なんも)ない$/.test(before(tokens, i)));
    if (/[ゃやはもあ]せん$/.test(before(tokens, i))) return true;                                              // おりゃせんのう
    if (/^(ん|ぬ)$/.test(p) && pv.pos === "助動詞") return !!pp && /^(動詞|助動詞)$/.test(pp.pos) && (!/^[ぁ-ゖ]$/.test(sf(pp)) || (sf(pp) === "せ" && !!tokens[i - 3] && /^(動詞|助詞)$/.test(tokens[i - 3].pos)));   // しんのう・さんのう は除く
    if (p === "で" && pv.pos === "助動詞") return !ka && (elder || /^(元気|達者)$/.test(sf(pp)));               // 酒が好きでのう・元気でのう
    if (pv.pos === "助詞") {
      if (!elder && /^(が|は|も|を|に|と)$/.test(p) && (sf(pp) === "の" || !/[一-鿿]/.test(all)) && !(/^[、…]/.test(after) && /(?:それ|これ|あれ|だ|むかし)[はが]$/.test(before(tokens, i)))) return false;      // からだをうごかすのはのう。(脳)
      return !ka && /^(が|は|も|を|に|と|ぞ|よ|わ|か|て|で|から|けど|けれど|じゃ|ほど|まで|って|かい|かな|かいな|のに)$/.test(p);
    }
    const past = p === "た" || (p === "だ" && pv.conjugated_type === "特殊・タ");
    if (pv.pos === "助動詞" && /^(だ|じゃ|や|う|です)$/.test(p) && !past) return sf(pp) !== "しょ";                 // しょうのう(樟脳)
    if (!/^(動詞|形容詞|助動詞)$/.test(pv.pos) || pv.conjugated_form !== "基本形" || p.length < 2 && !past) return false;
    // よう来たのう・困ったのう・ございますのう。幼い子の「食べちゃったのう」「ころんだのう」は除く
    return ka || elder || (!child && ((pv.pos === "形容詞" && !CHILDLIKE.test(p)) || p === "ます" || /^冷え/.test(p) || (past && (OLD_TA.test(before(tokens, i)) || (/[一-鿿]/.test(before(tokens, i)) && !/^[！!]/.test(after) && !CHILD_DID.test(before(tokens, i)))))));
  }

  // ---- トークン1つを変換。返り値は [変換結果, 規則名(診断用)] ---------------------------
  function convertToken(tokens, i) {
    const t = tokens[i], s = t.surface_form;
    if (!HAS_HIRA.test(s)) return [s, ""]; // 平仮名を含まない(漢字のみ・片仮名・記号・英数)
    let out, rule;
    // べる|ずさん(さん の付いた、解析器の知らない名前)。杜撰 は、後ろが な・だ・の か、前が助詞・副詞などの時
    if (s === "ずさん" && i > 0 && /[ぁ-ゖァ-ヺー]$/.test(tokens[i - 1].surface_form) && !/^(副詞|接続詞|感動詞|連体詞)$/.test(tokens[i - 1].pos) && !(/^助(詞|動詞)$/.test(tokens[i - 1].pos) && /^(?:[にはがもでとのをてかなやた]|より|ほど|くらい|ぐらい|まで|さえ|だけ|ばかり|など|って|から|ので|のに|けど)$/.test(tokens[i - 1].surface_form)) && !/^(な|だ(?!け)|です|すぎ|極|さ)/.test(rest(tokens, i + 1))) { t.skFix = true; hold(t); return [s, ""]; }
    if ((s === "のう" || s === "かのう") && nouOk(tokens, i, s === "かのう")) return [sure(t, s.slice(0, -2) + "なう"), "particle"];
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
  // かう は、かうして・かういふ のような続きの時だけ目印にする(からかうしかない・からかういい機会 は今の文)。
  // くゎ・ぐゎ は、会社・正月・元日 などの続きの時だけ(ぐゎんと・ぐゎしゃん・ぐゎらり は今の文の音)。
  // ちゃうだい(頂戴)は 忘れちゃう|だいね・寝ちゃう|だいじょうぶ と、てんじゃう(天井)は 何して|ん|じゃ|うちの と紛れる。頂戴 は名詞や副詞のすぐ後にも来る(もっとちゃうだい)ので、紛れる形の方を除く
  const HIST_MARK = /ゐ[るたてまなられりつ]|(?<!(?<![こそあど])れ|(?<!だ)け|[べせめっ寝見])ちゃうだい(?![たぶ]|じ[ょな]|す[きぎ])|くゎ(?:[いうじ]|ちゃう|つ(?!ん)|し(?!ゃ)|く(?![ゎっん])|ん(?![とっー、。！？!?…]|くゎん))|ぐゎ(?:う|[いつ](?!ん)|ん[じねぼ])|(?<![ぁ-ゖ])ちゃうど|てんじゃう(?![ちる])|(?:[ぁ-ゖ一-鿿](?!ゑ(?:びす|み)))ゑ|でせう|ませう|だらう(?!ま|れ|な|ご|だら|ち[にのはでがも]|がい[しをや薬]|る[させ]|しろ|け[たてるよ]|か[っんぶ]|とう)|[はがもで]あらう|たらう(?=[。、ねよ」]|と(?!う)|が(?!い)|か(?!が|れ|っ|ん|ぶ|り)|$)|やう(?:に|な(?![ぎじずづ]|され|り[声ごを]))|さう[しで]|(?<![一-鿿むたかつ])かう(?:し(?:[てた]|よう|ちや|ま[しすせ]|な[けさ])|い(?:ふ|ひ|は[れん]|つ[たてちと]))|[言云思]ふ|といふ|[言云思]ひ[まて]|(?<![一-鿿])[言云思]は[なれずぬ]|なほ(?:、|さら|さう)|まづ[、は第]|候ふ|(?<![補支供需配時日週月年有昇減俸恩女自発受初任薪])給[ふひ]|わづか/;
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
        if (!(x === "う" && (/^[てた]/.test(y) || U_ONBIN.test(text.slice(pos + n + 1, pos + n + 13))))) e = HA_ROW[x] || x;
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
      if (!isKanaCh(b) || (/[ヽヾ]/.test(ch) && /^[ 　]?[(（｡ﾟ゜]/.test(text.slice(i + 1, i + 3)))) continue;                 // 晴れるはずヽ(^o^)丿 は顔文字の腕
      if (ch === "ゝ" || ch === "ヽ") { const k = DAKU_B.indexOf(b); c[i] = k < 0 ? b : DAKU_A[k]; }        // 清音で繰り返す(たゞ ではない方)
      else if (ch === "ゞ" || ch === "ヾ") { const k = DAKU_A.indexOf(b); c[i] = k < 0 ? b : DAKU_B[k]; }   // 濁音で繰り返す(たゞ=ただ)
    }
    return c.join("");
  }
  // 句の終わりの、勢いや伸ばしの っ・ー・ぅ(待っていますっ！・しまえーっ！・ですぅ！)。解析器はこれを語の一部と読もうとして、前の語まで壊す。
  // 解析の間だけ ！ とみる(同じ長さ)。残すもの: 二字までの声(あっ・ちょっ)、いたっ(痛)、ほかの語の形かもしれない伸ばし
  // (知らねぇ・うるせー＝ない・さい、だろぉ・行こー＝だろう・行こう)
  //   伸ばしを外すのは、文の終わりに来る語の時だけ。外来語や別の語(れんじゃー・さっかー・こえー＝怖い・うめさわー)は、外すと別の語に読まれる
  const EMPH = /(?<![ーぁぃぅぇぉ〜～っッ])[ーぁぃぅぇぉ〜～っッ]+(?=[ 　]*(?:[！!？?。．、…‥―─」』）)♪♡☆★\u2600-\u27bf\ud83c-\ud83e\r\n]|[（(](?:笑|泣|涙|汗|怒)|$))/g;
  const JYA = "(?:[うくぐすつぬぶむるたない]ん|なん|[うのだ]|そう)じゃ";
  const LENGTHEN = {
    "ー": new RegExp("(?:[あさたなまやだいしちにみりうくぐすずつぬぶむるよぞ]|(?<!っ)か|(?<![さっ])わ|[まらがたさかろなばや]え|^え|^じゃ|じじゃ|" + JYA + ")$"), "ぁ": new RegExp("(?:[あかさたなまやわだ]|" + JYA + ")$"),
    "ぃ": /[いしちにみり]$/, "ぅ": /[うくぐすつぬぶむる]$/, "ぇ": /(?:[っん][てで]|(?:[^こ]|^)え)$/, "ぉ": /[よぞ]$/
  };
  LENGTHEN["〜"] = LENGTHEN["～"] = LENGTHEN["ー"];
  const SOUND = /(?:^|[^ぁ-ゖ]|[がはにをで])(?:しゅう|じゅう|ちゅう|きゅう|ぎゅう|ぴゅう|びゅう|ひゅう|くう|ぐう|すう|ふう|ぷう|ぶう|ぬう|ほう|ぼう|ぞう|ばう|わう|あう|くい|ぐい|ぎい|ほほ|(?:..)?(?:ばうばう|あうあう|じゅうじゅう|おえ))$/;
  function hideEmphasis(text) {
    return text.replace(EMPH, (e, at) => {
      let from = at;                                                         // 前に続く平仮名(長い叫びでは、ここまで見れば足りる)
      while (from > 0 && at - from < 200 && /[ぁ-ゖ]/.test(text[from - 1])) from--;
      let w = text.slice(from, at), kept = "";
      if (!w || SOUND.test(text.slice(Math.max(0, at - 8), at)) || (/[っッ]$/.test(e) && /^[、 　]と/.test(text.slice(at + e.length)))) return e;        // すうっ、と
      if (LENGTHEN[e[0]] && (!LENGTHEN[e[0]].test((from > 0 && text[from - 1] === "ー" ? "ー" : "") + w) || (/^[ー〜～]/.test(e) && /のう$/.test(w)))) {                         // 伸ばしは残し、っ だけ外す
        const k = e.search(/[っッ]/);
        if (k < 0) return e;
        kept = e.slice(0, k); w += kept; e = e.slice(k);
      }
      const head = from === 0 || !/[一-鿿々ァ-ヺー]/.test(text[from - 1]);        // 仮名だけの句
      if ((head && w.length < 3 && !/^(?:もう|そう|こう|どう|いう|まえ)$/.test(w)) || (/(?:^|[^てでに])いた$/.test(w) && !/(?:誰か|だれか|[人者敵犬猫奴子鳥虫魚]が)いた$/.test(text.slice(Math.max(0, from - 2), from) + w)) || /(?:^|[^ぁ-ゖ]|[がはも])おもい$/.test(w) || (/か$/.test(w) && /^[っッ]$/.test(e) && text[at + kept.length + 1] === "…") || (/いて$/.test(w) && /(?:^|[^ぁ-ゖ])いて$/.test(w)) ||
        (/[ゃゅょっぁぃぅぇぉ]$/.test(w) && !/^.+じゃ$/.test(w) && !(w === "じゃ" && !head)) || (head && /^[あうえおわんぐぎがはひふへほきくゃぁぃぅぇぉっ]+$/.test(w))) return kept + e;
      return kept + "！".repeat(e.length);
    });
  }
  function restoreEmphasis(src, text, pieces) {
    for (const p of pieces) {
      if (p.conv.length !== p.L) continue;
      let c = null;
      for (let k = 0; k < p.L; k++) { const at = p.start + k; if (text[at] === "！" && src[at] !== "！" && p.conv[k] === "！") (c = c || p.conv.split(""))[k] = p.keep ? src[at] : SK.fullSizeKana(src[at]); }
      if (c) { p.conv = c.join(""); p.said = src.slice(p.start, p.start + p.L); }
    }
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
  // 「旧」の印の規則は、旧い綴りの文をもう一度変えないためのもの。小さい っ・ゃ の出る文は今の綴りなので当てない。「地」の印の規則は、せりふの中では当てない
  const MODERN_KANA = /[ぁぃぅぇぉっゃゅょゎ]/;
  function sentenceAt(text, i) {
    let a = i, b = i;
    while (a > 0 && !/[。！？!?\n]/.test(text[a - 1])) a--;
    while (b < text.length && !/[。！？!?\n]/.test(text[b])) b++;
    return text.slice(a, b);
  }
  function inSpeech(text, i) {
    let d = 0;
    for (let k = 0; k < i; k++) { if (/[「『]/.test(text[k])) d++; else if (/[」』]/.test(text[k])) d = Math.max(0, d - 1); }
    return d > 0;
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
        if (any && ((any.includes("旧") && MODERN_KANA.test(sentenceAt(text, i))) || (any.includes("地") && inSpeech(text, i)))) continue;
        if (conv && inReading(text, i)) continue;
        if (pieces[a].t.skNeed && /^ゐる/.test(conv) && !(any && any.includes("居"))) continue;       // 保証人いるの・飴ちゃんいる？(要る)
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
  const READING = /([一-鿿㐀-䶿々]+)[（(]([ぁ-ゖ]{2,})(?=[）)、，,・　 ／\/])/g;
  //   送り仮名のある語(重い（おもい）・向こう（むこう）)は、読みが同じ送り仮名で終はる時だけ、語ごとの表で決める(楽しい（かも）は読みではない)。
  const READ2 = /([一-鿿㐀-䶿々]+([ぁ-ゖ]{1,3}))[（(]([ぁ-ゖ]{2,})(?=[）)、，,・　 ／\/])/g;
  const READ_NG = new Set("かずき ふじこ おおえど おおえどせん かつじ いおり たまえ ふみえ すみえ ともえ なつえ かつえ まきえ かなえ みずえ あいざわ あいかわ ゆういち いとい のうし ごうら しばい さえき あこう ごうはら こうら ほうらん とくしょう おしん じんぼう すがい おけつ そくい".split(" "));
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
      const ps = pieces.filter((p) => p.start < at + n && p.start + p.L > at);
      if (h === null) { for (const p of ps) p.t.skRead = true; continue; }      // 清い（きよい）は、人の名(清井)ではない
      if (ps.map((p) => p.conv).join("") !== h && !SK.spanReplace(pieces, at, n, h, "reading")) continue;
      for (const p of ps) p.t.skHold = p.t.skFix = p.t.skRead = true;
    }
    READING.lastIndex = 0;
    let m;
    while ((m = READING.exec(text))) {
      const at = m.index + m[1].length + 1, n = m[2].length;
      let h = null;
      // 親文字で決まる綴りを先に、どの長さでも決まらなければ「その読みの語がどれも同じ綴り」で決める(五浦（ごうら）→ がうら のやうな、別の語しか無い読みは除く)
      for (const strict of [true, false]) for (let i = Math.max(0, m[1].length - 6); i < m[1].length && h === null && (strict || !(READ_NG.has(m[2]) || (m[1][0] === "裕" && /^ゆう/.test(m[2])))); i++) h = SK.rubyHist(m[1].slice(i), m[2], common, strict);
      // 全体では表に無い読み。終わりの語が表にあれば、そこだけ決める: 八坂神社（やさかじんじゃ）・上野公園（うえのこうえん）・人形町（にんぎょうちょう）・藤原氏（ふじわらうじ）
      if (h === null) {
        const inside = (p) => p.start < at + n && p.start + p.L > at, base = m[1];
        // 読みと同じ仮名の別の語(間桐（まとう）は 纏ふ、和希（かずき）は 被き ではない)
        const ps = pieces.filter(inside), word = m[2] !== "むこう" && !ps.some((p) => /^(?:助|副詞|接続|感動)/.test(p.t.pos) && !/^[など]$/.test(p.t.surface_form));      // 推定値（というか…）・彼氏（もういない）は読みではない
        if (base.length > 1) for (const p of ps) if (((word && p.rule === "verb") || READ_NG.has(m[2]) || base[0] === "裕") && p.L === p.t.surface_form.length) { p.conv = SK.fullSizeKana(p.t.surface_form); p.cand = false; p.t.skHold = p.t.skFix = true; }
        let done = null;
        for (let k = 1; k < base.length && !done; k++) {
          const end = base.slice(-k);
          if (k === 1 ? (!/^[町氏]$/.test(end) || base === "杜氏") : !/[園社泉音館校院場店行港道会所城橋堂寺局庁駅線号室楼亭荘業団塔宮殿籠定書式典賞祭学]$/.test(end)) continue;     // 宗祐（そうゆう）のような人の名は、綴りが決まらない
          for (let r = Math.min(n - 1, 5 * k); r >= (k > 1 ? 3 : 2) && !done; r--) { const x = SK.rubyHist(end, m[2].slice(-r), common, true); if (x !== null) done = [r, x, k]; }
        }
        const front = done && SK.rubyHist(base.slice(0, -done[2]), m[2].slice(0, n - done[0]), common, true);      // 前の語も表にあれば、全体が決まる: 上野（うえの → うへの）・東京都
        if (front) h = front + done[1];
        else if (done) {
          const [r, x] = done, o = at + n - r, ps = pieces.filter((p) => p.start < at + n && p.start + p.L > o);
          if ((ps[0].start === o && ps.map((p) => p.conv).join("") === x) || SK.spanReplace(pieces, o, r, x, "reading")) for (const p of pieces) if (p.start < at + n && p.start + p.L > o) p.t.skHold = p.t.skFix = true;
        }
        if (/^藤[田丸山木島野枝代]/.test(base) && /^ふじ(?!ん)/.test(m[2])) { const p = pieces.find((q) => q.start === at); if (p && p.conv.startsWith("ふじ") && p.L === p.conv.length) { p.conv = "ふぢ" + p.conv.slice(2); p.cand = false; p.rule = "reading"; p.t.skHold = true; } }
      }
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
  // 今日は風が強いよ|う(強ひよう)・さみし|いよ|う・結婚し|た|いよ|う(居よう)と割れた所を、強い・さみしい・たい と よう に戻す。重税を強いよう は 強ひよう のまま
  function mendYou(tokens) {
    for (let i = tokens.length - 1; i > 0; i--) {
      const u = tokens[i], v = tokens[i - 1], w = tokens[i - 2];
      if (u.surface_form !== "う" || v.pos !== "動詞" || !/^強?いよ$/.test(v.surface_form)) continue;
      const cut = v.surface_form === "いよ" && w, adj = cut && w.pos === "形容詞" && w.conjugated_form === "ガル接続" && w.basic_form === w.surface_form + "い";
      const tai = cut && w.surface_form === "た" && w.pos === "助動詞" && tokens[i - 3] && /^(動詞|助動詞)$/.test(tokens[i - 3].pos) && tokens[i - 3].conjugated_form === "連用形";
      if (!adj && !tai && !(v.surface_form === "強いよ" && !/^(を|に)$/.test(sf(w)))) continue;
      const base = adj ? w.basic_form : tai ? "たい" : "強い";
      Object.assign(u, { surface_form: "よう", basic_form: "よう", pos: "名詞", pos_detail_1: "非自立", conjugated_type: "*", conjugated_form: "*" });
      Object.assign(adj || tai ? w : v, { surface_form: base, basic_form: base, conjugated_form: "基本形" }, tai ? { conjugated_type: "特殊・タイ" } : { pos: "形容詞", pos_detail_1: "自立", conjugated_type: "形容詞・イ段" });
      if (adj || tai) tokens.splice(i - 1, 1);
    }
  }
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
    mendYou(tokens);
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
  //   asIs: 平仮名を変えない(設定「平仮名を歴史的仮名遣ひにする」が切)。語に分けるだけで、字は小書きも含めて元のまま返す。漢字と片仮名の手順は、語の切れ目と品詞だけを使う
  SK.analyze = function (text, tokenizer, useFallback, model, sense, common, names, asIs) {
    const read = (s) => analyze(s, tokenizer, useFallback, model, sense, common, names, asIs);
    return SK.stretchRead && !asIs ? SK.stretchRead(text, read, names) : read(text);                   // 勢いで伸ばした語(stretch.js)
  };
  function analyze(text, tokenizer, useFallback, model, sense, common, names, asIs) {
    // 入力にある踊り字(いたゞく・こゝ)は解析器が読めない(て|い|た|ゞ|く → 誤って てゐたゞく)。
    // 展開した文(同じ長さ)で解析・変換し、最後に、変わらなかった字だけ踊り字へ戻す。
    const src = text;
    text = expandOdoriji(text);
    const spans = historicalSpans(text);
    const plain = text;
    text = hideEmphasis(text);
    const tokens = tokenize(tokenizer, text);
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
      const [conv, rule] = keep || asIs ? [t.surface_form, ""] : convertToken(tokens, i);
      // フォールバック候補 = 変換されなかった平仮名だけのトークン
      const cand = !!useFallback && !keep && !rule && ALL_HIRA.test(conv);
      pieces.push({ t, start, L: t.surface_form.length, conv, rule, cand, keep });
    }
    if (asIs) {                                                              // 解析のために開いた踊り字と、隠した勢いの っ も、元の字に戻す
      for (const p of pieces) { const s = src.substr(p.start, p.L); if (s !== p.conv) p.conv = p.said = s; }
      return pieces;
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
        if (cover.length && cover[0].t.skFix && /^ゐ/.test(cover[0].conv)) continue;                 // 敵|いない(居ない)。敵ひ(かなひ)ではない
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
    // 綴りが 1 つに決まる漢語(lone.js)
    if (SK.loneApply) SK.loneApply(text, pieces);
    if (SK.commonApply) SK.commonApply(text, pieces, !!common);
    if (names && SK.namesApply) SK.namesApply(text, pieces);
    if (text !== plain) restoreEmphasis(plain, text, pieces);
    if (plain !== src) restoreOdoriji(src, plain, pieces);
    return pieces;
  }

  // ---- 表記の好み(任意): 合略仮名 -----------------------------------------------------
  //   style = { ligature, hentaigana, model, sense, common, names, kyuji, kata, oldwords, hira, small }(model・sense・common・names はSK.analyze に渡すだけ。kyuji は旧字体への変換で kyuji.js が、kata は片仮名の変換で kata.js が、oldwords は戦前の表記の語で oldwords.js が、hentaigana は変体仮名で hentai.js が行う。
  //   hira: false = 平仮名を変えない(SK.analyze の asIs。無ければ変える)、small: true = 小さい仮名を使ふ(smallBack))。語の特定に kuromoji の品詞を使い、迷ったら変えない。
  //   既に歴史的仮名遣いの文(keep)には触らない(旧仮名の 言は|ば 等を助詞 は と誤解析するため)。
  //   合略仮名: 助詞 より → ゟ / 名詞 こと → 𛄣(U+1B123 HIRAGANA DIGRAPH KOTO, Unicode 18)
  const LIG_YORI = "ゟ", LIG_KOTO = "\u{1B123}";
  function applyStyle(pieces, style) {
    if (!style || !style.ligature) return;
    for (const p of pieces) {
      const t = p.t, s = t.surface_form;
      if (p.keep || p.conv !== s) continue;
      const was = p.rule; p.rule = "style";
      if (s === "より" && t.pos === "助詞") p.conv = LIG_YORI;
      else if (s === "こと" && t.pos === "名詞" && t.pos_detail_1 !== "固有名詞") p.conv = LIG_KOTO;
      else p.rule = was;
    }
  }
  // 片仮名の合略仮名 コト → ヿ / トキ → 𛄤(U+1B124) / トモ → 𪜈。漢字片仮名交じり文(平仮名を含まない文)で、
  // 漢字+片仮名の送り仮名に続く時だけ(為スコト・来ルトキ・少クトモ)。kuromoji はこの文体を解析できず、
  // 単独の コト・トキ・トモ は人名や鳥の名(トモさん・トキが飛ぶ)なので、品詞ではなく字の並びで見る。
  const KATA_LIG = { "コト": "ヿ", "トキ": "\u{1B124}", "トモ": "\u{2A708}" };
  function kataLigatures(s) {
    return s.replace(/[^。！？!?\n]+/g, (seg) => /[ぁ-ゖ\u{1B000}-\u{1B12F}]/u.test(seg) ? seg
      : seg.replace(/(?<=[一-鿿㐀-䶿々][ァ-ヶ]{1,3})(?:コト|トキ|トモ)/g, (m) => KATA_LIG[m]));
  }
  //   hens: 変体仮名の印(hentai.js)。踊り字の後、終わりに書く。map(訳のため)は、書いた後の位置に直す
  const finish = (s, useOdoriji, style, cuts, map, around, hens) => {
    const src = s, write = !!hens && hens.some(Boolean), m = useOdoriji && write ? map || [] : map;
    if (useOdoriji) s = SK.odoriji(s, cuts, m, around, useOdoriji === "short");      // "short": くの字点は書き下す
    if (write) { const back = map ? [] : null; s = SK.hentaiWrite(src, s, hens, useOdoriji ? m.slice() : null, back); if (map) map.splice(0, map.length, ...back); }
    return style && style.ligature ? kataLigatures(s) : s;
  };
  const hensOf = (p) => p.hen || new Array(p.conv.length).fill(0);
  // つ の後の っ は つつ と書き下す(うつつてゐる・つつ込む・つつと)。ゝ と書いた本もあるが、著者の数では半々で、本文では つつ の方が多い。ゝ の方がはっきり多い
  // つゝ立つ・つゝつく だけを ゝ にする(docs/engine.md「踊り字」)
  const tsuHead = (text, at) => /^つっ(?:[立起]|つ[かきくけこい])/.test(text.slice(at, at + 4)) && !/[っつ]$/.test(text.slice(0, at));

  // 踊り字を使ってよい所の印(SK.odoriji の cuts)を、語 1 つの出力の字ごとに作る。text: 元の文
  function cutsOf(p, prev, text) {
    const f = p.said || p.t.surface_form, m = SK.repeatMarks(f, p.conv);            // said: 勢いの っ を隠して解析した語の、元の字
    if (m.length) m[0] = (m[0] & ~3) | (/^[とのて]$/.test(p.conv) || (p.conv === "のち" && prev && prev.conv === "その") ? 2 : 1);
    if (p.conv.length === f.length) for (let i = f.indexOf("つっ"); i >= 0; i = f.indexOf("つっ", i + 1)) if (!(i === 0 && tsuHead(text, p.start))) m[i + 1] |= 3;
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

  // 小さい仮名を使ふ(設定)。語ごとに、元の字と見くらべて小書きに戻す(kana.js の smallKana)。spanReplace でまとめて置き換へた語は、一つにして見る。
  // 規則も変体仮名の印も大書きの字を見るので、その後で呼ぶ。小書きに戻した字には、変体仮名を使はない
  function smallBack(text, pieces) {
    const cont = (p) => !!p && p.span && !p.head && p.conv.length === (p.tail || 0);
    for (let i = 0, j; i < pieces.length; i = j + 1) {
      j = i;
      if (pieces[i].span) while (cont(pieces[j + 1]) && (j === i || !pieces[j].conv)) j++;
      // 合拗音の く と わ が、別の語に分かれてゐることがある(じゅう|がつ → じふぐ|わつ)
      while (pieces[j + 1] && /[くぐ]$/.test(pieces[j].conv) && /^わ/.test(pieces[j + 1].conv)) { j++; if (pieces[j].span) while (cont(pieces[j + 1]) && !pieces[j].conv) j++; }
      const src = text.slice(pieces[i].start, pieces[j].start + pieces[j].L), out = j === i ? pieces[i].conv : pieces.slice(i, j + 1).map((p) => p.conv).join("");
      if (!SK.hasSmall(src, out)) continue;
      const now = SK.smallKana(src, out);
      if (now === out) continue;
      let at = 0;
      for (const p of pieces.slice(i, j + 1)) {
        const c = now.substr(at, p.conv.length);
        at += p.conv.length;
        if (p.hen) for (let k = 0; k < c.length; k++) if (c[k] !== p.conv[k]) p.hen[k] = 0;
        p.conv = c;
      }
    }
  }

  // 解析から表記の好み・旧字体・片仮名までの共通の手順(convert / convertRun)
  function process(text, tokenizer, useFallback, style) {
    const pieces = SK.analyze(text, tokenizer, useFallback, style && style.model, style && style.sense, style && style.common, style && style.names, !!style && style.hira === false);
    applyStyle(pieces, style);
    const skip = style && (style.kyuji || style.oldwords) && SK.chineseSpans ? SK.chineseSpans(text) : null;      // 中国語の所
    if (style && style.kyuji && SK.kyujiApply) SK.kyujiApply(text, pieces, 0, !!style.common, skip);
    if (style && style.oldwords && SK.oldwordsApply) SK.oldwordsApply(text, pieces, !!style.kyuji, !!style.common, skip);
    if (style && style.kata && SK.kataApply) SK.kataApply(text, pieces);
    pieces.hen = !!(style && style.hentaigana && SK.hentaiApply) && SK.hentaiApply(pieces, style.hentaigana);      // 印だけ。字は finish で書く
    if (style && style.small) smallBack(text, pieces);
    return pieces;
  }

  // 1文字列の変換(単独ノード・ルビ読み・単体テスト用)
  SK.convert = function (text, tokenizer, useOdoriji, useFallback, style) {
    if (!tokenizer) return SK.convertString(text, style);
    const pieces = process(text, tokenizer, useFallback, style);
    let out = "", cuts = useOdoriji ? [] : null, hens = pieces.hen ? [] : null;
    pieces.forEach((p, i) => { out += p.conv; if (cuts) for (const x of cutsOf(p, pieces[i - 1], text)) cuts.push(x); if (hens) for (const x of hensOf(p)) hens.push(x); });
    return finish(out, useOdoriji, style, cuts, null, null, hens);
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
    if (!tokenizer) return strings.map((s) => SK.convertString(s, style));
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
    const cuts = strings.map(() => []), hens = pieces.hen ? strings.map(() => []) : null;
    let mark = null, hen = null, off = 0, prev = null;
    const put = (k, x, p) => { out[k] += x; if (mark) cuts[k].push(...mark.slice(off, off + x.length)); if (hen) hens[k].push(...hen.slice(off, off + x.length)); off += x.length; if (trace) trace.push([k, x.length, p]); };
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
      off = 0;
      if (useOdoriji) { mark = cutsOf(p, prev, concat); prev = p; }
      if (hens) hen = hensOf(p);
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
    // 隣のノードの字: [前の 3 字, 後ろの 8 字, 前の 3 字が空白でも、その前に字があるか(HTML の改行と字下げを、文の頭と見ないやうに)]
    const near = (k) => { const b = out.slice(Math.max(0, k - 6), k).join("").slice(-3); return [b, out.slice(k + 1, k + 9).join("").slice(0, 8), !b.trim() && out.slice(0, k).some((x) => /\S/.test(x))]; };
    return out.map((x, k) => finish(x, useOdoriji, style, cuts[k], trace && trace.maps[k], useOdoriji ? near(k) : null, hens && hens[k]));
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
  SK.convertString = function (text, style) {
    if (style && style.hira === false) return text;
    let out = "", buf = "";
    const flush = () => { if (buf) { const s = convertJapaneseRun(buf); out += style && style.small ? SK.smallKana(buf, s) : s; buf = ""; } };
    for (const ch of text) {
      if (SK.isJapaneseChar(ch)) buf += ch;
      else { flush(); out += ch; }
    }
    flush();
    return out;
  };
})(globalThis.SK);
