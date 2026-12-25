// test.cjs — luna/ の回帰テスト。期待と違えば一覧を出して終了コード 1。
//   node luna/test.cjs [--show]     (--show: 文の例の変換結果をすべて表示)
"use strict";
const fs = require("fs");
const path = require("path");
const { load, ROOT } = require("./engine.cjs");
const { convertLine, sameMarks, sjisChars } = require("./convert-line.cjs");
const { createServer, parseArgs, DEFAULTS } = require("./server.cjs");
const { CASES, GAPS } = require("./vn-cases.cjs");
const show = process.argv.includes("--show");

// [入力, 期待値]。期待値を省くと「変わらないこと」
const MARKUP = {
  "語の途中の制御記号": [
    ["思\\C[1]い\\C[0]出した", "思\\C[1]ひ\\C[0]出した"], ["笑って<b>い</b>る", "笑つて<b>ゐ</b>る"], ["買{i}う{/i}", "買{i}ふ{/i}"],
    ["買[font size=20]う[resetfont]", "買[font size=20]ふ[resetfont]"], ["<color=#ff0000>会</color>う", "<color=#ff0000>会</color>ふ"],
    ["\x1bC[2]言\x1bC[0]う", "\x1bC[2]言\x1bC[0]ふ"], ["ディッ<b>ケンス</b>を読んでいる", "ヂツ<b>ケンス</b>を読んでゐる"]
  ],
  "変数": [
    ["[name]がいた。", "[name]がゐた。"], ["\\N[1]さん、いる？", "\\N[1]さん、ゐる？"], ["{0}と言う", "{0}と言ふ"], ["%sを買う", "%sを買ふ"], ["お\\N[1]とこ"]
  ],
  "変えると LunaTranslator が文ごと捨てる所 ([] と {} の中)": [
    ["{思/おも}い出した", "{思/おも}ひ出した"], ["{考:かんが}える", "{考:かんが}へる"], ["{恵麻/えま}さんがいる", "{恵麻/えま}さんがゐる"],
    ["[ruby text=\"おもいで\"]思い出", "[ruby text=\"おもいで\"]思ひ出"], ["[おも]思い出", "[おも]思ひ出"], ["[そうだよ]"], ["\\{大きい声だろう\\}"],
    ["{改/かい}ざんした", "{改/かい}ざんした"], ["花が\\r[咲,さ]いた"], ["\\rb[歩,ある]いている", "\\rb[歩,ある]いてゐる"],
    ["{ディッ/x}ケンスを読んでいる", "{ディッ/x}ケンスを読んでゐる"], ["{違い/ちがい}を{教/おし}えるでしょう", "{違い/ちがい}を{教/おし}へるでせう"]
  ],
  "ルビの読み": [
    ["今日《きょう》は", "今日《けふ》は"], ["｜思い出《おもいで》だ", "｜思ひ出《おもひで》だ"], ["<ruby=\"きょう\">今日</ruby>は", "<ruby=\"けふ\">今日</ruby>は"],
    ["<r=おも>思</r>う", "<r=おも>思</r>ふ"], ["<ruby>学校<rt>がっこう</rt></ruby>へ", "<ruby>学校<rt>がくかう</rt></ruby>へ"],
    ["<ruby><rb>会</rb><rp>(</rp><rt>かい</rt><rp>)</rp></ruby>", "<ruby><rb>会</rb><rp>(</rp><rt>くわい</rt><rp>)</rp></ruby>"],
    ["{rb}会{/rb}{rt}あ{/rt}う", "{rb}会{/rb}{rt}あ{/rt}ふ"], ["彼は《声》を聞いた"], ["《そうだろう》", "《さうだらう》"]
  ],
  "折り返しの改行": [
    ["ずっと前から君のことを好きで待ってい\nるんだよ", "ずつと前から君のことを好きで待つてゐ\nるんだよ"],
    ["ずっと前から君のことを好きで待ってい\\nるんだよ", "ずつと前から君のことを好きで待つてゐ\\nるんだよ"],
    ["ずっと前から君のことを好きで待ってい[r]るんだよ", "ずつと前から君のことを好きで待つてゐ[r]るんだよ"],
    ["「ずっと前から君のことを好きで待ってい\r\n　るんだよ」", "「ずつと前から君のことを好きで待つてゐ\r\n　るんだよ」"]
  ],
  "字下げは新しい段落。括弧の中なら続き (つなげると おとこ → をとこ)": [
    ["窓の外は雪で真っ白だお\n　とこ", "窓の外は雪で真つ白だお\n　とこ"], ["「窓の外は雪で真っ白だお\n　とこ」", "「窓の外は雪で真つ白だを\n　とこ」"],
    ["窓の外は雪で真っ白だお[p]とこ", "窓の外は雪で真つ白だお[p]とこ"]
  ],
  "別々の文・選択肢はつなげない": [
    ["はい\nいいえ"], ["行こう\n帰ろう", "行かう\n帰らう"], ["お\nとこ"], ["\r\nそうだよ\r\n", "\r\nさうだよ\r\n"]
  ],
  "名札": [
    ["【かおり】\n「そうだよ」", "【かおり】\n「さうだよ」"], ["【かおり】そうだよ", "【かおり】さうだよ"], ["かおり「そうだよ」", "かおり「さうだよ」"],
    ["天音 かおり\n「そうだよ」", "天音 かおり\n「さうだよ」"], ["かおり\r\n「そうだよ」", "かおり\r\n「さうだよ」"], ["かおり[r]「そうだよ」", "かおり[r]「さうだよ」"],
    ["\\C[2]【かおり】\\C[0]\nそうだよ", "\\C[2]【かおり】\\C[0]\nさうだよ"], ["\\C[2]かおり\\C[0]\n「そうだよ」", "\\C[2]かおり\\C[0]\n「さうだよ」"],
    ["[cm]【かおり】「そうだよ」", "[cm]【かおり】「さうだよ」"], ["\\n<かおり>そうだろう", "\\n<かおり>さうだらう"], ["[かな]うん、そうだよ", "[かな]うん、さうだよ"],
    ["かおり「かおりだもん」", "かおり「かをりだもん」"], ["そうだろう（笑）", "さうだらう（笑）"], ["言っている「そうだよ」「いや、違うよ」", "言つてゐる「さうだよ」「いや、違ふよ」"],
    ["たとえば「お嬢様」", "たとへば「お嬢様」"], ["そう言って、「じゃあね」と笑った", "さう言つて、「ぢやあね」と笑つた"]
  ],
  "絵文字・𠮷 (続けて並んでも後ろの字を落とさない)": [
    ["やった😀😀！！そうだろう", "やつた😀😀！！さうだらう"], ["😀思い出す", "😀思ひ出す"], ["𠮷田さんがいる", "𠮷田さんがゐる"], ["𠮷《よし》😀😀", "𠮷《よし》😀😀"]
  ],
  "記号に見えるが本文": [["そうだ<3", "さうだ<3"], ["<俺の>思い", "<俺の>思ひ"], ["<HPが回復していない>", "<HPが回復してゐない>"], ["……"], ["Hello, world!"], [""]]
};
// Shift-JIS で表せない字は新字体のまま([入力, sjis, unicode])
const SJIS = [
  ["毎日歩いて歴史を学ぶ", "毎日歩いて歴史を學ぶ", "每日步いて歷史を學ぶ"], ["台風が来て晩になった", "颱風が來て晩になつた", "颱風が來て晚になつた"],
  ["步いて帰る", "步いて歸る", "步いて歸る"]   // 元の文にある字は、ゲームが表示できるので戻さない
];

