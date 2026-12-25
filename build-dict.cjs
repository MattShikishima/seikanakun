#!/usr/bin/env node
// build-dict.cjs — data/wikt.json(tools_extract2.py の出力)＋ IPADIC → src/engine/dict.js
//
//   node build-dict.cjs [--audit FILE] [--out FILE]
//
// 方針: kuromoji が出し得るトークン(= IPADIC の全見出し)を総なめにして、語ごとに
// 「歴史的仮名遣いでの表記」を前もって決めておく。実行時は表を引くだけ。
//   VSTEM … 漢字書きの動詞・形容詞  基本形 → 歴史的な語幹表記   変わる→変は / 考える→考へ / 思い出す→思ひ出
//   STEM  … 仮名書きの動詞・形容詞  基本形|活用 → 歴史的語幹     かえる|1→かへ / めずらしい|a→めづらし
//   WORD  … 漢字まじりの名詞・副詞等 表記 → 歴史的表記           匂い→匂ひ / 買い物→買ひ物 / 思わず→思はず
//   KANA  … 仮名書きの名詞・副詞等  表記|品詞 → 歴史的表記       かわ|n→かは / ようやく|a→やうやく
//
// 「迷ったら変えない」: 根拠が割れる語・同音語がある仮名書きの語は表に入れない(=変換しない)。
//   ・Wiktionary に歴史的仮名が明記された語 … そのまま採用(読みが IPADIC と一致するもののみ)
//   ・複合語 … 構成要素(動詞連用形など)に分解でき、読みも一致するとき規則で導く
//   ・仮名書きの語 … 同じ読み・同じ品詞の語がすべて同じ歴史的仮名になるときだけ採用
"use strict";
const fs = require("fs");
const path = require("path");
const loadTokenizer = require("./tokenizer.cjs");

const argOf = (name) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null;
const auditPath = argOf("--audit");                                             // 採否の理由を TSV で書き出す(棚卸し用)
const outPath = argOf("--out") || path.join(__dirname, "src/engine/dict.js");
const audit = [];
const note = (table, key, val, why) => { if (auditPath) audit.push([table, key, val, why].join("\t")); };

// ======================================================================================
// 手動の表(Wiktionary に無い・割れる語のうち、語源が明確で頻度の高いもの)
// ======================================================================================

// 漢字書きの動詞・形容詞: 基本形 → 歴史的な語幹(基本形から末尾1字を除いた部分)。null = 変えない。
const MANUAL_VSTEM = {
  // --- ハ行下二段 → 下一段(〜える = 〜へる) ---
  "抱える": "抱へ", "拵える": "拵へ", "捕まえる": "捕まへ", "掴まえる": "掴まへ", "摑まえる": "摑まへ",
  "捕える": "捕へ", "捕らえる": "捕らへ", "捉える": "捉へ", "囚える": "囚へ", "押える": "押へ", "押さえる": "押さへ",
  "抑える": "抑へ", "堪える": "堪へ", "耐える": "耐へ", "怺える": "怺へ", "支える": "支へ", "閊える": "閊へ",
  "痞える": "痞へ", "仕える": "仕へ", "事える": "事へ", "控える": "控へ", "蓄える": "蓄へ", "貯える": "貯へ",
  "携える": "携へ", "整える": "整へ", "調える": "調へ", "斉える": "斉へ", "唱える": "唱へ", "称える": "称へ",
  "讃える": "讃へ", "湛える": "湛へ", "訴える": "訴へ", "衰える": "衰へ", "誂える": "誂へ", "設える": "設へ",
  "弁える": "弁へ", "踏まえる": "踏まへ", "構える": "構へ", "備える": "備へ", "供える": "供へ", "具える": "具へ",
  "添える": "添へ", "副える": "副へ", "揃える": "揃へ", "従える": "従へ", "違える": "違へ", "交える": "交へ",
  "迎える": "迎へ", "邀える": "邀へ", "変える": "変へ", "替える": "替へ", "換える": "換へ", "代える": "代へ",
  "更える": "更へ", "易える": "易へ", "反える": "反へ", "考える": "考へ", "答える": "答へ", "応える": "応へ",
  "教える": "教へ", "数える": "数へ", "算える": "算へ", "与える": "与へ", "加える": "加へ", "咥える": "咥へ",
  "銜える": "銜へ", "伝える": "伝へ", "譬える": "譬へ", "例える": "例へ", "喩える": "喩へ", "准える": "准へ",
  "準える": "準へ", "擬える": "擬へ", "鍛える": "鍛へ", "終える": "終へ", "了える": "了へ", "卒える": "卒へ",
  "叶える": "叶へ", "適える": "適へ", "敢える": "敢へ", "和える": "和へ", "憂える": "憂へ", "愁える": "愁へ",
  "震える": "震へ", "顫える": "顫へ", "慄える": "慄へ", "狼狽える": "狼狽へ", "永らえる": "永らへ", "長らえる": "長らへ",
  "存える": "存へ", "聞える": null, "見える": null,
  "携わる": null, // たづさはる。づ は漢字の内側なので送り仮名 わ だけ変わる(下で規則化)
  // --- ワ行下二段(〜える = 〜ゑる) ---
  "植える": "植ゑ", "飢える": "飢ゑ", "餓える": "餓ゑ", "饑える": "饑ゑ", "据える": "据ゑ",
  // --- ヤ行(〜える のまま)。可能動詞規則や別語との混同を防ぐため明示的に不変 ---
  "生える": null, "映える": null, "栄える": null, "肥える": null, "越える": null, "超える": null, "消える": null,
  "冷える": null, "燃える": null, "萌える": null, "煮える": null, "癒える": null, "絶える": null, "増える": null,
  "殖える": null, "吠える": null, "吼える": null, "凍える": null, "甘える": null, "覚える": null, "怯える": null,
  "脅える": null, "聳える": null, "冴える": null, "悶える": null, "潰える": null, "萎える": null, "饐える": null,
  "聞こえる": null, "思える": "思へ",
  // --- 上一段 ---
  "用いる": "用ゐ", "率いる": "率ゐ", "居る": null, "強いる": "強ひ", "誣いる": "誣ひ",
  "報いる": null, "酬いる": null, "老いる": null, "悔いる": null, "射る": null, "鋳る": null,
  "閉じる": "閉ぢ", "綴じる": "綴ぢ", "恥じる": "恥ぢ", "羞じる": "羞ぢ", "怖じる": "怖ぢ", "捩じる": "捩ぢ",
  "捻じる": "捻ぢ", "攀じる": "攀ぢ",
  // --- 五段ラ行ほかで送り仮名に わ(=は)を含む語 ---
  "変わる": "変は", "代わる": "代は", "替わる": "替は", "換わる": "換は", "終わる": "終は", "加わる": "加は",
  "伝わる": "伝は", "備わる": "備は", "具わる": "具は", "交わる": "交は", "関わる": "関は", "係わる": "係は",
  "拘わる": "拘は", "携わる ": null, "横たわる": "横たは", "教わる": "教は", "纏わる": "纏は", "廻わる": "廻は",
  "回わる": "回は", "呼ばわる": "呼ばは", "生まれ変わる": "生まれ変は", "賜わる": "賜は", "承わる": "承は",
  "労わる": "労は", "偽わる": "偽は", "障わる": "障は", "触わる": "触は",
  "植わる": null, "据わる": null, "座わる": null, "坐わる": null, "断わる": null, "弱わる": null,
  // --- 五段サ行(他動詞形)。〜わす = 〜はす ---
  "現わす": "現は", "表わす": "表は", "顕わす": "顕は", "著わす": "著は", "紛らわす": "紛らは", "煩わす": "煩は",
  "交わす": "交は", "遣わす": "遣は", "震わす": "震は", "惑わす": "惑は", "廻わす": "廻は", "回わす": "回は",
  "壊わす": "壊は", "毀わす": "毀は",
  // --- 一段(自発・受身形が語彙化したもの) ---
  "現われる": "現はれ", "表われる": "表はれ", "顕われる": "顕はれ", "囚われる": "囚はれ", "捕らわれる": "捕らはれ",
  "捉われる": "捉はれ", "壊われる": "壊はれ", "毀われる": "毀はれ", "損なわれる": "損なはれ",
  // --- 形容詞 ---
  "恥ずかしい": "恥づかし", "気恥ずかしい": "気恥づかし", "小恥ずかしい": "小恥づかし",
  "紛らわしい": "紛らはし", "忌まわしい": "忌まはし", "忌わしい": "忌はし", "嘆かわしい": "嘆かはし",
  "汚らわしい": "汚らはし", "穢らわしい": "穢らはし", "似つかわしい": "似つかはし", "労わしい": "労はし",
  "痛わしい": "痛はし", "狂おしい": "狂ほし", "愛おしい": "愛ほし", "物狂おしい": "物狂ほし",
  "可愛い": null, "可笑しい": null, "弱よわしい": null, "思いがける": "思ひがけ",
  // --- 誤って ワ行五段の連用形+…と分解されやすい語(不変) ---
  "報う": null,
  // --- 0.11.0: 手元の辞書と突き合わせて直した語 ---
  "費える": null, "冱える": null, "搔い潜る": null, "掻い潜る": null, "愛おしむ": "愛ほし", "手ごわい": "手ごは", "よじ登る": "よぢ登", "よじ曲げる": "よぢ曲げ",
  "結わく": "結は", "結わえる": "結はへ", "濫りがわしい": "濫りがはし", "痩せさらばえる": "痩せさらばへ", "瘦せさらばえる": "瘦せさらばへ", "若がえる": "若がへ",
  "駆けずり回る": "駆けづり回", "駈けずり回る": "駈けづり回", "舌舐めずる": "舌舐めづ", "強い付ける": "強ひ付け"
};
delete MANUAL_VSTEM["携わる "];
MANUAL_VSTEM["携わる"] = "携は";

