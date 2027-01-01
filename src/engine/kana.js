// kana.js — 仮名ユーティリティ / kana helpers
//
// エンジンは複数の古典的スクリプト(kana/lexicon/convert)を background で読み込み、
// globalThis.SK 名前空間を共有する。バンドラは不要。
globalThis.SK = globalThis.SK || {};
(function (SK) {
  "use strict";

  // --- 促音の大書き化 --------------------------------------------------------
  // 歴史的仮名遣い(伝統的正書法)では促音を大書きの「つ」で書く。
  // 例: 勝って → 勝つて  /  言って → 言つて
  // 平仮名の「っ」だけを対象にする。片仮名は kata.js(設定「片仮名を戦前の書き方にする」)が扱う。
  //
  // 注意: 拗音(小書きの ゃゅょ)の展開は語源に依存する
  //   きょう → きやう / けふ / きよう …
  // ので一般規則では扱わず、辞書(lexicon.js)に任せる。形態素解析器を
  // 積む Phase 2 で自動化する。
  SK.fullSizeSokuon = function (s) {
    return s.replace(/っ/g, "つ");
  };

  // 平仮名の小書き仮名 → 大書き(伝統的正書法は小書きを用いない)。
  //   拗音 ゃゅょ→やゆよ / 促音 っ→つ / 小母音 ぁぃぅぇぉ→あいうえお / ゎ→わ
  // 片仮名はここでは触らない(kata.js が扱う)。
  const SMALL_TO_FULL = {
    "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お",
    "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ", "っ": "つ", "ゕ": "か", "ゖ": "け"
  };
  SK.fullSizeKana = function (s) {
    return s.replace(/[ぁぃぅぇぉゃゅょゎっゕゖ]/g, (c) => SMALL_TO_FULL[c]);
  };

  // --- 小さい仮名を使ふ(設定「小さい仮名を使ふ」) --------------------------------
  // 変換はどの手順も大書きで進め、出来上がった字のうち、元の字の小書きにあたる所だけを小書きに戻す: とおって → とほつて → とほって・きょう(京) → きやう → きゃう・
  // しょうがつ → しやうぐわつ → しゃうぐゎつ・ニュース → ニユース → ニュース。綴りごと変はつて無くなつた小書き(きょう → けふ・がっこう → がくかう)は戻らない。
  //   src = 元の字、out = 変へた後の字(長さは違つてよい)。返り値は out と同じ長さ
  const BIG = new Map([...Object.entries(SMALL_TO_FULL), ..."ァアィイゥウェエォオッツャヤュユョヨヮワ".match(/../g).map((x) => [x[0], x[1]])]);
  const YAYUYO = new Map([..."やゃゆゅよょヤャユュヨョ".match(/../g).map((x) => [x[0], x[1]])]);      // 京 きょう → きやう のやうに、段が替はることがある
  SK.SMALL_KANA = /[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮ]/;
  const yayuyo = (a, b) => (/[ゃゅょ]/.test(a) && /[やゆよ]/.test(b)) || (/[ャュョ]/.test(a) && /[ヤユヨ]/.test(b));
  const back = (a, b) => (BIG.get(a) === b ? a : yayuyo(a, b) ? YAYUYO.get(b) : b);
  // 合拗音(かいしゃ → くわいしや → くゎいしゃ・にっこう → につくわう → にっくゎう)は、元の文に小さい ゎ が無くても小さくする。読みやすくするための設定なので、しゃ・っ とそろへる
  const KWA = /[くぐ]わ/;
  SK.hasSmall = (src, out) => SK.SMALL_KANA.test(src) || (KWA.test(out) && /[かがこご]/.test(src));
  SK.smallKana = function (src, out) {
    const n = src.length, m = out.length;
    if (src === out || !SK.hasSmall(src, out)) return out;
    if (n === m && [...src].every((c, i) => c === out[i] || BIG.get(c) === out[i])) return src.replace(/[^]/g, (c, i) => back(c, out[i]));
    if (n * m > 1e6) return out;
    // 二つの字の並びを、一番安く合はせる(同じ字・大書きにしただけの字 0、ょ → や と か → くわ 0.5、違ふ字・足りない字・余る字 1)
    const kwa = (i, j) => j > 1 && out[j - 1] === "わ" && (out[j - 2] === "く" ? /[かこ]/ : out[j - 2] === "ぐ" ? /[がご]/ : /$^/).test(src[i - 1]);
    const w = m + 1, cost = new Float32Array((n + 1) * w), sub = (a, b) => (a === b || BIG.get(a) === b ? 0 : yayuyo(a, b) ? 0.5 : 1);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++)
      cost[i * w + j] = !i ? j : !j ? i : Math.min(cost[(i - 1) * w + j - 1] + sub(src[i - 1], out[j - 1]), cost[(i - 1) * w + j] + 1, cost[i * w + j - 1] + 1, kwa(i, j) ? cost[(i - 1) * w + j - 2] + 0.5 : Infinity);
    const c = out.split("");
    for (let i = n, j = m; i > 0 && j > 0;) {
      const now = cost[i * w + j];
      if (kwa(i, j) && now === cost[(i - 1) * w + j - 2] + 0.5) { c[j - 1] = "ゎ"; i--; j -= 2; }
      else if (now === cost[(i - 1) * w + j - 1] + sub(src[i - 1], out[j - 1])) { c[j - 1] = back(src[i - 1], out[j - 1]); i--; j--; }
      else if (now === cost[(i - 1) * w + j] + 1) i--; else j--;
    }
    return c.join("");
  };

  // --- 文字種判定 ------------------------------------------------------------
  // 日本語文字(平仮名・片仮名・漢字・々ヶヵ)か?
  const JP = /[ぁ-ゖァ-ヺー一-鿿㐀-䶿々ヶヵ]/;
  const KATA = /[ァ-ヺー]/;

  SK.isJapaneseChar = function (ch) { return JP.test(ch); };
  SK.hasKatakana = function (s) { return KATA.test(s); };

  // 片仮名 → 平仮名 (kuromoji の読みは片仮名なので辞書引きの前に変換)
  SK.kataToHira = function (s) {
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  };

  // 踊り字(繰返し記号)。すべて 1 対 1 の置き換えで、長さは変わらない(ランの配り直しを壊さない)。
  //   どこで使うかは、踊り字を使っている旧仮名の作品(1,559 点)での多い方に合わせた(docs/engine.md「踊り字」に数)。
  //     々   人人 → 人々・奇奇怪怪 → 奇々怪々。語の途中(民主主義)・語の境目(会社|社長)・数字(二〇二二)には使わない
  //     ゝゞ 語の中: いい → いゝ・ただ → たゞ・つづく → つゞく。語の境目では、次が と・の・て の時だけ(ことゝ・ものゝ・立てゝ)
  //          同じ仮名が長く続く声は、解析器の切れ目によらず、二つ目からすべて ゝ にする(ふゝゝゝゝ・あはゝゝゝ。下の voices)
  //     ヽ   アア・ハハ・アハハ のような声だけ(ママ・バナナ には使わない)
  //     〳〵 語の中、または同じ語が 2 つ続く所: なか〳〵・だん〳〵・ひよろ〳〵。後ろが濁れば 〴〵(さま〴〵・ところ〴〵)
  //   cuts(省略可): 字ごとの印。1 = 語の頭、2 = 語の頭で、前の字と同じなら踊り字にしてよい(と・の・て)、3 = 促音の後の つ(踊り字にしない)。4 を足せば、小書きだった母音。
  //   無ければ全体を 1 つの語とみる(ルビの読み)。
  const VOICE = new Map([..."かがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとどはばひびふぶへべほぼ"].reduce((a, c, i, l) => (i % 2 ? a : [...a, [c, l[i + 1]]]), []));
  const isHira = (c) => c >= "ぁ" && c <= "ゖ";
  const isKata = (c) => c >= "ァ" && c <= "ヶ";
  const isKanjiCh = (c) => /[一-鿿㐀-䶿]/.test(c);
  const NUM = /[〇一二三四五六七八九十百千万0-9０-９]/;
  // 一一 を 一々 と書くのは、いちいち と読むと分かる所だけ。今の文では、ほとんどが数の 11(九・一一の事件・一一％)か、目を閉じた顔( 一一)。ウェブの文 780MB の 81 か所に、いちいち は無かった。
  //   数へる字(人・点・校・団体・連勝…)を除いて行くと切りが無いので、後ろに来る語の方を並べる。その一一の も。旧字体にした後の字も見る。前は、文の頭・平仮名・句読点の時だけ
  const ICHI_BEFORE = /(?:^[\s　]*|[ぁ-ゖ、。！？!?「『\n])$/;
  const ICHI_AFTER = new RegExp("^(?:[こそ]れ[はをにが]|その|[言云謂説說述聞聴聽訊見観觀視読讀考思訂選拾捨騒騷怒嬉悲驚覚覺憶記尋訪探臚謙論註癪挨]|話[しすさせ]|語[らりるれろっつ]|口[出をに]|数[えへ]|數[えへ]|挙げ|擧げ|教[えへ]|敎[えへ]|答[えへ]|返[事答信し]|報告|指[摘図圖示定]|引[きっ用合]|直[しすさせ]|断[らりっ]|斷[らりっ]|細か|深く|新た|真に|眞に|気[にを]|氣[にを]|"
    + "確[認か]|調[べ査]|書[かきくけこいっ名留]|[点點][検檢呼]|校[正訂閲合]|分[類析解]|解[説說釈釋題]|注[釈釋意文]|照[合會]|[対對][応應照]|反[応應論対對省]|相手|名前|文句|字句|質問|許可|意味|理[由窟屈]|道理|面倒|心配|精密|歴史|歷史|御尤|尤も)");
  const ichi = (before, after, more) => ICHI_BEFORE.test(before) && !(more && !before.trim()) && !(before.endsWith("、") && NUM.test(before.slice(-2, -1))) && (ICHI_AFTER.test(after) || (/[そこ]の$/.test(before) && after[0] === "の"));
  // 同じ仮名の続く声。解析器は ふふふふ を ふ|ふふふ のようにでたらめに切るので、ここに並べた形だけは切れ目を見ない。
  // 古い本でも、笑い声は はゝゝゝゝ と続けて書く。ほかの形は、これまでどおり語の切れ目に従う。
  //     笑い声   句の頭から: ふゝ・はゝゝゝ・あはゝゝ・きやはゝゝ・ふゝゝと笑ふ。彼は|ははは の初めの は は助詞なので、その後から
  //     叫び     母音で終わる句: うわあゝゝつ・やめてえゝゝ。後に 1 字だけ続く、はああああい・いってきまああああす も
  //     二度言う語 母音 4 字か、ここ だけの句: あゝあゝ・おゝおゝ・こゝこゝ(古い本もそう)。後ろに ！・っ・ー があれば叫び
  //     どもり   句の頭から: まゝゝ待つて。仮名の語の前では、終わりの 1 字はその語の字(すゝゝすごい・こゝゝこれは・おゝゝお前)
  //     音       だゞゞゞつ・ぶるゝゝゝ
  //   ・い は 良い や語尾が続く所(いい|いい・広い|いい)が多いので、ひいいい のような時だけ。は は 母は・歯 と紛れるので、笑い声だけ
  //   ・も は すもももももも のように続く。つ は大書きにした っ(うわああっっ！)と見分けられない。んゝ と書いた本は見当たらない
  //   small(i): その字が小書き(あぁぁぁ)だったか。返り値: 字ごとの印(1 = 踊り字にする、2 = しない、0 = 語の切れ目に従う)
  const NOT_JP = "(?![ぁ-ゖァ-ヺー一-鿿㐀-䶿])", LAUGH_HEAD = /(?:^|[^ぁ-ゖァ-ヺー一-鿿㐀-䶿])(?:[あいうえおわがきぎぐくげでどにぬむふ]|[きぎにひう][やゃ]|うひ|ふは)$/;
  const VOICE_END = new RegExp("^[っつんー]*" + NOT_JP), LAST_ONE = new RegExp("^[ぁ-ゖ][っつんー]*" + NOT_JP), OI = new RegExp("^い[っつー]*" + NOT_JP);
  const QUOTED = /^[っつ]?と(?:(?![ぁ-ゖ])|わら|さけ|つぶ|い[うふっつ])/, CALLED = /^[っつ]て(?![ぁ-ゖ])/;   // ままま|まって があるので、って は笑い声だけ
  const VOWEL_ROW = { "あ": /[あぁかがさざただなはばぱまやゃらわ]/, "う": /[うぅくぐすずつづぬふぶぷむゆゅる]/, "え": /[えぇけげせぜてでねへべぺめれゑ]/, "お": /[おぉこごそぞとどのほぼぽもよょろを]/ };
  const VOWEL_END = new RegExp("^[ぁぅぇぉ]+[っつんー]*" + NOT_JP);      // 小さい仮名を使う時の うおおおぉぉっ。使わない時は、ここまでに大きくなっている
  //   before・after: 同じ文の、隣のノードの字(彼|ははは の は は助詞)
  function voices(s, start, small, before, after) {
    const n = s.length, mark = new Uint8Array(n);
    for (let i = 0, j; i < n; i = j) {
      const c = s[i], prev = i ? s[i - 1] : before.slice(-1);
      for (j = i + 1; j < n && s[j] === c;) j++;
      const len = j - i;
      if (len < 2 || !isHira(c) || /[もんつ]/.test(c)) continue;
      const rest = (s.slice(j, j + 8) + after).slice(0, 8), next = rest[0] || "", kanji = isKanjiCh(next), quoted = QUOTED.test(rest);
      const end = VOICE_END.test(rest) && !(c === "は" && /^[ 　]+[ぁ-ゖ]/.test(rest));                        // 分かち書きの ははは やさしい は 母は
      const word = isKanjiCh(prev) || isKata(prev) || prev === "ー", alone = !isHira(prev) && !word;
      const put = (a, b) => mark.fill(1, a, b);
      if (c === "い") { if (end && len >= 3 && /[きぎしじちぢにひびぴみり]/.test(prev)) put(i + 1, j); continue; }
      if (c === "こ") {
        if (!alone || len < 4) continue;
        if (kanji) put(i + 1, j);
        // これ・この・こんな・来ない・こわい・こいつ・子ども の こ は、その語の字。それ以外は ここ を二度言う形
        else if (/^(?:[れのんちうえ]|[っつ]ち|ない|[わは]い(?!い)|いつ|[いひ]び|ども)/.test(rest)) { put(i + 1, j - 1); mark[j - 1] = 2; }
        else { put(i + 1, j); mark[j - 2] = 2; }
        continue;
      }
      if (c === "は" && word) { if ((end && len >= 3) || (quoted && len >= 4)) { mark[i + 1] = 2; put(i + 2, j); } continue; }
      if (/[はひふへほ]/.test(c) && (end || ((quoted || CALLED.test(rest)) && len >= 3)) && (alone || LAUGH_HEAD.test((before + s.slice(Math.max(0, i - 3), i)).slice(-3)))) { put(i + 1, j); continue; }
      if (c === "は") continue;
      if (VOWEL_ROW[c]) {
        if (alone && len === 4 && (end || (kanji && c === "あ")) && !/^[っつー〜～！!]/.test(rest) && !small(i + 1)) { put(i + 1, j); mark[i + 2] = 2; }
        else if (((end || VOWEL_END.test(rest)) && len >= 3) || (quoted && len >= 4)) put(i + 1, j);
        else if (len >= 3 && VOWEL_ROW[c].test(prev) && LAST_ONE.test(rest)) put(i + 1, j);
        else if (c === "お" && alone && len >= 4 && OI.test(rest)) put(i + 1, j);
        else if (alone && kanji && len >= 3) { put(i + 1, j); if (c === "お") mark[j - 1] = 2; }
        continue;
      }
      if ((alone && kanji && len >= 3) || (end && len >= (alone ? 3 : 4)) || (alone && quoted && len >= 4)) put(i + 1, j);
      else if (alone && isHira(next) && len >= 4) {
        let e = j - 1;
        if (!start(j)) { while (e > i && !start(e)) e--; if (e === i) e = j - 1; }                             // その語が 2 字からなら(たた|たたかふ)、そこまで
        put(i + 1, e); mark[e] = 2;
      }
    }
    return mark;
  }
  //   cuts の印: 1・2 = 語の頭(2 は、同じ字の後なら使ふ)、3 = ここは書き下す、+4 = もとは小さい母音、+8 = もとは小さい仮名、+16 = もとは ょ で今は や
  //   around(省略可): [前のノードの終わり, 次のノードの頭, 前のノードの終わりが空白でも、その前に字があるか]
  //   short(省略可): くの字点を使はない(Shift-JIS に無いので、luna/ が使ふ)
  //   map(省略可): 配列を渡すと、元の字の位置 → 出力での位置 を入れる(3 字の並びは縮むので)
  // 語 1 つ(ルビなら読み 1 つ)の、語の頭のほかの印。src = もとの字、out = 出力。つっ の扱ひ(つゝ立つ)は convert.js の cutsOf
  SK.repeatMarks = function (src, out) {
    const m = new Array(out.length).fill(0);
    if (out.length === src.length) for (let i = 0; i < src.length; i++) {
      if (src[i - 1] === "っ") m[i] = 3;                                                            // くつつく・しつつい(失墜)
      if (/[ぁぃぅぇぉ]/.test(src[i])) m[i] += 4;
      if (/[っゃゅょ]/.test(src[i])) m[i] += src[i] === "ょ" && /[やゃ]/.test(out[i]) ? 24 : 8;
    }
    if (!src.includes("くわ")) for (const x of out.matchAll(/く(?=[くぐ][わゎ])/g)) m[x.index + 1] = 3;     // 合拗音の前(客観 きやくくわん): 本の読み仮名では くくわ 83・くゝわ 10
    return m;
  };
  SK.odoriji = function (s, cuts, map, around, short) {
    const n = s.length, c = s.split(""), cut = (i) => (i <= 0 || i >= n ? 1 : cuts ? cuts[i] & 3 : 0), start = (i) => cut(i) === 1 || cut(i) === 2;
    const voice = voices(s, start, (i) => !!cuts && (cuts[i] & 4) !== 0, around ? around[0] : "", around ? around[1] : "");
    const free = (a, b) => { for (let k = a; k < b; k++) if (start(k)) return false; return true; };   // a から b の手前までに語の頭が無い
    // くの字点: 3 字・2 字の並びの繰り返し
    for (let i = 0; !short && i < n - 3; i++) {
      for (const u of [3, 2]) {
        const e = i + 2 * u, x = s.substr(i, u), y = s.substr(i + u, u);
        if (e > n || y.length < u || c[i] === "〳" || c[i] === "〵") continue;
        const kata = isKata(x[0]);
        if (![...x + y].every(kata ? (q) => isKata(q) || q === "ー" : isHira) || [...x].every((q) => q === x[0])) continue;
        const same = x === y, voiced = !kata && !same && VOICE.get(x[0]) === y[0] && x.slice(1) === y.slice(1);
        if (!same && !voiced) continue;
        if (cuts) { let k = 0; while (k < u && (cuts[i + k] & 24) === (cuts[i + u + k] & 24)) k++; if (k < u) continue; }      // しよ|うよう(しょうよう)・しやしや|う(しゃしょう)は、もとの字では繰り返しではない
        const inside = free(i + 1, e), pair = same && start(i) && start(i + u) && start(e) && free(i + 1, i + u) && free(i + u + 1, e);
        if (!inside && !pair) continue;
        if (kata && (/[ァ-ヶー]/.test(s[i - 1] || "") || /[ァ-ヶー]/.test(s[e] || ""))) continue;   // 片仮名は、その並びだけの語(ワンワン)の時だけ
        if (voiced && /^(ひと|ちや)$/.test(x)) continue;                                           // ひとびと は書き下す。おもちやぢやない は ぢや が別の語
        c[i + u] = same ? "〳" : "〴"; c[i + u + 1] = "〵";
        for (let k = i + u + 2; k < e; k++) c[k] = "";                                              // 3 字の並びは 1 字縮む
        i = e - 1; break;
      }
    }
    // 1 字の繰り返し
    for (let i = 1; i < n; i++) {
      const a = s[i - 1], b = s[i], k = cut(i);
      if (c[i] !== b || c[i - 1] === "〵" || c[i - 1] === "") continue;
      if (isHira(b)) {
        if (/[ぁぃぅぇぉっゃゅょゎ]/.test(b)) continue;                                                // 小さい仮名を使ふ時の ねぇぇ・あぁぁ
        if (k === 3 || voice[i] === 2 || (k === 1 && !voice[i])) continue;
        if (a === b) c[i] = [...VOICE.values()].includes(b) ? "ゞ" : "ゝ";
        else if (k === 0 && VOICE.get(a) === b) c[i] = "ゞ";
      } else if (a !== b) continue;
      else if (isKata(b)) {
        let p = i, q = i; while (p > 0 && /[ァ-ヶー]/.test(s[p - 1])) p--; while (q < n && /[ァ-ヶー]/.test(s[q])) q++;
        if (/^(?:(?:[アワ](?=ハ)|ウ(?=フ)|イ(?=ヒ)|エ(?=ヘ)|オ(?=ホ))?([アオハヒフヘホ])\1+)[ッツー]*$/.test(s.slice(p, q)) && !(b === "ヒ" && q - p < 3)) c[i] = "ヽ";
      } else if (isKanjiCh(b)) {
        // 語の頭から始まる二つ重ね(人人・軽軽しい・奇奇怪怪)か、1 字の語が 2 つ並ぶ所(一|一)
        const e = i + 1, whole = start(i - 1) || (c[i - 2] === "々" && free(i - 2, i)), one = start(i) && start(e);
        if (!whole || (start(i) && !one) || (!start(e) && !isHira(s[e]) && s[e] !== s[e + 1])) continue;
        if (NUM.test(b) && !(b === "一" && ichi((around ? around[0] : "") + s.slice(0, i - 1), s.slice(e, e + 8) + (around ? around[1] : ""), !!around && around[2])) && !/^三三(九度|五五)/.test(s.slice(i - 1)) && !/三三五五$/.test(s.slice(0, e))) continue;
        c[i] = "々";
      }
    }
    if (map) { let o = 0; for (let i = 0; i < n; i++) { map.push(o); o += c[i].length; } map.push(o); }
    return c.join("");
  };

})(globalThis.SK);