// 壊れやすい並びを機械的に作る(乱数の種は固定)。変換が触ってよいのは仮名と漢字だけ
const PARTS = ["思い", "出した", "っている", "かおり", "笑って", "そう", "今日", "ラジオ", "ディッ", "ケンス", "お", "う", "改", "ざん", "区画", "。", "、", "……", "「", "」", "　", " ",
  "\n", "\r\n　", "\\n", "[r]", "[l]", "[name]", "[かい]", "[ruby text=\"おも\"]", "[", "]", "{思/おも}", "{b}", "{/b}", "{", "}", "{ディッ/x}", "\\C[1]", "\\{", "\\}", "\\", "\\N[2]", "<b>", "</b>",
  "<ruby=きょう>今日</ruby>", "<ruby>会<rt>かい</rt></ruby>", "<", ">", "《", "》", "｜", "今日《きょう》", "【かおり】", "【", "】", "😀", "ｱ", "%s", "A1"];
function* fuzz(n) {
  let seed = 20261224;
  const rnd = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % k; };
  for (let i = 0; i < n; i++) { let s = ""; for (let k = 2 + rnd(9); k > 0; k--) s += PARTS[rnd(PARTS.length)]; yield s; }
}
const JP = /[ぁ-ゖァ-ヺー一-鿿]/g;
const skeleton = (s) => s.replace(JP, "");
const count = (s, re) => (s.match(re) || []).length;
// 仮名と漢字は減らない。例外は PARTS の ディッ → ヂツ・ざん → 竄・きょう → けふ だけで、どれも 1 字ずつ
const lostText = (src, out) => count(out, JP) < count(src, JP) - count(src, /ディ|ざん|きょう/g);