// 仮名書きの動詞・形容詞: 基本形|活用(5=五段 1=一段 a=形容詞) → 歴史的語幹。null = 変えない。
const MANUAL_STEM = {
  "はいる|5": "はひ",     // 入る=這ひ入る。Wiktionary は はいる(不変)だが語源どおり厳格形を採る(従来どおり)
  "いる|1": null,         // 居る=ゐる。要る/入る/射る と同綴なので convert.js が文脈を見て個別に処理
  "しいる|1": null,       // 強ひる。形容詞語尾「〜しい」の誤分割先になるので扱わない(従来どおり)
  "もちいる|1": "もちゐ", "ひきいる|1": "ひきゐ", "とおす|5": "とほ", "おどる|5": "をど", "ふるえる|1": "ふるへ",
  "おれる|1": "をれ", "きわめる|1": "きはめ", "おかす|5": "をか", "もうける|1": "まうけ", "ついえる|1": "つひえ",
  "たたえる|1": "たたへ", "とじこめる|1": "とぢこめ", "みまわす|5": "みまは", "みかえす|5": "みかへ",
  "あいつぐ|5": "あひつ", "もちなおす|5": "もちなほ", "うなずく|5": "うなづ", "うなずける|1": "うなづけ",
  "つまずく|5": "つまづ", "ひざまずく|5": "ひざまづ", "あずける|1": "あづけ", "あずかる|5": "あづか", "たずねる|1": "たづね",
  "しずまる|5": "しづま", "きずく|5": "きづ", "さずける|1": "さづけ", "おとずれる|1": "おとづれ", "いじめる|1": "いぢめ",
  "ねじる|5": "ねぢ", "ねじれる|1": "ねぢれ", "とじる|1": "とぢ", "はじる|1": "はぢ",
  "わずらわせる|1": "わづらはせ", "いあわせる|1": "ゐあはせ", "つかいわける|1": "つかひわけ", "おいこす|5": "おひこ",
  "こしらえる|1": "こしらへ", "こさえる|1": "こさへ", "あつらえる|1": "あつらへ", "おもえる|1": "おもへ",
  "おる|5": null,         // 居る=をる / 折る=をる / 織る=おる
  "いえる|1": null,       // 言へる(可能) / 癒える
  "さえる|1": null,       // 冴える(不変) / 障へる
  "たえる|1": null,       // 耐へる・堪へる / 絶える
  "はえる|1": null,       // 生える・映える(不変) / 這へる
  "こえる|1": null,       // 越える・肥える(不変)
  "すえる|1": null,       // 据ゑる / 饐える
  "うえる|1": null,       // 植ゑる・飢ゑる。仮名の「うえ」は 上(うへ)の誤解析が多い
  "かえる|1": "かへ", "かえる|5": "かへ", // 変へる・替へる / 帰る・返る
  "かわる|5": "かは", "おわる|5": "をは", "おえる|1": null, // おえる: 終へる(をへる)/負へる(おへる: 手におえない)
  "じゃう|5": "ぢや",     // 〜でしまふ → ぢやふ(読んぢやつた)
  "ちがう|5": null, "いう|5": null, // 語幹は不変(語尾は活用規則で う→ふ)
  "おかしい|a": "をかし", "おおきい|a": "おほき", "ちいさい|a": "ちひさ", "とおい|a": "とほ", "おおい|a": "おほ",
  "かわいい|a": "かはい", "こわい|a": "こは", "あおい|a": "あを", "おしい|a": "をし", "おさない|a": "をさな",
  "まずい|a": "まづ", "まずしい|a": "まづし", "むずかしい|a": "むづかし", "めずらしい|a": "めづらし",
  "はずかしい|a": "はづかし", "うずたかい|a": "うづたか", "みずみずしい|a": "みづみづし", "いじらしい|a": "いぢらし",
  // --- 0.11.0 ---
  "あえない|a": "あへな", "そぐわない|a": "そぐはな", "しょうもない|a": "しやうもな", "てごわい|a": "てごは", "いじれる|1": "いぢれ", "おいかける|1": "おひかけ", "おもいつく|5": "おもひつ",
  "くらわせる|1": "くらはせ", "くらわす|5": "くらは", "つっかえる|1": "つつかへ", "きがえる|1": "きがへ", "さしかえる|1": "さしかへ", "きせかえる|1": "きせかへ", "うえつける|1": "うゑつけ",
  "むかえうつ|5": "むかへう", "おさえこむ|5": "おさへこ", "おどりでる|1": "をどりで", "さしさわる|5": "さしさは", "なおせる|1": "なほせ", "におわせる|1": "にほはせ", "におわす|5": "にほは",
  "ひきとおす|5": "ひきとほ", "つきとおす|5": "つきとほ", "よじのぼる|5": "よぢのぼ", "ゆわく|5": "ゆは", "ゆわえる|1": "ゆはへ", "ほうる|5": "はふ", "まわりくどい|a": "まはりくど", "へつらう|5": "へつら",
  "よわい|a": null, "しわい|a": null, "あわただしい|a": null, "さわがしい|a": null
};

