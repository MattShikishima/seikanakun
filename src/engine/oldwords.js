// oldwords.js — 戦後に書き換へた語を元に戻す(設定。書き方の「標準」に入っている)
//
//   1. 書きかえ: 戦後に同音の別の漢字で書くようになった語を、もとの字に戻す(区画 → 区劃、総合 → 綜合、
//      台風 → 颱風)。国語審議会「同音の漢字による書きかえ」(1956)の語のうち、旧字旧仮名の作品で
//      もとの表記の方がはっきり多いものだけ(連絡・注文 のように戦前から今の字でも書いた語は変えない)。
//   2. 交ぜ書き: 常用漢字表に無い字を仮名で書いた語を、漢字に戻す(改ざん → 改竄、破たん → 破綻)。
//   語の表は oldwords-table.js(train/oldwords.py が作る)。
//   旧字体の設定がある時は、戻した語も旧字体にする(區劃・聯盟)。字数は、交ぜ書きでは変わる。
//
//   どちらも、語がトークンの境目に合っている時だけ:
//     書きかえ = トークンの端にあるか、トークンの並びにちょうど重なる(国連|合意 の 連合 は語ではない)。
//                人名(升野|英知)は変えない
//     交ぜ書き = トークンの並びにちょうど重なる(暖かい|日 の かい日 は語ではない)。仮名で始まる形は、
//                直前が平仮名でない時か、助詞の時だけ(感染の|まん延。し尿・よう気 は助詞の後でも紛れる)。仮名で終わる形は、直後が
//                平仮名なら助詞か する の類の時だけ(大そう|じ は 大掃除)
//   3. 〜編 → 〜篇(基礎篇・京都篇・全 12 篇): 編 の一字だけの語を、前の語で決める(hen)。第 N 編・編者の 編 は変えない
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let T = null;
  const AFTER = "しすさせをがにはでともやのへだなか";
  const isName = (p) => p.t.pos_detail_1 === "固有名詞" && p.t.pos_detail_2 === "人名";
  // 名としても使う語。姓の後ろ(升野英知・山田知恵)では変えない。ほかの語は、名前の後ろでも変える(野村総合研究所)
  const GIVEN = /^(英知|知恵|知勇|才知|理知|知謀|希代|希有|弦歌|古希|順守|順奉|広範)$/;

  // 〜編 → 〜篇。本文の数で、数 + 篇 316 : 編 7、一篇 173 : 一編 8。旧仮名の作品の 篇 をみな 編 にして試すと、155 か所で働き、150 か所が元も 篇。
  // 今の文では 編 の後ろにある字と、編者(東京大学編・ＮＨＫ取材班編)・法律の部分(契約編・第三編)・編み物(メリヤス編)を避ける
  const HEN = new Set(("基礎 基本 入門 初級 中級 上級 初心者 初歩 応用 実践 実戦 実技 実習 演習 準備 導入 発展 理論 概要 概論 解説 解決 出題 解答 回答 対策 攻略 復習 予習 講義 計画 設計 購入 装着 設定 設置 運用 操作 作成 制作 撮影 比較 検証 実験 まとめ 問題 特別 個別 最終 前後 " +
    "幼少 少年 少女 青年 青春 学生 幼児 小学生 中学生 高校生 大学生 社会人 大人 子供 子ども 男性 女性 男子 女子 親子 家族 夫婦 兄弟 姉妹 友人 恋人 新郎 新婦 " +
    "過去 現在 未来 現代 古代 中世 近世 近代 戦国 幕末 明治 大正 昭和 平成 令和 春 夏 秋 冬 春夏 秋冬 前日 当日 翌日 前夜 初日 昼 夜 朝 午前 午後 朝食 昼食 夕食 旅立ち 出会い 学園 地獄 天国 天界 魔界 冥界 宇宙 地球 列車 遊郭 王国 帝国 諸島 世界 海外 全国 国内 東部 西部 北部 南部 " +
    "料理 旅 温泉 仕事 日常 暮らし 住宅 健康 美容 雑学 自転車 鉄道 野球 投手 打者 動物 植物 野鳥 風景 動画 写真 映画 音楽 単語 文法 会話 読解 舞台 戦闘 装備 家電 お金 知識 戦略 収支 要因 資料 史料 通史 歴史 地誌 人物 民俗 風俗 往路 復路 番組").split(" "));
  const HEN_BODY = /^(?:学園|鉄道|住宅|帝国|王国|美容|舞台|写真|映画|音楽)$/;                                       // 団体の名の終わりにもなる語(玉川学園編・名古屋鉄道編)
  const HEN_PLACE = new Set(("北海道 青森 岩手 宮城 秋田 山形 福島 茨城 栃木 群馬 埼玉 千葉 東京 神奈川 新潟 富山 石川 福井 山梨 長野 岐阜 静岡 愛知 三重 滋賀 京都 大阪 兵庫 奈良 和歌山 鳥取 島根 岡山 広島 山口 徳島 香川 愛媛 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄 " +
    "東北 関東 北陸 東海 関西 近畿 中国 四国 九州 札幌 仙台 横浜 名古屋 神戸 日本 韓国 台湾 香港 上海 北京 米国 英国 欧州 北欧 中米 南米 北米").split(" "));
  const HEN_KATA_NG = /(?:センター|グループ|プレス|ネットワーク|プロジェクト|チーム|クラブ|フォーラム|ラボ|スタジオ|アカデミー|メディア|カンパニー|ジャパン|パブリッシング|プロダクション|マガジン|ハウス|ブックス|アソシエーツ|オフィス|サークル|リサーチ|コレクション|ウーマン|プリ|オンライン|オフライン|ピティナ|メリヤス|ガーター|ゴム|リリアン|ケーブル|ロープ|フィッシュボーン|マクラメ|アフガン)$/;
  const HEN_KNIT = /^(?:レース|チェーン|リブ|ビーズ|モチーフ|ニット|クロッシェ|パイナップル)$/;
  const HEN_SA_NG = /^(?:契約|相続|訴訟|執行|登記|破産|担保|保険|時効|監修|編集|編纂|共同|発行|出版|印刷|製作|研究|教育)$/;
  const HEN_NEXT = /^(?:[集訳著年者成輯纂入次みむんめミムンメモし曲制物隊目さ]|もう)/, HEN_BOOK = /^(?:[^」』]?[『「]|.{0,14}?(?:訳|著|書店|書房|書院|出版|新書|文庫|新聞社|刊)|.{0,10}?(?:19|20)\d\d)/;
  function hen(text, pieces, pi, bound) {
    const p = pieces[pi], i = p.start, before = text.slice(Math.max(0, i - 40), i), after = text.slice(i + 1, i + 41), q = pieces[pi - 1], q2 = pieces[pi - 2];
    if (!q || HEN_NEXT.test(after)) return false;
    // 数: 短編 5 編・全 12 編・一編の詩・数編。第 3 編・十一編・2020 編・3-5 編 は変えない
    if (/^(?:[書読][いくかんむまっ]|[をのがはでともにかやずだ、。，）)」！?？\s]|以[上下]|余|から|まで|[一数]編|$)/.test(after) && !/第[\s\u3000]*[0-9０-９]+(?:[、,，・と][0-9０-９]+)*$/.test(before) &&
        (/全[0-9０-９〇一二三四五六七八九十百]+$/.test(before) || (/(?:^|[^第巻条章』.．・\-－–〜~0-9０-９])[0-9０-９]+$/.test(before) && !/(?:18|19|20)\d\d$/.test(before)) || (/(?:^|[^第〇一二三四五六七八九十百千数])数$|(?:^|[^一-鿿々]|(?:一編|詩|小説|短編|長編|中編|掌編|続編|前編|後編|物語|随筆|論文|作品|名作|傑作|童話|民話|実話|戯曲|散文|作文|日記|記事|映画))一$/.test(before) && bound.has(i - 1) && !(q2 && isName(q2))))) return true;
    let w = "";
    for (let n = 1; n <= 4 && n <= i; n++) { const x = text.slice(i - n, i); if (HEN.has(x) && bound.has(i - n)) w = x; }
    if (w && !(HEN_BODY.test(w) && (HEN_BOOK.test(after) || /[一-鿿ァ-ヺー]$/.test(before.slice(0, -w.length))))) return true;
    if (HEN_BOOK.test(after)) return false;
    const s = q.t.surface_form, r = pieces[pi - 2];
    if (HEN_PLACE.has(s) && !isName(q) && !(r && isName(r))) return true;
    const kata = /(?:^|[^・＝.．ァ-ヺー])([ァ-ヺー]{2,})$/.exec(before);
    if (kata) return bound.has(i - kata[1].length) && !HEN_KATA_NG.test(kata[1]) && !HEN_KNIT.test(kata[1]) && !/(?:日経ビジネス|アサヒカメラ|リクルート)$/.test(before) && !isName(q);
    if (/^[一-鿿]{2,}$/.test(s) && q.t.pos_detail_1 === "サ変接続") return !HEN_SA_NG.test(s);
    return q.t.pos_detail_1 === "接尾" && /^(?:者|人|場|物|星|戦|祭|式|風|向け)$/.test(s);
  }
  const CANAL = /^(?:沿|べり|端|縁|路|道|橋|工事|事業|公園|記念|百選|トンネル|隧道|分線|支線|幹線|組合|土地|のほとり|の(?:岸|流れ|桜|水面|水音|水路|開削|開鑿|建設|工事))/;
  function init() {
    const src = SK.OLDWORDS;
    if (!src) return null;
    T = new Map();                                      // 先頭の字 → [現代の形, 戦前の形, 交ぜ書きか](長い語が先)
    const add = (s, maze) => {
      for (const l of (s || "").split("\n")) {
        const k = l.indexOf("\t");
        if (k <= 0) continue;
        const from = l.slice(0, k);
        if (!T.has(from[0])) T.set(from[0], []);
        T.get(from[0]).push([from, l.slice(k + 1), maze]);
      }
    };
    add(src.kaki, false); add(src.maze, true);
    for (const l of T.values()) l.sort((a, b) => b[0].length - a[0].length);
    return T;
  }

  // text を解析した pieces の語を戦前の表記にする。kyuji: 戻した語を旧字体にするか。skip: 変えない所(SK.chineseSpans)。返り値: 変えた語の数。
  // SK.kyujiApply の後に呼ぶ(語の全体を書き直すので、旧字体にした字も上書きする)。
  SK.oldwordsApply = function (text, pieces, kyuji, era, skip) {
    if (!T && !init()) return 0;
    const bound = new Set([text.length]);
    for (const p of pieces) bound.add(p.start);
    let changed = 0;
    // 動詞 座る は 坐る(旧字旧仮名の作品で 坐つ 1,049 : 座つ 35)。御座る(御座ります は 御|座り と読まれる)・名詞の 座 は変えない
    for (const p of pieces) if (!(skip && skip[p.start]) && !/[御ご]/.test(text[p.start - 1] || "") && p.t.pos === "動詞" && /^(座る|座り込む|座り直す|居座る|座れる)$/.test(p.t.basic_form) && !p.span && p.conv.includes("座")) { p.conv = p.conv.replace("座", "坐"); p.rule = "oldword"; changed++; }
    // 一線を画す・時代を画する は 劃(線を画く は別の語)
    for (const p of pieces) if (!(skip && skip[p.start]) && p.t.pos === "動詞" && /^(画す|画する)$/.test(p.t.basic_form) && !p.span && /(?:線|時代|時期|期|紀元|境|境界|溝|段落|世紀)を$/.test(text.slice(Math.max(0, p.start - 6), p.start)) && /^[画畫]/.test(p.conv)) { p.conv = "劃" + p.conv.slice(1); p.rule = "oldword"; changed++; }
    // まわる・まわす の 回 は 廻(同じ作品で 廻る 313 : 回る 5、見廻す 36 : 1、身の廻り の 廻り 754 : 18)。数へる 回・回転 は変へない
    for (const p of pieces) {
      const s = p.t.surface_form;
      if (p.span || (skip && skip[p.start]) || !/回[らりるれろっつさしすせそわは]/.test(s) || !/マ[ワハ]/.test(p.t.reading || "") || isName(p) || !p.conv.includes("回")) continue;
      if (/^回[しせさ]/.test(s) && p.start > 0 && /[何数幾0-9０-９一二三四五六七八九十百千]/.test(text[p.start - 1])) continue;
      p.conv = p.conv.replace(/回(?=[らりるれろつっさしすせそはわゝゞ])/g, "廻"); p.rule = "oldword"; changed++;
    }
    for (let pi = 1; pi < pieces.length; pi++) {
      const p = pieces[pi];
      if (p.t.surface_form === "編" && p.conv === "編" && !p.span && !(skip && skip[p.start]) && hen(text, pieces, pi, bound)) { p.conv = "篇"; p.rule = "oldword"; changed++; }
    }
    let done = 0;                                        // ここまでは置き換へ済み(短|編集 を 短篇集 にした後で、編集 を 編輯 にしない)
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      for (let i = Math.max(p.start, done); i < p.start + p.L; i++) {
        const ws = T.get(text[i]);
        if (!ws || (skip && skip[i])) continue;
        for (const [from, to, maze] of ws) {
          if (!text.startsWith(from, i)) continue;
          if (/^回[船覧]$/.test(from) && i > 0 && /[何毎今前次数幾0-9０-９一二三四五六七八九十百千]/.test(text[i - 1])) continue;
          if (from === "中編集" && i === p.start && p.t.pos_detail_1 === "接尾") continue;
          if (from === "頭がい" && (/^な[いくかけ]/.test(text.slice(i + 3)) || (i > 0 && /[0-9０-９一二三四五六七八九十百千何数]/.test(text[i - 1])))) continue;
          if (from === "字はい" && /^な[いくかけ]/.test(text.slice(i + 3))) continue;
          if (from === "よう気" && /^(?:[がをに]?(?:つ|付|利|き)|[がをに](?:な|し))/.test(text.slice(i + 3))) continue;
          // 圧迫し尿 は 圧迫し|尿(乾燥し尿・通常し尿 は 屎尿)。混交つた は まじはる の書き違ひか当て字
          if (from === "し尿" && i === p.start && pi > 0 && pieces[pi - 1].t.pos_detail_1 === "サ変接続" && pieces[pi - 1].t.surface_form !== "乾燥") continue;
          // 高畑充希に・沙希に は人名。極希に・近年希に・昨今希に は 稀に
          if (from === "希に" && i > 0 && /[一-鿿々]/.test(text[i - 1]) && !/[極今尚猶又年]/.test(text[i - 1])) continue;
          // 疎水(疏水)は水路の時だけ。水になじまない意の 疎水(疎水型・疎水性)は別の語
          if (from === "疎水" && !(CANAL.test(text.slice(i + 2)) || /(?:湖|川|用水|安積|那須|淡河|明治|[一二三四五六七八九十0-9]号?|[都市町村郡山野田原])$/.test(text.slice(Math.max(0, i - 6), i)))) continue;
          if (from === "混交" && /^[っつじ]/.test(text.slice(i + 2))) continue;
          // 虫を寄付けない・株の寄付き は 寄せ付ける・寄り付き で、寄附 とは別の語
          if (from === "寄付" && i === p.start && /^寄付[かきくけこいっつ]/.test(p.t.surface_form)) continue;
          const end = i + from.length, inside = end <= p.start + p.L;
          if (maze) {
            if (!bound.has(i) || !bound.has(end)) continue;
            if (/[ぁ-ゖ]/.test(from[0]) && i > 0 && /[ぁ-ゖ]/.test(text[i - 1]) && !(i === p.start && pi > 0 && pieces[pi - 1].t.pos === "助詞" && !/^(し尿|よう気)$/.test(from)) && from !== "たんぱく質") continue;
            if (/[ぁ-ゖ]/.test(from[from.length - 1]) && end < text.length && /[ぁ-ゖ]/.test(text[end]) && !AFTER.includes(text[end])) continue;
          } else {
            if (!(inside ? (i === p.start || end === p.start + p.L || from === "総合") : (bound.has(i) && bound.has(end)))) continue;      // 新潟総合テレビ は一つの語
            // 人名(英知さん・升野|英知)は変えない。白亜紀 は、IPADIC が 白|亜紀 と、名前に割る
            if (from !== "白亜紀" && (isName(p) || (i === p.start && pi > 0 && GIVEN.test(from) && isName(pieces[pi - 1])))) continue;
          }
          if (from === to) { done = end; i = end - 1; break; }                                             // 変えない語(広範囲 の 広範)
          const out = kyuji && SK.kyujiOne ? SK.kyujiOne(to, era) : to;
          // 漢字だけの語は、既に歴史的仮名遣いの文でも戻す(旧字体と同じ)
          if (SK.spanReplace(pieces, i, from.length, out, "oldword", !maze)) { changed++; done = end; i = end - 1; }
          break;
        }
      }
    }
    return changed;
  };
})();