(async () => {
  const fails = [];
  let n = 0;
  const check = (name, got, exp) => { n++; if (JSON.stringify(got) !== JSON.stringify(exp)) fails.push(`[${name}] → ${JSON.stringify(got)}   期待: ${JSON.stringify(exp)}`); };
  const engine = await load({ sense: true });
  const base = { ...DEFAULTS, charset: "sjis" };

  for (const [cat, list] of Object.entries(MARKUP)) for (const [src, exp = src] of list) check(`${cat}] [${JSON.stringify(src)}`, convertLine(src, engine, base), exp);

  const old = { ...base, kyuji: true, oldwords: true };
  for (const [src, sjis, uni] of SJIS) {
    check(`Shift-JIS] [${src}`, convertLine(src, engine, old), sjis);
    check(`Unicode] [${src}`, convertLine(src, engine, { ...old, charset: "unicode" }), uni);
  }
  // 表せない字を出した設定だけを外す
  const odo = { ...base, odoriji: true };
  check("くの字点は Shift-JIS に無い", convertLine("ますます会いたくなった", engine, odo), "ますます会ひたくなつた");
  check("くの字点は Unicode にはある", convertLine("ますます会いたくなった", engine, { ...odo, charset: "unicode" }), "ます〳〵会ひたくなつた");
  check("1 字の踊り字は Shift-JIS にもある", convertLine("ここだろう", engine, odo), "こゝだらう");
  check("騸 は Shift-JIS にも新字体にも無い", convertLine("せん馬を学ぶと言う", engine, old), "せん馬を學ぶと言ふ");
  check("くの字点を外しても旧字体は残る", convertLine("ますます学ぶ", engine, { ...old, odoriji: true }), "ますます學ぶ");
  // 旧字体・戦前の表記の表にある字をすべて通しても、Shift-JIS で表せない字は出ない
  {
    const ok = sjisChars(), words = [];
    for (let i = 0; i < engine.SK.KYUJI.one.length; i += 2) words.push(engine.SK.KYUJI.one[i]);
    for (const l of engine.SK.OLDWORDS.kaki.split("\n")) words.push(l.split("\t")[0]);
    const bad = [];
    for (const w of words) { const out = convertLine(w, engine, old); for (const c of out) if (!ok.has(c) && !w.includes(c)) bad.push(`${w} → ${out}`); }
    check("Shift-JIS: 表の全字", bad, []);
  }
  for (const o of [base, { ...old, sense: true, common: true, odoriji: false }]) {
    let bad = 0;
    for (const s of fuzz(3000)) {
      let why = null;
      try { const out = convertLine(s, engine, o); if (!sameMarks(s, out)) why = `[]・{} の中が変わった: ${JSON.stringify(out)}`; else if (skeleton(out) !== skeleton(s)) why = `記号が変わった: ${JSON.stringify(out)}`; else if (lostText(s, out)) why = `字が減った: ${JSON.stringify(out)}`; }
      catch (e) { why = String(e); }
      n++;
      if (why && bad++ < 5) fails.push(`[機械的に作った文] ${JSON.stringify(s)} ${why}`);
    }
  }

  // 文の例。GAPS は今は望みどおりにならないもの: 結果が変わったら知らせるが、失敗にはしない
  for (const [cat, list] of Object.entries(CASES)) for (const [src, exp = src] of list) {
    const got = convertLine(src, engine, base);
    if (show) console.log(`${got === exp ? " " : "✗"} ${src} → ${got}`);
    check(`${cat}] [${src}`, got, exp);
  }
  let gaps = 0;
  for (const [kind, list] of Object.entries(GAPS)) for (const [src, now, want] of list) {
    gaps++;
    const got = convertLine(src, engine, base);
    if (show) console.log(`${kind} ${src} → ${got}   望み: ${want}`);
    if (got === want) console.log(`・直っている(GAPS から CASES へ移す): ${src} → ${got}`);
    else if (got !== now) console.log(`・結果が変わった: ${src} → ${got}   前: ${now}   望み: ${want}`);
  }

  // 設定: 既定は拡張機能と同じ。拡張機能に設定が増えたら、ここで気づく
  {
    const src = fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8");
    const ext = new Function("return " + /const DEFAULTS = (\{.*?\});/s.exec(src)[1])();
    for (const k of ["enabled", "offSites", "ligature", "hentaigana"]) delete ext[k];   // サーバーには要らない・ゲームでは表示できない
    const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
    check("既定の設定が src/content.js と同じ", sorted(DEFAULTS), sorted(ext));
    check("引数", parseArgs(["--kyuji", "--no-names", "--unicode", "--port", "80"]), { opts: { ...DEFAULTS, kyuji: true, names: false, charset: "unicode" }, port: 80 });
    for (const a of [["--kyuuji"], ["--port", "x"], ["--port"]]) { let e = null; try { parseArgs(a); } catch (x) { e = x; } check(`引数の誤り ${a}`, e !== null, true); }
  }

  // サーバー
  {
    const server = createServer(engine, base);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${server.address().port}`;
    const post = async (body) => { const r = await fetch(url + "/convert", { method: "POST", body }); return [r.status, await r.json()]; };
    check("変換", await post(JSON.stringify({ text: "そうだろう😀\n「」" })), [200, { text: "さうだらう😀\n「」" }]);
    check("空の文", await post(JSON.stringify({ text: "" })), [200, { text: "" }]);
    for (const b of ["", "{", "null", "[]", '{"text":1}']) check(`壊れた要求 ${b}`, (await post(b))[0], 400);
    for (const len of [2001, 100000]) check(`長すぎる文 ${len}`, (await post(JSON.stringify({ text: "…".repeat(len) })))[0], 413);
    const start = Date.now();
    check("長い文", (await post(JSON.stringify({ text: "そうだ" + "…".repeat(1000) })))[1].text.slice(0, 3), "さうだ");
    check("長い文も 1 秒以内(selfbuild.py の TIMEOUT)", Date.now() - start < 1000, true);
    check("確認の頁", (await (await fetch(url + "/")).json()).version, engine.version);
    check("知らない場所", (await fetch(url + "/x")).status, 404);
    const many = await Promise.all(Array.from({ length: 50 }, (_, i) => post(JSON.stringify({ text: `${i}と言う` }))));
    check("同時の要求", many.every(([s, b], i) => s === 200 && b.text === `${i}と言ふ`), true);
    server.closeAllConnections();
    server.close();
  }

  if (fails.length) { console.log(`✗ ${fails.length} / ${n} 件が期待と違う:`); for (const f of fails) console.log("  " + f); process.exit(1); }
  console.log(`✓ ${n} 件すべて期待どおり(望みどおりにならない例 ${gaps} 件は --show で表示)`);
})().catch((e) => { console.error(e); process.exit(1); });