// 漢字まじりの名詞・副詞・接続詞など: 表記 → 歴史的表記。null = 変えない。
const MANUAL_WORD = {
  "入ろう": "入らう",   // IPADIC に名詞 入ろう がある(はいらう の誤解析先)
  // 名詞の 向う(むこう)は 向かふ。国語辞典は「むかひ」の音便とも、動詞 向かふ の連体形からとも説くが、見出しの歴史的仮名は
  // どれも むかふ(0.10.0 までは むかう とし、注釈でも辞書の綴りを取り違えていた)。文脈モデルにも変えさせない。
  "向う": "向ふ", "向う側": "向ふ側", "向こう": "向かふ", "或いは": null, "或は": null, "例えば": "例へば", "譬えば": "譬へば",
  "先ず": "先づ", "自ずから": "自づから", "自ずと": "自づと", "手ずから": "手づから", "取り敢えず": "取り敢へず",
  "取敢えず": "取敢へず", "言わば": "言はば", "謂わば": "謂はば", "所謂": null, "言わずもがな": "言はずもがな",
  "幸い": "幸ひ", "災い": "災ひ", "禍い": "禍ひ", "互い": "互ひ", "お互い": "お互ひ", "類い": "類ひ", "比い": "比ひ",
  "報い": null, "悔い": null, "老い": null, "老いらく": null, "甥": null, "お山": null, "可哀そう": "可哀さう",
  // --- 0.11.0 ---
  "応え": "応へ", "手応え": "手応へ", "見応え": "見応へ", "歯応え": "歯応へ", "口応え": "口応へ", "歯ごたえ": "歯ごたへ", "手ごたえ": "手ごたへ", "見ごたえ": "見ごたへ", "口ごたえ": "口ごたへ",
  "軽はずみ": "軽はづみ", "袋綴じ": "袋綴ぢ",
  // --- 0.13.0: IPADIC が 1 語として持つ言い方 ---
  "あっという間": "あっといふ間", "あっという間に": "あっといふ間に", "あっと言う間に": "あっと言ふ間に", "急ごしらえ": "急ごしらへ", "いわく付き": "いはく付き",
  "手ざわり": "手ざはり", "肌ざわり": "肌ざはり", "舌ざわり": "舌ざはり", "目ざわり": "目ざはり", "耳ざわり": "耳ざはり", "口ざわり": "口ざはり", "出来あい": "出来あひ",
  "故に": null, "何故": null, "大いに": null, "即ち": null, "乃ち": null
};

// 仮名書きの名詞(N; 細かくは n=一般 s=接尾・非自立 p=代名詞)・副詞(a)・連体詞(r)・接続詞(c)・感動詞(i)、
// 全品詞(*): 表記|品詞 → 歴史的表記。null = 変えない。
//   自動判定(同音語がすべて一致する時だけ採用)では落ちるが仮名書きではほぼその語に決まる高頻度語と、
//   Wiktionary に無い機能語。採否は青空文庫の並行版(eval-aozora.cjs)で確かめたもの。
const MANUAL_KANA = {
  // --- 指示・接続の「さう/かう」系(IPADIC が1語として持つ連語) ---
  "そう|a": "さう", "そう|i": "さう", "そう|N": "さう", "こう|a": "かう", "そうして|c": "さうして", "こうして|c": "かうして",
  "そうすると|c": "さうすると", "そうしたら|c": "さうしたら", "そうなると|c": "さうなると", "そうですが|c": "さうですが",
  "そういえば|c": "さういへば", "そういや|c": "さういや", "そういう|r": "さういふ", "こういう|r": "かういふ",
  "どういう|r": "どういふ", "そういった|r": "さういつた", "そうした|r": "さうした", "こうした|r": "かうした",
  "いっぽう|c": "いつぱう", "いわれ|n": "いはれ", "たわし|n": "たはし",   // 一方・謂れ・束子
  "そうですね|i": "さうですね", "そうね|i": "さうね", "というのも|c": "といふのも",
  // --- 接続詞・連体詞・副詞 ---
  //   あるいは(或いは)は 或る+い(助詞)+は なので歴史的仮名遣いでも「あるいは」。「あるひは」とはしない。
  "あるいは|*": null, "あわせて|c": "あはせて", "すなわち|c": "すなはち", "たとえば|c": "たとへば",
  "たとえば|a": "たとへば", "なお|c": "なほ", "なお|a": "なほ", "なかんずく|c": "なかんづく", "なかんずく|a": "なかんづく",
  "にもかかわらず|c": "にもかかはらず", "まずは|c": "まづは", "ゆえに|c": "ゆゑに", "それでいて|c": "それでゐて",
  "そのうえ|c": "そのうへ", "そのうえで|c": "そのうへで", "そのうえに|c": "そのうへに", "おしむらくは|c": "をしむらくは",
  "じゃ|c": "ぢや", "じゃあ|c": "ぢやあ", "じゃが|c": "ぢやが", "んじゃ|c": "んぢや", "ほんじゃ|c": "ほんぢや",
  "ふんじゃ|c": "ふんぢや", "じゃ|i": "ぢや", "じゃあ|i": "ぢやあ", "じゃぁ|i": "ぢやあ", "じゃー|i": "ぢやー",
  "いわゆる|r": "いはゆる", "おおきな|r": "おほきな", "ちいさな|r": "ちひさな", "おかしな|r": "をかしな",
  "おおいなる|r": "おほいなる",
  "かえって|a": "かへつて", "まず|a": "まづ", "いずれ|a": "いづれ", "いずれ|N": "いづれ", "おのずから|a": "おのづから",
  "おのずと|a": "おのづと", "わずか|a": "わづか", "わずか|N": "わづか", "おおよそ|a": "おほよそ", "おおよそ|N": "おほよそ",
  "おおいに|a": "おほいに", "おそらく|a": null, "いわば|a": "いはば", "ようやく|a": "やうやく", "ちょうど|a": "ちやうど",
  "とうとう|a": "たうとう", "ほんとう|N": "ほんたう", "ほんとうに|a": "ほんたうに", 
  "しじゅう|a": "しじゆう", "いちおう|a": "いちわう", "どう|a": null, "もう|a": null,
  "きょう|N": null, "きのう|N": "きのふ", "ゆうべ|N": "ゆふべ", "ゆうがた|N": "ゆふがた", "おととい|N": "をととひ",
  // --- 名詞(仮名書きが普通の和語) ---
  "とおり|N": "とほり", "がわり|N": "がはり", "かわり|N": "かはり", "はずれ|N": "はづれ", "はずみ|N": "はづみ",
  "ずくめ|N": "づくめ", "もうこ|N": null, "じまい|N": null, "ずく|N": null, "おいおい|a": null, "ぼうぼう|a": null,
  // 底本で表記が割れる語・擬態語・別語の断片に当たりやすい語(迷ったら変えない)
  "ついぞ|*": null, "ふわり|*": null, "ふわっと|*": null, "ふわふわ|*": null, "そわそわ|*": null, "どうどう|*": null,
  "やんわり|*": null, "かお|N": null, "うず|N": null, "ほお|N": null, "べらぼう|N": null,
  // じっと(凝と): 広辞苑は ぢつと・じつと の両方を挙げる。調整用の底本は ぢつと 57 : じつと 43 なので ぢ を採る。
  "じっと|a": "ぢつと", "じいっと|a": "ぢいつと",
  "まわり|N": "まはり", "おしまい|N": "おしまひ", "きらい|N": "きらひ", "じき|N": "ぢき", "せい|s": "せゐ",
  "たとい|*": "たとひ", "にわかに|*": "にはかに", "しまいに|*": "しまひに",
  "なおも|*": "なほも", "かわるがわる|*": "かはるがはる", "さよう|*": "さやう", "ぐずぐず|*": "ぐづぐづ", "なまじい|*": "なまじひ",
  "うえ|N": "うへ", "まえ|N": "まへ", "ゆえ|N": "ゆゑ", "こえ|N": "こゑ", "におい|N": "にほひ",
  "おかげ|N": null, "おとこ|N": "をとこ", "おんな|N": "をんな", "おとな|N": null, "おじさん|N": "をぢさん",
  "おばさん|N": "をばさん", "おじいさん|N": "おぢいさん", "みず|N": "みづ", "しずか|N": "しづか", "はず|N": null,
  "よう|N": null, "ほう|N": "はう", "いなか|N": "ゐなか", "あわれ|N": "あはれ", "しあわせ|N": "しあはせ",
  "おまえ|N": "おまへ", "てまえ|N": "てまへ", "あたりまえ|N": "あたりまへ", "ついで|N": null, "ついで|c": null,
  "くらい|N": null, "かい|N": null, "うそ|N": null, "はじ|N": null, "いち|N": null, "おん|N": null, "あい|N": null,
  "おし|N": null, "えり|N": null, "めい|N": null, "いき|N": null, "おの|N": null, "ぼう|N": null,
  // --- 挨拶(感動詞) ---
  "ありがとう|i": "ありがたう", "おはよう|i": "おはやう", "おめでとう|i": "おめでたう", "さようなら|i": "さやうなら",
  "おかえり|i": "おかへり", "おかえりなさい|i": "おかへりなさい",
  "ごくろうさん|i": "ごくらうさん", "いいえ|i": null, "いえ|i": null, "いえ|c": null, "いや|i": null, "いや|c": null,
  // --- 0.11.0: 字音の -うい は -うい のまま(随 ずい)。一層 いつそう・大層 たいそう・馳走 ちそう・一熟 いちじく も今と同じ ---
  "ずいぶん|*": null, "いっそう|*": null, "たいそう|*": null, "ごちそうさま|*": null, "ごちそう|*": null, "いちじく|*": null, "ぼうふら|*": null, "あほうどり|*": null, "こんぼう|*": null,
  // 同音の語・人名・擬態語に当たりやすく、仮名書きでは決められない
  "ぜんどう|*": null, "めんよう|*": null, "おうおう|*": null, "いぶ|*": null, "とうた|*": null, "かずき|*": null, "おやま|*": null, "いぐち|*": null, "とうさん|*": null, "あきず|*": null,
  "きっきょう|*": null, "さいゆう|*": null, "じょうよう|*": null, "じゅうじゅう|*": null,
  "むこう|N": "むかふ", "いうなれば|a": "いふなれば", "いかんなく|a": "ゐかんなく", "いじり|n": "いぢり", "おりしも|a": "をりしも", "こだわり|n": "こだはり", "こわごわ|a": "こはごは",
  "きせかえ|n": "きせかへ", "さしさわり|n": "さしさはり", "じいちゃん|n": "ぢいちやん", "おじいちゃん|n": "おぢいちやん", "どうのこうの|a": "どうのかうの", "ちょうだい|*": "ちやうだい", "つわり|n": "つはり",
  "にぎわい|n": "にぎはひ", "ねじれ|n": "ねぢれ", "ねじ|n": "ねぢ", "ひずみ|n": "ひづみ", "めっぽう|a": "めつぽふ", "もずく|n": "もづく", "ようは|a": "えうは", "ようは|c": "えうは", "ようやっと|a": "やうやつと",
  "とおりすがり|n": "とほりすがり", "こじんまり|a": "こぢんまり", "おあいこ|n": "おあひこ",
  "さわやかさ|n": "さはやかさ", "できあい|n": "できあひ", "なれあい|n": "なれあひ", "つぶしあい|n": "つぶしあひ", "いいつたえ|n": "いひつたへ", "よいどれ|n": "ゑひどれ",
  "おい|i": null, "よう|i": null, "ほう|i": null, "そうだ|i": null
};

// IPADIC にも Wiktionary にも無い、漢字書きの語の送り仮名: [漢字列, 送り仮名の語幹, 歴史的な語幹, 活用](活用は下の OKURI と同じ)
const MANUAL_OKURI = [
  ["掠", "", "", "う"], ["蹌踉", "", "", "う"], ["蹣跚", "", "", "う"], ["咲", "", "", "う"], ["眩", "", "", "う"], ["慣", "ら", "ら", "う"], ["負", "ぶ", "ぶ", "う"], ["宛", "が", "が", "う"],
  ["結", "わ", "は", "く"], ["寄", "え", "へ", "1"], ["盲", "い", "ひ", "1"], ["癈", "い", "ひ", "1"], ["辨", "え", "へ", "1"], ["長", "しなえ", "しなへ", "n"],
  ["舫", "い", "ひ", "n"], ["遣", "らい", "らひ", "n"], ["仲", "らい", "らひ", "n"], ["交", "らい", "らひ", "n"], ["川向", "かい", "かひ", "n"], ["気煩", "い", "ひ", "n"]
];

// ======================================================================================
const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "data/wikt.json"), "utf8"));

const HIRA_ALL = /^[ぁ-ゖ]+$/;
const isHira = (c) => c >= "ぁ" && c <= "ゖ";
const isKata = (c) => c >= "ァ" && c <= "ヶ";
const isKanji = (c) => /[一-鿿㐀-䶿々〆]/.test(c);
const k2h = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const SMALL = { "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ", "っ": "つ" };
const big = (s) => s.replace(/[ぁぃぅぇぉゃゅょゎっ]/g, (c) => SMALL[c]);
const AMBIG = /[いえおうわじず]/; // 表記上、歴史的仮名と食い違い得る仮名(合拗音は扱わない)

// 仮名1字ごとに許される歴史的仮名(位置対応の健全性チェック用)
const VAR = { "い": "いひゐ", "え": "えへゑ", "お": "おほをふ", "う": "うふ", "わ": "わは", "じ": "じぢ", "ず": "ずづ" };
const A_OF_O = { "お": "あ", "こ": "か", "そ": "さ", "と": "た", "の": "な", "ほ": "は", "も": "ま", "よ": "や", "ろ": "ら", "ご": "が", "ぞ": "ざ", "ど": "だ", "ぼ": "ば", "ぽ": "ぱ" };
const UNVOICE = { "が": "か", "ぎ": "き", "ぐ": "く", "げ": "け", "ご": "こ", "ざ": "さ", "じ": "し", "ず": "す", "ぜ": "せ", "ぞ": "そ",
  "だ": "た", "ぢ": "ち", "づ": "つ", "で": "て", "ど": "と", "ば": "は", "び": "ひ", "ぶ": "ふ", "べ": "へ", "ぼ": "ほ",
  "ぱ": "は", "ぴ": "ひ", "ぷ": "ふ", "ぺ": "へ", "ぽ": "ほ" };
const I_DAN = { "う": "い", "く": "き", "ぐ": "ぎ", "す": "し", "つ": "ち", "ぬ": "に", "ぶ": "び", "む": "み", "る": "り" };
const A_DAN = { "う": "わ", "く": "か", "ぐ": "が", "す": "さ", "つ": "た", "ぬ": "な", "ぶ": "ば", "む": "ま", "る": "ら" };

// 表記 S(漢字仮名まじり)と読み R を突き合わせ、S の各仮名が R の何文字目かを返す。一意でなければ null。
function align(S, R) {
  const segs = [];
  for (let i = 0; i < S.length; i++) {
    const c = S[i];
    if (isHira(c) || isKata(c)) segs.push({ i, ch: k2h(c) });
    else if (!segs.length || segs[segs.length - 1].i !== -1) segs.push({ i: -1 });
  }
  let sol = null, count = 0, steps = 0;
  const pos = new Array(S.length).fill(-1);
  (function go(si, ri) {
    if (count > 1 || ++steps > 20000) return;
    if (si === segs.length) { if (ri === R.length) { count++; if (count === 1) sol = pos.slice(); } return; }
    const g = segs[si];
    if (g.i >= 0) { if (R[ri] === g.ch) { pos[g.i] = ri; go(si + 1, ri + 1); } }
    else for (let L = 1; ri + L <= R.length; L++) go(si + 1, ri + L);
  })(0, 0);
  return count === 1 && steps <= 20000 ? sol : null;
}

// 読み R → 歴史的読み H を表記 S の仮名へ写す(漢字は据え置き)。写せなければ null。
function histSurface(S, R, H) {
  if (H.length !== R.length) return null; // 長さが変わるのは字音の内側(けふ 等)で、送り仮名には現れない
  const pos = align(S, R);
  if (!pos) return null;
  let out = "";
  for (let i = 0; i < S.length; i++) {
    const p = pos[i];
    if (p < 0 || !isHira(S[i])) { out += S[i]; continue; }
    const r = R[p], h = H[p];
    if (h === r || h === big(r)) { out += S[i]; continue; }
    const ok = (VAR[r] && VAR[r].includes(h)) || (A_OF_O[r] === h && (R[p + 1] === "う"));
    if (!ok) return null;
    out += h;
  }
  return out;
}

loadTokenizer(null, (err, tok) => {
  if (err) throw err;

  // ---- IPADIC の見出しを集める -----------------------------------------------------
  const clsOf = (ctype) => /^五段/.test(ctype) ? "5" : /^一段/.test(ctype) ? "1" : /^形容詞/.test(ctype) ? "a" : null;
  const verbs = new Map();   // "基本形|活用" → { lemma, cls, wa(五段ワ行), readings }
  const nounish = new Map(); // 表記 → { cls:Set(n/s/p/a/r/c/i), readings:Set }  ※固有名詞だけの表記は入れない
  //   名詞は n=一般 / s=接尾・非自立(機能語的。同綴の別語と紛れやすいので手動の表だけ) / p=代名詞
  const NCLS = { "名詞": "n", "副詞": "a", "連体詞": "r", "接続詞": "c", "感動詞": "i" };
  const nounCls = (pos1) => /^(接尾|非自立|特殊)$/.test(pos1) ? "s" : pos1 === "代名詞" ? "p" : "n";
  const d = tok.token_info_dictionary;
  for (const k of Object.keys(d.target_map)) {
    for (const id of d.target_map[k]) {
      const f = d.getFeatures(id).split(",");
      if (f.length < 9) continue;
      const [surface, pos, pos1, , , ctype, cform, basic, reading] = f;
      if (pos === "動詞" || pos === "形容詞") {
        const cls = clsOf(ctype);
        if (!cls || cform !== "基本形" || surface !== basic) continue;
        const key = basic + "|" + cls;
        let v = verbs.get(key);
        if (!v) verbs.set(key, (v = { lemma: basic, cls, wa: false, readings: new Set() }));
        if (/五段・ワ行/.test(ctype)) v.wa = true;
        if (reading) v.readings.add(k2h(reading)); // 言う=イウ/ユウ のように読みが複数ある語がある
      } else if (NCLS[pos]) {
        if (!/[ぁ-ゖ]/.test(surface) || pos1 === "固有名詞") continue; // 固有名詞は表記を変えない
        let e = nounish.get(surface);
        if (!e) nounish.set(surface, (e = { cls: new Set(), readings: new Set() }));
        e.cls.add(pos === "名詞" ? nounCls(pos1) : NCLS[pos]); e.readings.add(k2h(reading || ""));
      }
    }
  }
  const lemmaSet = new Map(); // 基本形 → Set(活用)
  for (const v of verbs.values()) { if (!lemmaSet.has(v.lemma)) lemmaSet.set(v.lemma, new Set()); lemmaSet.get(v.lemma).add(v.cls); }
  const isWa5 = (lemma) => { const v = verbs.get(lemma + "|5"); return !!v && v.wa; };

  // ---- Wiktionary の行を索引 -------------------------------------------------------
  const VCLS = { "1": "5", "godan": "5", "1s": "5", "2": "1", "ichidan": "1", "i": "a", "い": "a" };
  const WCLS = { noun: "n", pron: "n", num: "n", counter: "n", adv: "a", adnominal: "r", conj: "c", intj: "i" };
  const vByWord = new Map(), vByRead = new Map(), nByWord = new Map(), nByRead = new Map();
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const [w, pos, infl, mod0, hist0, src] of rows) {
    const mod = mod0, hist = hist0 === null ? null : big(hist0); // 読みは小書きのまま(しよう≠しょう)、歴史的仮名は大書きに統一
    if (pos === "verb" || (pos === "adj" && VCLS[infl] === "a")) {
      const cls = VCLS[infl];
      if (!cls || (pos === "verb" && cls === "a")) continue;
      const r = { w, cls, mod, hist, src };
      push(vByWord, w + "|" + cls, r); push(vByRead, mod + "|" + cls, r);
    } else {
      const cls = pos === "adj" ? "n" : WCLS[pos]; // 形容動詞(語幹)は IPADIC では名詞
      if (!cls) continue;
      const r = { w, cls, mod, hist, src };
      push(nByWord, w, r); push(nByRead, mod + "|" + cls, r);
    }
  }

  // ==================================================================================
  // 1) 動詞・形容詞の語幹
  // ==================================================================================
  const VSTEM = {}, STEM = {};
  const stemOf = (lemma) => lemma.slice(0, -1);
  // 漢字書き基本形の歴史的語幹(無ければ現代語幹そのまま)
  const hstem = (lemma) => Object.prototype.hasOwnProperty.call(VSTEM, lemma) ? VSTEM[lemma] : stemOf(lemma);

  // 1a) 仮名書き: 同じ読み・同じ活用の語がすべて同じ歴史的仮名になる時だけ
  for (const v of verbs.values()) {
    if (!HIRA_ALL.test(v.lemma)) continue;
    const key = v.lemma + "|" + v.cls;
    if (Object.prototype.hasOwnProperty.call(MANUAL_STEM, key)) continue;
    const L = v.lemma, st = big(stemOf(L));
    if (!AMBIG.test(st)) continue;
    const cands = vByRead.get(L + "|" + v.cls) || [];
    if (!cands.length) continue;
    const hs = new Set(cands.map((c) => (c.hist === null ? big(L) : c.hist).slice(0, -1)));
    if (hs.size !== 1) { note("STEM", key, [...hs].join("/"), "同音語で割れる → 不採用: " + cands.map((c) => c.w).join(",")); continue; }
    const h = [...hs][0];
    if (h === st || h.length !== st.length) continue;
    STEM[key] = h; note("STEM", key, h, "wikt: " + cands.map((c) => c.w).join(","));
  }
  for (const [k, h] of Object.entries(MANUAL_STEM)) if (h !== null) { STEM[k] = h; note("STEM", k, h, "manual"); }
  // 仮名書きの可能動詞: X+える(一段)で X+う が仮名書きの五段ワ行、同じ読みの一段動詞が Wiktionary に無い時
  for (const v of verbs.values()) {
    const key = v.lemma + "|1";
    // 3字の語(ゆえる・くえる・とえる 等)は 故(ゆゑ)・上(うへ)など別語の誤解析先になりやすいので扱わない
    if (v.cls !== "1" || !HIRA_ALL.test(v.lemma) || v.lemma.length < 4 || !v.lemma.endsWith("える") || key in STEM || key in MANUAL_STEM) continue;
    const b = verbs.get(v.lemma.slice(0, -2) + "う|5");
    if (!b || !b.wa || (vByRead.get(v.lemma + "|1") || []).length) continue;
    const bs = STEM[b.lemma + "|5"] || stemOf(b.lemma);
    STEM[key] = bs + "へ"; note("STEM", key, STEM[key], "可能動詞");
  }

  // 1b) 漢字書き: Wiktionary に明記された語
  const kanjiVerbs = [...verbs.values()].filter((v) => !HIRA_ALL.test(v.lemma) && /[ぁ-ゖ]/.test(stemOf(v.lemma)));
  const decided = new Set(Object.keys(MANUAL_VSTEM));
  for (const [l, h] of Object.entries(MANUAL_VSTEM)) if (h !== null) { VSTEM[l] = h; note("VSTEM", l, h, "manual"); }
  for (const v of kanjiVerbs) {
    if (decided.has(v.lemma)) continue;
    const withHist = (vByWord.get(v.lemma + "|" + v.cls) || []).filter((c) => v.readings.has(c.mod) && c.hist !== null);
    if (!withHist.length) continue;
    const outs = new Set(withHist.map((c) => histSurface(v.lemma, c.mod, c.hist)));
    if (outs.size !== 1 || outs.has(null)) continue;
    const hs = [...outs][0];
    decided.add(v.lemma);
    if (stemOf(hs) !== stemOf(v.lemma)) { VSTEM[v.lemma] = stemOf(hs); note("VSTEM", v.lemma, stemOf(hs), "wikt"); }
  }

  // 連用形・未然形(漢字で始まる動詞)→ 歴史的表記。複合語を構成要素へ分解するのに使う。
  //   思い→思ひ(思う) / 考え→考へ(考える) / 変わり→変はり / 思わ→思は / 変わら→変はら
  //   RENALL は語幹が変わらない動詞も含む全連用形(「取り|かえる」の前項の確認用)。
  let REN = new Map(), MIZ = new Map();
  const RENALL = new Set();
  for (const v of verbs.values()) {
    if (v.cls === "a" || !isKanji(v.lemma[0])) continue;
    const st = stemOf(v.lemma), i = I_DAN[v.lemma.slice(-1)];
    if (v.cls === "1") RENALL.add(st); else if (i) RENALL.add(st + i);
  }
  function rebuildForms() {
    REN = new Map(); MIZ = new Map();
    for (const v of verbs.values()) {
      if (v.cls === "a" || HIRA_ALL.test(v.lemma) || !isKanji(v.lemma[0])) continue;
      const st = stemOf(v.lemma), hs = hstem(v.lemma), end = v.lemma.slice(-1);
      const rs = (suf) => new Set([...v.readings].map((r) => r.slice(0, -1) + suf));
      if (v.cls === "1") {
        if (hs !== st) REN.set(st, { h: hs, rs: rs("") });
      } else {
        const i = I_DAN[end], a = A_DAN[end];
        if (!i) continue;
        if (v.wa || hs !== st) {
          REN.set(st + i, { h: hs + (v.wa ? "ひ" : i), rs: rs(i) });
          MIZ.set(st + a, { h: hs + (v.wa ? "は" : a), rs: rs(a) });
        }
      }
    }
  }

  // 表記 S の区間 [i,j) の読みが r と一致するか(align の結果 pos を使う)。
  //   区間の末尾は仮名(連用形・未然形の語尾)か語末なので読みの終点は確定する。
  //   始点が漢字連続の途中(相|変わら)のときは、終点から r の長さだけ遡って照合する。
  function matchRead(S, R, pos, i, j, rs) {
    const b = j === S.length ? R.length : (pos[j - 1] >= 0 ? pos[j - 1] + 1 : -1);
    if (b < 0) return false;
    for (const r of rs) {
      let a;
      if (i === 0) a = 0;
      else if (pos[i - 1] >= 0) a = pos[i - 1] + 1;
      else {
        let k = i; while (k > 0 && pos[k - 1] < 0) k--;    // 漢字連続の先頭
        const runStart = k === 0 ? 0 : pos[k - 1] + 1;
        a = b - r.length;
        if (a - runStart < i - k) continue;                // 手前の漢字にも1字以上の読みが要る
      }
      if (a < 0) continue;
      const got = R.slice(a, b);
      // 複合語の後項は連濁する(〜違い=ちがい/〜替え=がえ/廊下伝い=づたい)。語頭1字の清濁の差は許す。
      if (got === r || (i > 0 || j === S.length) && got.length === r.length && got.slice(1) === r.slice(1) && UNVOICE[got[0]] === r[0]) return true;
    }
    return false;
  }

  // 複合動詞・派生形容詞を構成要素へ分解して語幹を導く。読みで検証できたものだけ返す。
  //   思い|出す → 思ひ出  / 言い|換える → 言ひ換へ / 見合わ|せる → 見合は / 取り|かえる → 取りかへ
  function composeLemma(v) {
    for (const R of v.readings) { const h = composeLemmaR(v, R); if (h !== null) return h; }
    return null;
  }
  function composeLemmaR(v, R) {
    const L = v.lemma;
    const pos = align(L, R);
    if (!pos) return null;
    let out = "", i = 0, changed = false, lastHit = -1;
    while (i < L.length) {
      const rest0 = L.slice(i);
      // 末尾要素がそれ自体 同じ活用の動詞・形容詞なら、その語の語幹を使う
      if (i > 0 && lemmaSet.has(rest0) && lemmaSet.get(rest0).has(v.cls)) {
        if (HIRA_ALL.test(rest0)) {
          // 仮名書きの後項(取り|かえる・小|はずかしい)。前項が確かに語の切れ目である時だけ:
          //   動詞 = 直前が連用形 or 漢字のみ / 形容詞 = 前項が漢字のみ(接頭辞・名詞)
          const pre = L.slice(0, i), preKanji = /^[一-鿿㐀-䶿々]+$/.test(pre);
          const okPre = v.cls === "a" ? preKanji : (preKanji || lastHit === i || RENALL.has(pre));
          const h = STEM[rest0 + "|" + v.cls];
          if (h && okPre) { out += h + rest0.slice(-1); changed = true; i = L.length; continue; }
        } else if (isKanji(rest0[0])) {
          const rv = verbs.get(rest0 + "|" + v.cls);
          if (rv && matchRead(L, R, pos, i, L.length, rv.readings)) {
            const h = hstem(rest0) + rest0.slice(-1);
            out += h; changed = changed || h !== rest0; i = L.length; continue;
          }
        }
      }
      if (!isKanji(L[i])) { out += L[i]; i++; continue; }
      let hit = null;
      for (let j = L.length - 1; j > i; j--) {
        const sub = L.slice(i, j), rest = L.slice(j);
        const ren = REN.get(sub), miz = MIZ.get(sub);
        let f = null;
        // 連用形+後項。後項は2字以上(「る」等の1字語を後項と見ると、自分自身の語幹+る に分解してしまう)
        if (ren && rest.length >= 2 && (isKanji(rest[0]) || (lemmaSet.has(rest) && lemmaSet.get(rest).has(v.cls)))) f = ren;
        else if (miz && ((v.cls === "1" && /^(せる|れる|される)$/.test(rest)) || (v.cls === "5" && rest === "す"))) f = miz; // 未然形+助動詞
        if (!f || !matchRead(L, R, pos, i, j, f.rs)) continue;
        hit = { j, h: f.h }; break;
      }
      if (hit) { out += hit.h; changed = changed || hit.h !== L.slice(i, hit.j); i = hit.j; lastHit = i; continue; }
      out += L[i]; i++;
    }
    return changed ? stemOf(out) : null;
  }

  // 形容詞 〜わしい は 〜はしい(動詞未然形+し: 疑はし・紛らはし・忙はし)。漢字書きで送り仮名に現れるもの。
  for (const v of kanjiVerbs) {
    if (v.cls !== "a" || decided.has(v.lemma)) continue;
    const m = /^(.*[一-鿿].*)わしい$/.exec(v.lemma);
    if (m && [...v.readings].every((r) => r.endsWith("わしい"))) { VSTEM[v.lemma] = m[1] + "はし"; decided.add(v.lemma); note("VSTEM", v.lemma, VSTEM[v.lemma], "rule: わしい"); }
  }
  // 複合語と可能動詞。短い語の結果を長い語が使うので、変化が無くなるまで全体を計算し直す。
  //   可能動詞: X+える(一段)で X+う が五段ワ行、読みも対応する → 買へる・言へる・思ひ合へる
  const base = { ...VSTEM };
  for (let pass = 0; pass < 6; pass++) {
    rebuildForms();
    const next = { ...base };
    for (const v of kanjiVerbs) {
      if (decided.has(v.lemma)) continue;
      let h = null;
      if (v.cls === "1" && v.lemma.endsWith("える")) {
        const b = verbs.get(v.lemma.slice(0, -2) + "う|5");
        if (b && b.wa && [...v.readings].some((r) => b.readings.has(r.slice(0, -2) + "う"))) h = hstem(b.lemma) + "へ";
      }
      if (h === null) h = composeLemma(v);
      if (h !== null && h !== stemOf(v.lemma)) next[v.lemma] = h;
    }
    const same = Object.keys(next).length === Object.keys(VSTEM).length && Object.keys(next).every((k) => VSTEM[k] === next[k]);
    for (const k of Object.keys(VSTEM)) delete VSTEM[k];
    Object.assign(VSTEM, next);
    if (same) break;
  }
  for (const k of Object.keys(VSTEM)) if (!Object.prototype.hasOwnProperty.call(base, k)) note("VSTEM", k, VSTEM[k], "compose");
  rebuildForms();

  // ==================================================================================
  // 2) 仮名書きの名詞・副詞・接続詞など
  // ==================================================================================
  const KANA = {};
  for (const [S, e] of nounish) {
    if (!HIRA_ALL.test(S) || S.length < 2) continue;
    const B = big(S);
    if (!AMBIG.test(B)) continue;
    for (const cls of e.cls) {
      if (cls === "s" || cls === "p") continue; // 機能語的な名詞・代名詞は手動の表だけ
      const key = S + "|" + cls;
      if (Object.prototype.hasOwnProperty.call(MANUAL_KANA, key) || Object.prototype.hasOwnProperty.call(MANUAL_KANA, S + "|N") && cls === "n") continue;
      const cands = nByRead.get(S + "|" + cls) || [];
      if (!cands.length) continue;
      // 同じ読み・同じ品詞の語が「すべて」歴史的仮名が判明していて一致し、うち1つ以上が Wiktionary に
      // 明記されている時だけ採用。不明な同音語(講演 等)や変わらない同音語(故意・時期 等)が1つでもあれば不採用。
      // (仮名見出しの行で歴史的仮名が空のものは、漢字見出しの語の仮名書き項目であることが多いので数えない。)
      const voters = cands.filter((c) => !(c.hist === null && c.w === S));
      if (!voters.length) continue;
      const hs = new Set(voters.map((c) => c.hist === null ? "?" : c.hist));
      if (hs.size !== 1 || hs.has("?")) {
        if ([...hs].some((h) => h !== "?" && h !== B)) note("KANA", key, [...hs].join("/"), "同音語で割れる/不明 → 不採用: " + cands.map((c) => c.w).join(","));
        continue;
      }
      const H = [...hs][0];
      if (H === B || H.length !== B.length) continue;
      if (!cands.some((c) => c.src === 1)) { note("KANA", key, H, "推定のみ → 不採用"); continue; }
      KANA[key] = H; note("KANA", key, H, "wikt: " + cands.map((c) => c.w).join(","));
    }
  }
  // 手動の表。品詞 N は名詞の全下位分類(n/s/p)、* は全品詞。
  for (const [k, h] of Object.entries(MANUAL_KANA)) {
    const [w, c] = k.split("|");
    for (const cls of c === "N" ? ["n", "s", "p"] : c === "*" ? ["n", "s", "p", "a", "r", "c", "i"] : [c]) {
      if (h === null) delete KANA[w + "|" + cls]; else { KANA[w + "|" + cls] = h; }
    }
    if (h !== null) note("KANA", k, h, "manual");
  }

  // ==================================================================================
  // 3) 漢字まじりの名詞・副詞・接続詞など
  // ==================================================================================
  const WORD = {};
  const KEEP = {};   // そのままで正しいと決めた語(文脈モデルにも変えさせない)
  // 名詞・副詞などに含まれる動詞の連用形/未然形を歴史的表記へ。
  //   願い→願ひ / 買い|物→買ひ物 / 考え|方→考へ方 / 思い|やり→思ひやり / 思わ|ず→思はず / 相|変わら|ず→相変はらず
  function composeWord(S, R) {
    const pos = align(S, R);
    if (!pos) return null;
    let out = "", i = 0;
    while (i < S.length) {
      if (!isKanji(S[i])) { out += S[i]; i++; continue; }
      let hit = null;
      for (let j = S.length; j > i; j--) {
        const sub = S.slice(i, j), rest = S.slice(j);
        const ren = REN.get(sub), miz = MIZ.get(sub);
        let f = null;
        // 連用形は 語末 / 漢字の前 / 仮名書きの語の前。未然形は打消 ず・ぬ の前。
        if (ren && (rest === "" || isKanji(rest[0]) || /^の[一-鿿]/.test(rest) || (rest.length >= 2 && HIRA_ALL.test(rest) && (nounish.has(rest) || lemmaSet.has(rest))))) f = ren;
        else if (miz && /^(ず|ずに|ぬ|ずして|ずとも)$/.test(rest)) f = miz;
        if (!f || !matchRead(S, R, pos, i, j, f.rs)) continue;
        hit = { j, h: f.h }; break;
      }
      if (hit) {
        out += hit.h; i = hit.j;
        // 後項が仮名書きの名詞で、その歴史的表記が決まっているなら それも直す(思ひ|ちがひ)
        const rest = S.slice(i);
        if (rest === "よう") { out += "やう"; i = S.length; }   // 言い|よう(様)
        else if (rest.length >= 2 && HIRA_ALL.test(rest) && KANA[rest + "|n"] && KANA[rest + "|n"].length === rest.length) { out += KANA[rest + "|n"]; i = S.length; }
      } else { out += S[i]; i++; }
    }
    return out === S ? null : out;
  }
  for (const [S, e] of nounish) {
    if (HIRA_ALL.test(S) || !/[一-鿿㐀-䶿々]/.test(S)) continue;
    if (Object.prototype.hasOwnProperty.call(MANUAL_WORD, S)) continue;
    const kana = S.replace(/[^ぁ-ゖ]/g, "");
    if (!AMBIG.test(kana)) continue;
    // 読みが複数ある表記(使い=つかい/づかい、嫌い=きらい/ぎらい)は、読みごとに求めた結果が一致する時だけ採る
    const vals = new Set(); let why = "";
    for (const R of e.readings) {
      const withHist = (nByWord.get(S) || []).filter((c) => c.mod === R && c.hist !== null && c.src === 1);
      let val = null;
      if (withHist.length) {
        const outs = new Set(withHist.map((c) => histSurface(S, R, c.hist)));
        if (outs.size === 1 && !outs.has(null)) { val = [...outs][0]; why = "wikt"; }
        // 語頭の「お+漢字」はほぼ接頭辞の 御(お)。小山(をやま)の別表記「お山」のような衝突を避ける。
        if (val && /^お[一-鿿]/.test(S) && val[0] === "を") val = null;
      }
      if (val === null) { val = composeWord(S, R); if (val !== null) why = why || "compose"; }
      if (val === null) {
        // 漢字を仮名に開いた表記(知りあい・身ぶるい): 同じ読みで、S の漢字をすべて同じ順に含む語(知り合い・身震い)が
        // Wiktionary にあり、歴史的仮名が明記されていて一致する時、その読みを S の仮名へ写す
        const ks = [...S].filter(isKanji);
        if (ks.length) {
          const sup = [];
          for (const c of e.cls) for (const r of nByRead.get(R + "|" + (c === "s" || c === "p" ? "n" : c)) || []) {
            let j = 0;
            for (const ch of r.w) if (ch === ks[j]) j++;
            if (j === ks.length && r.w !== S) sup.push(r);
          }
          if (sup.length && sup.every((r) => r.hist !== null && r.src === 1)) {
            const outs = new Set(sup.map((r) => histSurface(S, R, r.hist)));
            if (outs.size === 1 && !outs.has(null)) { val = [...outs][0]; why = "読みが同じ語: " + sup.map((r) => r.w).join(","); }
          }
        }
      }
      if (val === null) {
        // 〜尽く(づく): 腕ずく・力ずく・黒ずくめ / 向う(むかふ)〜: 向う側・向こう岸
        if (/[一-鿿]ずく(め)?$/.test(S) && /ずく(め)?$/.test(R)) { val = S.replace(/ずく(め)?$/, "づく$1"); why = "rule: 尽く"; }
        else if (/^向う[一-鿿]/.test(S) && R.startsWith("むこう")) { val = "向ふ" + S.slice(2); why = "rule: 向ふ"; }
        else if (/^向こう[一-鿿]/.test(S) && R.startsWith("むこう")) { val = "向かふ" + S.slice(3); why = "rule: 向ふ"; }
      }
      vals.add(val === null ? S : val);
    }
    if (vals.size === 1 && !vals.has(S)) { const val = [...vals][0]; WORD[S] = val; note("WORD", S, val, why); }
  }
  for (const [S, h] of Object.entries(MANUAL_WORD)) { if (h === null) { delete WORD[S]; KEEP[S] = 1; } else { WORD[S] = h; note("WORD", S, h, "manual"); if (/^向/.test(S)) KEEP[S] = 1; } }
  // 手動の表で決めた仮名の語・変えない動詞は、文脈モデルにも触らせない(動詞は基本形で引く)。
  // 綴りを決めた語(4 字以上)は 2 = 規則がその綴りにした時だけ(品詞が合わずに規則が当たらなければ、モデルに任せる)
  for (const [k, h] of Object.entries(MANUAL_KANA)) { const [S, p] = k.split("|"); if (h === null ? p === "*" : S.length >= 4 && !KEEP[S]) KEEP[S] = h === null ? 1 : 2; }
  for (const [S, h] of Object.entries(MANUAL_VSTEM)) if (h === null && /[うくぐすつぬぶむる]$/.test(S)) KEEP[S] = 1;

  // ==================================================================================
  // 5) IPADIC に無い漢字書きの語の送り仮名(OKURI)
  // ==================================================================================
  // kuromoji は IPADIC に無い 顫える・掩う・啣える・類い を「顫|え|た」「類|い|の」のように砕くので、
  // 語として引けない。漢字だけのトークンの直後に来る仮名片を、Wiktionary の語と突き合わせる。
  //   OKURI[漢字列] = [[現代の送り仮名の語幹, 歴史的な語幹, 活用], …]
  //   活用: 五段は終止形の語尾(う・く・す・る …) / "1" 一段 / "a" 形容詞 / "n" 活用しない(送り仮名全体)
  // 同じ表記の語がすべて同じ歴史的表記になり、歴史的仮名が明記されている時だけ採る。
  const OKURI = {};
  const KANJI_HEAD = /^([一-鿿㐀-䶿々]+)([ぁ-ゖ]+)$/;
  const addOkuri = (P, ent, why) => {
    const a = OKURI[P] || (OKURI[P] = []);
    if (a.some((x) => x[0] === ent[0] && x[2] === ent[2])) return;
    a.push(ent); note("OKURI", P + "+" + ent[0] + "(" + ent[2] + ")", ent[1], why);
  };
  // 動詞・形容詞: 送り仮名のゆれも読みから作る(横たわる→横わる / 損なう→損う / 現す→現わす / 計らう→計う)。
  //   読み R の k 文字目以降を送り仮名と見なす(標準の送り仮名との差は 1 字まで、漢字 1 字の語だけ)。
  //   同じ「漢字+語幹+活用」に別の結果(変わらない語・歴史的仮名の不明な語も含む)があれば捨てる。
  const pend = new Map(); // "P|語幹|活用" → { res:Set(歴史的語幹|null), why }
  const propose = (P, sm, c, sh, why) => {
    const k = P + "|" + sm + "|" + c;
    let e = pend.get(k);
    if (!e) pend.set(k, (e = { res: new Set(), why }));
    e.res.add(sh);
  };
  for (const [key, cands] of vByWord) {
    const [w, cls] = key.split("|");
    const m = KANJI_HEAD.exec(w);
    if (!m) continue;
    const P = m[1], ok0 = big(m[2]);
    for (const c of cands) {
      const R = big(c.mod), H = c.hist;
      if (!R.endsWith(ok0)) continue;
      const bad = H === null || H.length !== R.length;   // 歴史的仮名が不明 → その形は決められない
      for (let k = 1; k < R.length; k++) {
        const ok = R.slice(k), std = ok === ok0;
        if (Math.abs(ok.length - ok0.length) > 1 || (!std && P.length > 1)) continue;
        if (verbs.has(P + ok + "|" + cls)) continue;                       // IPADIC にある形はトークンとして扱える
        if (!std && vByWord.has(P + ok + "|" + cls)) continue;             // その形は別の見出し語として処理される
        const end = ok.slice(-1), sm = ok.slice(0, -1);
        const code = cls === "5" ? (A_DAN[end] ? end : null) : cls === "1" ? (end === "る" && sm ? "1" : null) : (end === "い" && sm ? "a" : null);
        if (!code) continue;
        // 逸う と 逸い(形容詞)のように、連用形が形容詞と同じ形になる語は見分けられないので入れない
        if (code === "う" && vByWord.has(P + sm + "い|a")) continue;
        propose(P, sm, code, bad ? null : H.slice(k, -1), "wikt: " + w + (std ? "" : " (送り仮名のゆれ)"));
      }
    }
  }
  for (const [k, e] of pend) {
    const [P, sm, c] = k.split("|");
    if (e.res.size !== 1 || e.res.has(null)) continue;
    const sh = [...e.res][0];
    if (sh.length !== sm.length || (sm === sh && c !== "う")) continue;
    addOkuri(P, [sm, sh, c], e.why);
  }
  for (const [w, cands] of nByWord) {
    const m = KANJI_HEAD.exec(w);
    if (!m || nounish.has(w) || Object.prototype.hasOwnProperty.call(MANUAL_WORD, w)) continue;
    if (cands.some((c) => c.hist === null || c.src !== 1)) continue;
    const outs = new Set(cands.map((c) => histSurface(w, c.mod, c.hist)));
    if (outs.size !== 1 || outs.has(null)) continue;
    const hs = [...outs][0], P = m[1];
    if (hs === w || !hs.startsWith(P) || hs.length !== w.length) continue;
    addOkuri(P, [big(m[2]), hs.slice(P.length), "n"], "wikt: " + w);
  }
  for (const [P, sm, sh, c] of MANUAL_OKURI) addOkuri(P, [sm, sh, c], "manual");
  for (const P of Object.keys(OKURI)) OKURI[P].sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1));

  // ---- 書き出し ---------------------------------------------------------------------
  const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  const out =
    "// dict.js — 歴史的仮名遣いの表(自動生成; 手で編集しない → build-dict.cjs)\n" +
    "// Source: English Wiktionary via kaikki.org (Wiktextract). License: CC BY-SA 4.0. ＋ IPADIC の見出し語。\n" +
    "// VSTEM: 漢字書きの動詞・形容詞 基本形→歴史的語幹 / STEM: 仮名書きの動詞・形容詞 基本形|活用→歴史的語幹\n" +
    "// WORD: 漢字まじりの名詞・副詞等 表記→歴史的表記 / KANA: 仮名書きの名詞・副詞等 表記|品詞→歴史的表記\n" +
    "// OKURI: IPADIC に無い漢字書きの語 漢字列→[[送り仮名の語幹, 歴史的な語幹, 活用], …]\n" +
    "// KEEP: 手動の表で決めた語(文脈モデルにも変えさせない。動詞は基本形)\n" +
    "globalThis.SK = globalThis.SK || {};\n" +
    "globalThis.SK.VSTEM = " + JSON.stringify(sortObj(VSTEM)) + ";\n" +
    "globalThis.SK.STEM = " + JSON.stringify(sortObj(STEM)) + ";\n" +
    "globalThis.SK.WORD = " + JSON.stringify(sortObj(WORD)) + ";\n" +
    "globalThis.SK.KANA = " + JSON.stringify(sortObj(KANA)) + ";\n" +
    "globalThis.SK.OKURI = " + JSON.stringify(sortObj(OKURI)) + ";\n" +
    "globalThis.SK.KEEP = " + JSON.stringify(sortObj(KEEP)) + ";\n";
  fs.writeFileSync(outPath, out);
  if (auditPath) fs.writeFileSync(auditPath, audit.join("\n") + "\n");
  console.log("VSTEM:", Object.keys(VSTEM).length, " STEM:", Object.keys(STEM).length,
    " WORD:", Object.keys(WORD).length, " KANA:", Object.keys(KANA).length,
    " OKURI:", Object.values(OKURI).reduce((n, a) => n + a.length, 0),
    " size:", fs.statSync(outPath).size);
});
