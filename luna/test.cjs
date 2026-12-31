// test.cjs — luna/ の回帰テスト。期待と違えば一覧を出して終了コード 1。
//   node luna/test.cjs [--show]     (--show: 文の例の変換結果をすべて表示)
"use strict";
const fs = require("fs");
const path = require("path");
const { load, ROOT } = require("./engine.cjs");
const { convertLine, sameMarks, sjisChars } = require("./convert-line.cjs");
const { createServer, createBridge, parseArgs, known, ruleNames, DEFAULTS, PROBE } = require("./server.cjs");
const { openStore, defaultDir } = require("./store.cjs");
const { advice, hookKind } = require("./advice.cjs");
const http = require("http");
const os = require("os");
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
    ["[name]がいた。", "[name]がゐた。"], ["\\N[1]さん、いる？", "\\N[1]さん、ゐる？"], ["\\N[1]がいる。", "\\N[1]がゐる。"], ["\\P[2]はいる？", "\\P[2]はゐる？"], ["{0}と言う", "{0}と言ふ"], ["%sを買う", "%sを買ふ"], ["お\\N[1]とこ"]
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
    ["\\C[2]【かおり】\\C[0]\nそうだよ", "\\C[2]【かおり】\\C[0]\nさうだよ"], ["かおり「そうだよ」[p]", "かおり「さうだよ」[p]"], ["かおり「そうだよ」\\!", "かおり「さうだよ」\\!"], ["かおり「そうだよ」</font>", "かおり「さうだよ」</font>"], ["\\C[2]かおり\\C[0]\n「そうだよ」", "\\C[2]かおり\\C[0]\n「さうだよ」"],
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

  // もとの漢字: 本文だけ。名札・制御記号・ルビの読みは仮名のまま。長さは変はらず、どの字も Shift-JIS にある
  for (const [src, exp, more] of [
    ["わたしは、もう帰らないよ。", "和太之波、毛宇帰良奈以与。"], ["【かおり】「そうだね、\\nいっしょに行こう」", "【かおり】「左宇太祢、\\n以川之与仁行加宇」"], ["かおり「うん、ゆっくりね」", "かおり「宇无、由川久利祢」"],
    ["{思/おも}い出[l]は、\\C[2]たいせつ\\C[0]だ。", "{思/おも}比出[l]波、\\C[2]太以世川\\C[0]太。"], ["<ruby>学校<rt>がっこう</rt></ruby>でラジオをきいた。", "<ruby>学校<rt>がくかう</rt></ruby>天ラヂオ遠幾以太。"],
    ["ただ、為すべきことをしたのだ。", "太太、爲寸部幾己止遠之太乃太。", { kyuji: true, odoriji: true, charset: "unicode" }], ["私は彼のことをおもう。", "私波彼乃己止遠於毛不。", { nameList: [{ name: "こと", always: false }] }]
  ]) check(`もとの漢字] [${src}`, convertLine(src, engine, { ...base, jibo: true, ...more }), exp);
  { const all = [...Array(0x3097 - 0x3041)].map((_, i) => String.fromCharCode(0x3041 + i)).join("") + "ゝゞ", ok = sjisChars(); for (const o of [false, true]) { const s = engine.SK.jibo(all, o); check(`もとの漢字: 全部の平仮名 ${o}`, [s.length, /[ぁ-ゟ]/.test(s), [...s].filter((c) => !ok.has(c)).join("")], [all.length, false, ""]); } }

  const old = { ...base, kyuji: true, oldwords: true };
  for (const [src, sjis, uni] of SJIS) {
    check(`Shift-JIS] [${src}`, convertLine(src, engine, old), sjis);
    check(`Unicode] [${src}`, convertLine(src, engine, { ...old, charset: "unicode" }), uni);
  }
  // 表せない字を出した設定だけを外す
  const odo = { ...base, odoriji: true };
  check("くの字点は Shift-JIS に無い", convertLine("ますます会いたくなった", engine, odo), "ますます会ひたくなつた");
  check("くの字点は Unicode にはある", convertLine("ますます会いたくなった", engine, { ...odo, charset: "unicode" }), "ます〳〵会ひたくなつた");
  check("くの字点だけを書き下し、ゝ は残す", convertLine("もしもし？ 今いい？ いろいろ、人人が", engine, odo), "もしもし？ 今いゝ？ いろいろ、人々が");
  check("くの字点の無い読み", convertLine("色々《いろいろ》と、心《こころ》", engine, odo), "色々《いろいろ》と、心《こゝろ》");
  check("合弁・買弁 は 辦 を戻すだけ", convertLine("合弁会社について、世論は付近で割れた。", engine, old), "合弁會社について、輿論は附近で割れた。");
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
    for (const k of ["enabled", "offSites", "ligature", "hentaigana"]) delete ext[k];   // サーバーには要らない・ゲームでは表示できない(README.md「設定」)
    const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
    check("既定の設定が src/content.js と同じ(jibo はここだけの設定で、初めは切)", sorted(DEFAULTS), sorted({ ...ext, jibo: false }));
    check("引数", parseArgs(["--kyuji", "--no-names", "--unicode", "--port", "80", "--no-save"]), { opts: { ...DEFAULTS, kyuji: true, names: false, charset: "unicode" }, given: { kyuji: true, names: false, charset: "unicode" }, port: 80, data: null, idle: 0 });
    check("字の種類の引数", [[], ["--unicode"], ["--sjis"]].map((x) => parseArgs(x).opts.charset), ["auto", "unicode", "sjis"]);
    check("残した設定のうち知っているものだけ", known({ kyuji: true, names: "x", charset: "ebcdic", constructor: true }), { kyuji: true });
    check("書く場所", [defaultDir({ XDG_STATE_HOME: "/s" }, "linux"), defaultDir({ XDG_STATE_HOME: "s" }, "linux") === path.join(os.homedir(), ".local/state/seikanakun-luna")], [path.join("/s", "seikanakun-luna"), true]);
    check("規則の名前(src/explain.js の RULES)", ["particle", "phrase", "kyuji"].every((k) => ruleNames()[k]), true);
    for (const a of [["--kyuuji"], ["--port", "x"], ["--port"], ["--data"], ["--idle"], ["--idle", "x"]]) { let e = null; try { parseArgs(a); } catch (x) { e = x; } check(`引数の誤り ${a}`, e !== null, true); }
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
    const start = process.cpuUsage(), cpu = (from) => { const u = process.cpuUsage(from); return (u.user + u.system) / 1000; };      // ほかの仕事で忙しい計算機でも同じ結果にするため、計算の時間で計る
    check("長い文", (await post(JSON.stringify({ text: "そうだ" + "…".repeat(1000) })))[1].text.slice(0, 3), "さうだ");
    check("長い文も 1 秒以内(selfbuild.py の TIMEOUT)", cpu(start) < 1000, true);
    check("確認の頁", (await (await fetch(url + "/")).json()).version, engine.version);
    check("知らない場所", (await fetch(url + "/x")).status, 404);
    const many = await Promise.all(Array.from({ length: 50 }, (_, i) => post(JSON.stringify({ text: `${i}と言う` }))));
    check("同時の要求", many.every(([s, b], i) => s === 200 && b.text === `${i}と言ふ`), true);
    server.closeAllConnections();
    server.close();
  }

  // 訳を調べながら変換しても結果は同じで、位置も合う
  {
    let bad = 0;
    const srcs = [...Object.values(MARKUP).flat().map((x) => x[0]), ...Object.values(CASES).flat().map((x) => x[0]), ...fuzz(1500)];
    for (const o of [base, { ...base, kyuji: true, oldwords: true, odoriji: true, charset: "unicode" }]) for (const s of srcs) {
      const why = [], out = convertLine(s, engine, o, why);
      n++;
      if ((out !== convertLine(s, engine, o) || why.some((m) => !m.len || m.at + m.len > out.length || !m.rules.length && !m.base) || (out === s && why.length)) && bad++ < 5) fails.push(`[変換の訳] ${JSON.stringify(s)} → ${JSON.stringify(out)} ${JSON.stringify(why).slice(0, 200)}`);
    }
    const why = [];
    convertLine("【かおり】\n「思\\C[1]い出、今日《きょう》いる？」", engine, base, why);
    check("変換の訳の中身", why.map((m) => [m.from, m.to]), [["思い出", "思ひ出"], ["思い出", "思ひ出"], ["きょう", "けふ"], ["いる", "ゐる"]]);
  }

  // 名前の一覧: 名前と分かる所は書いてあるとおりに残し、同じ形のふつうの語は、一覧が無い時と同じに変える
  {
    const { NAMES } = require("./vn-cases.cjs");
    const conv = (s, list) => convertLine(s, engine, { ...base, charset: "unicode", nameList: list });
    for (const [mode, always] of [["分かる所だけ", false], ["いつも", true]]) {
      const list = NAMES.list.map((name) => ({ name, always }));
      for (const [src, want] of NAMES.kept) check(`名前(${mode})を残す: ${src}`, conv(src, list), want);
      for (const src of always ? NAMES.words : [...NAMES.words, ...NAMES.unlessAlways]) check(`名前(${mode})と見ない: ${src}`, conv(src, list), conv(src, []));
    }
    for (const [src, want] of NAMES.always) {
      check(`いつも残す: ${src}`, conv(src, NAMES.list.map((name) => ({ name, always: true }))), want);
      check(`分かる所だけなら変える: ${src}`, conv(src, NAMES.list.map((name) => ({ name }))), conv(src, []));
    }
    for (const [always, sets] of [[false, NAMES.sets], [true, NAMES.alwaysSets]]) for (const [names, kept, words] of sets) {
      const list = names.split(" ").map((name) => ({ name, always })), mode = names + (always ? "・いつも" : "");
      for (const src of kept) { const out = conv(src, list); check(`名前(${mode})を残す: ${src} → ${out}`, list.every(({ name }) => out.split(name).length === src.split(name).length), true); }
      for (const src of words) check(`名前(${mode})と見ない: ${src}`, conv(src, list), conv(src, []));
    }
    const long = "しずか　あおい　かおり　ひまり　いおり　".repeat(25), t0 = process.cpuUsage();
    conv(long, NAMES.list.map((name) => ({ name })));
    const used = process.cpuUsage(t0);
    check("名前の多い長い文も 1 秒以内", (used.user + used.system) / 1000 < 1000, true);
    // 伸ばした敬称の前の名前は残し、間投詞の後の語は名前と見ない
    for (const [name, src] of [["かおり", "「かおりくーん、待って」"], ["かおり", "「かおりちゃーん！」"], ["しおり", "「しおりさーん」"], ["なおみ", "「なーおみ！」"], ["あおい", "「あーおい！」"], ["おはら", "「おーはらさん」"],
      ["かおり", "「かーおーりーちゃーん！」"], ["かおり", "「かおりーちゃん、待って」"], ["かおり", "「かおりぃさん」"], ["しずか", "「しーずーかーさん！」"], ["とおる", "「とーおーるーくーん！」"], ["かおり", "「かーおーりーさまー！」"]]) { const out = conv(src, [{ name }]); check(`伸ばした敬称: ${src} → ${out}`, out.replace(/[ー〜]/g, "").includes(name), true); }
    for (const [name, src, want] of [["あおば", "「あーおばさん、いらっしゃい」", "「あーをばさん、いらつしやい」"], ["あそう", "「あーそうだな」", "「あーさうだな」"], ["さきょう", "「さーきょうも頑張ろう」", "「さーけふも頑張らう」"]]) check(`間投詞と語: ${src}`, conv(src, [{ name }]), want);
    // Shift-JIS に無くて新字体に戻した字には、変えた印を付けない
    { const marks = []; const out = convertLine("毎日歩いて帰ると、思\\C[2]い\\C[0]出した。", engine, { ...base, kyuji: true, oldwords: true, charset: "sjis" }, marks); check("戻した旧字体の印", [out, marks.some((m) => m.from === m.to || /[每步]/.test(m.to)), marks.some((m) => m.from === "帰る")], ["毎日歩いて歸ると、思\\C[2]ひ\\C[0]出した。", false, true]); }
    // 小さい仮名を残した自分の文が、サーバーを動かし直した後に送り返されても変えない
    for (const s of ["「ちゃうだい！」", "ちゃうど良い。", "くゎいしゃへ行かう。"]) check(`残した小さい仮名の文 ${s}`, createBridge(engine, { ...base, small: true }).convert(s, { game: "g" }), s);
    // 引数で決めた字の種類
    { const b = createBridge(engine, { ...base, kyuji: true, charset: "unicode" }); b.hello({ plugin: 5, game: "g", hooks: [["EDHS@1", 1]] }); const v = b.view(0); check("引数の字の種類", [v.forced, v.advice.some((a) => a.fix.includes("「自動」"))], [true, false]); }
    const why = [];
    convertLine("ひまりがいなければ、{願/ねが}いはかなわない。", engine, { ...base, nameList: [{ name: "ひまり" }] }, why);
    check("名前のある文の訳の位置", why.map((m) => m.from + "→" + m.to), ["い→ゐ", "願い→願ひ", "かなわ→かなは"]);
  }

  // 自分の変換した文: 名札・括弧・記号・折り返しが変わって送り返されても、もう一度は変えない
  {
    const echo = (first, again, between) => { const b = createBridge(engine, base); for (const f of [first].flat()) b.convert(f, { game: "g" }); if (between) { b.state.current = "g"; between(b); } return b.convert(again, { game: "g" }); };
    for (const [first, again] of [
      ["「ずっと待ってた」", "【かおり】「ずつと待つてた」"], ["「ずっと待ってた」", "かおり「ずつと待つてた」"], ["「ずっと待ってた」", "かおり\n「ずつと待つてた」"],
      ["「\\C[1]ずっと\\C[0]待ってた」", "「ずつと待つてた」"], ["かおり「ずっと待ってた」", "「ずつと待つてた」"], ["「ずっと待ってた」", "ずつと待つてた"],
      ["「ずっと待ってた。[r]猫がじゃれてる」", "「ずつと待つてた。\n猫がじやれてる」"], ["「ずっと待ってた。\n猫がじゃれてる」", "「ずつと待つてた。猫がじやれてる」"],
      [["「ずっと待ってた」", "花だ。"], "「ずつと待つてた」\n花だ。"], [["「ずっと待ってた」", "「猫がじゃれてる」"], "「ずつと待つてた」「猫がじやれてる」"],
      // 漢字の名札は本文と見分けられないので、付いた形でも外した形でも
      ["「会いたいだけだ」", "由岐「会ひたいだけだ」"], ["由岐「会いたいだけだ」", "「会ひたいだけだ」"], ["「会いたいだけだ」", "由岐：「会ひたいだけだ」"], ["由岐：会いたいだけだ", "会ひたいだけだ"],
      // 読みだけが変わった文
      ["常識《じょうしき》だ。", "常識《じやうしき》だ。"]
    ]) check(`送り返された文 ${JSON.stringify(first)}`, echo(first, again), again);
    for (const f of [(b) => b.act({ what: "name", name: "ひまり" }), (b) => b.act({ what: "set", key: "kyuji", value: true })]) check("名前や設定を変えた後も", echo("ずっと待ってた。猫がじゃれてる", "ずつと待つてた。猫がじやれてる", f), "ずつと待つてた。猫がじやれてる");
    check("設定を変えたら、元の文は新しい設定で変わる", echo("学校へ行こう", "学校へ行こう", (b) => b.act({ what: "set", key: "kyuji", value: true })), "學校へ行かう");
    check("新しい文が付いていれば、そこだけ変える", echo("「ずっと待ってた」", "「ずつと待つてた」\n「そうだろう」"), "「ずつと待つてた」\n「さうだらう」");
    check("変わらなかった部分は、自分の変換した文と見ない", echo("そう言った「会いたい」", "会いたい"), "会ひたい");
    // もとの漢字にした文: 頁ごとつないだ形・途中で切った形でも、サーバーを動かし直した後でも、もう一度は変えない(仮名の 礼・与・祢 が 禮・與・禰 になる)
    {
      const jibo = { ...base, kyuji: true, jibo: true }, fresh = (s) => createBridge(engine, jibo).convert(s, { game: "g" });
      const lines = ["ずるずる引きずられてきていた。", "それにのんびり日傘姿で伴っていたのは、涙。", "「どれだけ失礼な人間なんですか」", "「もう寝ようよ、ねえ」"], b = createBridge(engine, jibo), out = lines.map((s) => b.convert(s, { game: "g" }));
      check("もとの漢字", out, ["寸留寸留引幾寸良礼天幾天爲太。", "曾礼仁乃无比利日傘姿天伴川天爲太乃波、涙。", "「止礼太計失禮奈人間奈无天寸加」", "「毛宇寢与宇与、祢衣」"]);
      for (const s of [...out, out.join("　"), out.join(""), out[0].slice(5), out[1].slice(0, 10)]) for (const [name, f] of [["", (x) => b.convert(x, { game: "g" })], ["(動かし直した後)", fresh]]) check(`送り返された、もとの漢字${name}: ${s}`, f(s), s);
      check("もとの漢字の頁に、新しい文が付いた時", fresh(out[0] + "　それはそうだ。"), out[0] + "　曾礼波左宇太。");
      for (const [src, want] of [["「失礼！」", "「失禮！」"], ["授与式", "授與式"], ["天気予報", "天氣豫報"], ["無礼千万。", "無禮千萬。"], ["与党、国会。", "與黨、國會。"]]) check(`元から平仮名の無い文は変える: ${src}`, fresh(src), want);
    }
    const b = createBridge(engine, base);
    for (let i = 0; i < 200; i++) b.convert(`${i}人いると言う。`, { game: "g" });
    const v = b.view(0), t0 = Date.now(); b.view(v.lines.at(-1).id);
    check("頁への返事は小分けにする", [v.lines.length <= 20, v.more, v.lines[0].id, Date.now() - t0 < 200], [true, true, 1, true]);
  }
  check("頁の中身は、正仮名くんの拡張機能に変換させない", /<body>[^]{0,300}<samp class="asis"><main>/.test(fs.readFileSync(path.join(__dirname, "page.html"), "utf8")) && /SKIP_TAGS[^;]*SAMP/.test(fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8")), true);

  // LunaTranslator の知らせと、頁
  check("フックの符号", ["EHQX-4@1:a.exe", "EDHS@1", "EOHV@1", "EDOHS@1", "EXHW@1", "UserHook"].map((c) => Object.values(hookKind(c))),
    [["UTF-16", false, false], ["Shift-JIS", true, false], ["UTF-8", false, true], ["Shift-JIS", true, true], ["UTF-16", false, false], ["", false, false]]);
  {
    const good = { preferred: true, online: 0, autorun: true, samelang: false, normalize: false, displaymode: 0, cleartext: false, kanji: false, limit: false, font: "", wait: 2 };
    const about = (s, hooks = [["EHQ@1", 1]], o = base) => advice({ game: "g", hooks, settings: { ...good, ...s } }, o).filter((a) => a.level === "bad").length;
    check("正しい設定には何も言わない", advice({ game: "g", hooks: [["EHQ@1", 1]], settings: good }, base), []);
    check("読めない設定には何も言わない", advice({ game: "g", hooks: [["EHQ@1", 1]], settings: Object.fromEntries(Object.keys(good).map((k) => [k, null])) }, base), []);
    for (const s of [{ preferred: false }, { autorun: false }, { normalize: true }, { displaymode: 3 }, { cleartext: true }, { kanji: true }, { limit: true }, { wait: 0.5 }]) check(`設定の間違い ${JSON.stringify(s)}`, about(s), 1);
    check("組み込みがオフ", about({}, []), 1);
    check("ゲームがまだ無い", advice({ game: "", hooks: [], settings: good }, base).map((x) => x.level), ["note"]);
    check("文を外へ送る翻訳", advice({ game: "g", hooks: [["EHQ@1", 1]], settings: { ...good, online: 1 } }, base).map((x) => x.level), ["note"]);
    const uni = { ...base, charset: "unicode", kyuji: true }, F = { font: "MS Gothic" };
    check("Shift-JIS のゲームで --unicode", [about({}, [["EDHS@1", 1]], uni), about(F, [["EDHS@1", 1]], uni), about(F, [["ENHS@1", 1]], uni), about({}, [["EDHS@1", 1]], { ...uni, kyuji: false })], [1, 0, 1, 0]);
    const by = (engine, code, s = {}) => advice({ game: "g", engine, hooks: [[code, 1]], settings: { ...good, ...s } }, uni).filter((x) => x.level === "bad").length;
    check("エンジンごとの字", [by("Artemis", "ENHSX4@1D786:game.exe"), by("Pal", "EXHSXN8@1:g.exe", F), by("QLIE", "EXHS@1", F), hookKind("EHS65001#@1").charset], [0, 1, 0, "UTF-8"]);
  }
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luna-test-"));
    try {
      const start = async (o = base) => {
        const server = createServer(engine, o, { store: openStore(dir) });
        await new Promise((r) => server.listen(0, "127.0.0.1", r));
        const port = server.address().port;
        // fetch は Host や Origin を変えさせないので、http で送る
        const ask = (method, p, body, headers = {}) => new Promise((ok, no) => {
          const q = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (r) => { let s = ""; r.setEncoding("utf8"); r.on("data", (d) => (s += d)); r.on("end", () => ok({ status: r.statusCode, headers: r.headers, text: s, json: () => JSON.parse(s) })); });
          q.on("error", no); q.end(body === undefined ? undefined : JSON.stringify(body));
        });
        const html = await ask("GET", "/", undefined, { Accept: "text/html" }), token = /"token":"([^"]+)"/.exec(html.text)[1];
        const page = { "X-Token": token, "Sec-Fetch-Site": "same-origin", Origin: `http://127.0.0.1:${port}` };
        return { server, port, ask, html, page, conv: async (text, game = "g1") => (await ask("POST", "/convert", { text, game, plugin: 2 })).json(), state: async (since = 0) => { const lines = []; let v; do { v = (await ask("GET", "/state?since=" + (lines.length ? lines.at(-1).id : since), undefined, page)).json(); lines.push(...v.lines); } while (v.more); return { ...v, lines }; }, act: async (b) => (await ask("POST", "/do", b, page)).status, stop: () => { server.closeAllConnections(); server.close(); } };
      };
      const a = await start();
      const csp = a.html.headers["content-security-policy"], nonce = /'nonce-([^']+)'/.exec(csp)[1];
      check("頁: 印の無い script は動かない", a.html.text.includes(`<script nonce="${nonce}">`) && !/\{\{|<script>|\son\w+=/.test(a.html.text) && csp.includes("frame-ancestors 'none'"), true);
      for (const [name, h] of [["よその Host", { Host: "evil.example" }], ["よその Host(番号は同じ)", { Host: `evil.example:${a.port}` }], ["よその Origin", { Origin: "http://evil.example" }], ["別の番号の Origin", { Origin: "http://127.0.0.1:1" }], ["Origin null", { Origin: "null" }], ["よそのページの画像など", { "Sec-Fetch-Site": "cross-site" }], ["隣の番号のページ", { "Sec-Fetch-Site": "same-site" }]])
        for (const [m, p, b] of [["GET", "/", undefined], ["GET", "/state", undefined], ["POST", "/convert", { text: "そう" }], ["POST", "/hello", {}], ["POST", "/do", { what: "forget" }]]) check(`断る: ${name} ${m} ${p}`, (await a.ask(m, p, b, { ...a.page, ...h })).status, 403);
      check("合い言葉が無ければ断る", [(await a.ask("GET", "/state")).status, (await a.ask("POST", "/do", { what: "probe", value: true })).status, (await a.ask("GET", "/state", undefined, { "X-Token": "x" })).status], [403, 403, 403]);
      check("localhost でもよい", (await a.ask("GET", "/", undefined, { Host: `localhost:${a.port}` })).status, 200);

      check("初めは設定を尋ねる", await a.conv("そうだろう"), { text: "さうだらう", hello: true });
      await a.ask("POST", "/hello", { plugin: 2, game: "g1", title: "試しのゲーム", engine: "KiriKiri", hooks: [["EHQ@1", 1], "x", [3]], names: ["かおり", 5], settings: { preferred: true, online: 0 } });
      check("知らせの後は尋ねない", await a.conv("そうだろう"), { text: "さうだらう" });
      check("自分の変換した文は、送り返されても変えない", [(await a.conv("ずっと待ってた。")).text, (await a.conv("ずつと待つてた。")).text, (await a.conv("「はいろうよ」\n「行こう」")).text, (await a.conv("「はひらうよ」")).text], ["ずつと待つてた。", "ずつと待つてた。", "「はひらうよ」\n「行かう」", "「はひらうよ」"]);
      await a.conv("笑顔だ。");
      const v = await a.state();
      check("頁に出す数", [v.game.title, v.info.engine, v.info.names, v.info.hooks, v.hooks[0].charset, v.counts.all, v.counts.changed, v.counts.own, v.counts.same, v.old], ["試しのゲーム", "KiriKiri", ["かおり"], [["EHQ@1", 1]], "UTF-16", 7, 4, 2, 1, false]);
      check("頁に出す訳", v.lines[0].why.map((m) => v.lines[0].out.substr(m.at, m.len)), ["さう", "だら"]);
      check("頁には設定の中身を出さない", Object.hasOwn(v.lines[0], "opts"), false);
      check("続きだけ", (await a.state(v.lines.at(-1).id)).lines, []);
      await a.ask("POST", "/convert", { text: "そう", game: "g1" });
      check("古い selfbuild.py", (await a.state()).old, true);

      check("設定を変える", [await a.act({ what: "set", key: "kyuji", value: true }), (await a.conv("学校へ行こう")).text], [200, "學校へ行かう"]);
      check("字の種類はゲームごと", [await a.act({ what: "set", key: "charset", value: "unicode" }), (await a.conv("毎日歩く")).text, (await a.conv("毎日歩く", "g2")).text], [200, "每日步く", "毎日歩く"]);
      check("頁に出ていたゲームに付ける(押すまでに別のゲームの文が届いても)", [await a.act({ what: "set", key: "charset", value: "unicode", game: "g1" }), (await a.conv("毎日歩く", "g2")).text], [200, "毎日歩く"]);
      {   // 字の種類の「自動」: 引数が無ければ、フックの文字コードから決める
        const c = createBridge(engine, { ...base, charset: "auto", kyuji: true }, openStore(fs.mkdtempSync(path.join(dir, "auto-")))), say = (game, ...codes) => c.hello({ plugin: 5, game, hooks: codes.map((x) => [x, 1]) }), conv = (game, b = c) => b.convert("毎日歩く。", { game });
        check("自動: フックの知らせの前は Shift-JIS とみる", conv("u"), "毎日歩く。");
        say("u", "EHQ@1", "EHV@1"); say("s", "EDHS@1"); say("m", "EHQ@1", "EHS@1"); say("n");
        check("自動: Unicode・Shift-JIS・混ざったゲーム・行の無いゲーム", ["u", "s", "m", "n"].map((g) => conv(g)), ["每日步く。", "毎日歩く。", "毎日歩く。", "毎日歩く。"]);
        check("自動: 頁に出す物", (c.state.current = "u", [c.view(0).charset, c.view(0).settings.charset]), ["auto", "unicode"]);
        check("自動: 動かし直した後は、知らせの前の文から", conv("u", createBridge(engine, { ...base, charset: "auto", kyuji: true }, openStore(c.store.dir))), "每日步く。");
        check("頁で選んだ物が勝ち、自動に戻せる", [["sjis", "u"], ["auto", "u"], ["unicode", "s"], ["auto", "s"]].map(([value, game]) => (c.act({ what: "set", key: "charset", value, game }), conv(game))), ["毎日歩く。", "每日步く。", "每日步く。", "毎日歩く。"]);
        const all = createBridge(engine, { ...base, charset: "sjis", kyuji: true }); all.hello({ plugin: 5, game: "u", hooks: [["EHQ@1", 1]] });
        check("引数があれば、自動では決めない", conv("u", all), "毎日歩く。");
      }
      check("知らないゲームには付けない", [await a.act({ what: "set", key: "charset", value: "unicode", game: "g9" }), await a.act({ what: "name", name: "しずか", game: "g9" })], [400, 400]);
      for (const b of [{ what: "set", key: "kyuji", value: "x" }, { what: "set", key: "__proto__", value: true }, { what: "constructor" }, { what: "wrong", id: 999 }, { what: "wrong", id: v.lines[0].id, at: 77 }, {}]) check(`頁からのおかしな頼み ${JSON.stringify(b)}`, await a.act(b), 400);
      check("書き残すのは違ふを押した文だけ", fs.existsSync(path.join(dir, "wrong.jsonl")), false);
      await a.act({ what: "set", key: "kyuji", value: false });
      await a.conv("お\\C[1]とこ、そうだろう", "g1");
      const l = (await a.state()).lines.at(-1);
      check("違ふ", await a.act({ what: "wrong", id: l.id, at: l.why[0].at, want: "そう" }), 200);
      check("違ふの控え", JSON.parse(fs.readFileSync(path.join(dir, "wrong.jsonl"), "utf8")), { s: l.out.slice(0, l.why[0].at) + "【" + l.why[0].from + "】" + l.out.slice(l.why[0].at + l.why[0].len), to: l.why[0].to, rules: l.why[0].rules.join("+"), want: "そう", v: engine.version, game: "試しのゲーム" });
      await a.act({ what: "wrong", id: l.id, want: "直した文" });   // 変へ残し: 所を言わずに文ごと
      check("変え残しの控え", JSON.parse(fs.readFileSync(path.join(dir, "wrong.jsonl"), "utf8").trim().split("\n").at(-1)), { s: l.src, to: l.out, rules: "", want: "直した文", v: engine.version, game: "試しのゲーム" });
      await a.conv("思\\C[1]い\\C[0]出した");
      const c = (await a.state()).lines.at(-1);
      await a.act({ what: "wrong", id: c.id, at: c.why[1].at });
      check("制御記号で割れた語の控え", fs.readFileSync(path.join(dir, "wrong.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x).s).at(-1), "【" + c.why[0].from + "】" + c.out.slice(c.why.at(-1).at + c.why.at(-1).len));
      if (process.platform !== "win32") check("控えは自分だけが読める", fs.statSync(path.join(dir, "wrong.jsonl")).mode & 0o077, 0);

      check("名前を足す", [await a.act({ what: "name", name: "しずか" }), (await a.conv("「しずかさん、そうだよ」")).text, (await a.conv("しずかな夜だ。")).text, (await a.conv("「しずかさん、そうだよ」", "g2")).text], [200, "「しずかさん、さうだよ」", "しづかな夜だ。", "「しづかさん、さうだよ」"]);
      await a.conv("しずかと海へ行った。");
      check("いつも残す", [await a.act({ what: "name", name: "しずか", always: true }), (await a.conv("しずかと海へ行った。")).text], [200, "しずかと海へ行つた。"]);
      for (const s of ["【ひまり】\\n「おはよう」", "【フィーナ】\\n「おはよう」", "【いのうえ】\\n「おはよう」", "【いのうえ】\\n「うん」"]) await a.conv(s);
      // 候補は 1 度の返事で少しずつ調べるので、出そろうまで尋ねる(遅い計算機でも同じ結果にする)
      const settled = async () => { let old = null, same = 0, s; for (let i = 0; i < 60 && same < 3; i++) { s = await a.state(); const now = JSON.stringify(s.game.candidates); same = now === old ? same + 1 : 0; old = now; } return s; };
      const g = (await settled()).game;
      check("頁に出す名前と候補(変わらない ひまり は出さず、小さい仮名が大きくなるだけの名前は終わりに)", [g.names, g.candidates], [[{ name: "しずか", always: true, words: ["静か"], common: false }], ["いのうえ", "かおり", "フィーナ"]]);
      const less = async (key, value) => { await a.act({ what: "set", key, value }); return (await settled()).game.candidates; };
      check("候補は、今の設定で変わる名前だけ", [await less("small", true), await less("hira", false), await less("kata", false), await less("small", false), await less("hira", true), await less("kata", true)], [["いのうえ", "かおり"], [], [], [], ["いのうえ", "かおり"], ["いのうえ", "かおり", "フィーナ"]]);
      for (const b of [{ name: "" }, { name: "あ" }, { name: "<b>" }, { name: "な\nお" }, { name: 3 }, { name: "いおり", remove: true }, { name: "さえ", always: true }]) check(`おかしな名前 ${JSON.stringify(b)}`, await a.act({ what: "name", ...b }), 400);

      check("「いつも残す」は、同じ名前を足しても変わらない", [await a.act({ what: "name", name: "しずか" }), (await a.state()).game.names[0].always], [200, true]);
      await a.conv("{思/おも}い出した。");
      const w = (await a.state()).lines.at(-1);
      await a.act({ what: "wrong", id: w.id, at: w.why[0].at });
      check("変えられない {…} から始まる語の控え", JSON.parse(fs.readFileSync(path.join(dir, "wrong.jsonl"), "utf8").trim().split("\n").at(-1)).s, "【思い出し】た。");

      // XUnity.AutoTranslator: 番地に文を入れて送り、返事の全体を訳と見る
      const x = async (p, h) => { const r = await a.ask("GET", p, undefined, h); return [r.status, r.text, r.headers["content-type"]]; }, plain = "text/plain; charset=utf-8";
      check("XUnity", await x("/xunity/" + encodeURIComponent("あの日") + "?from=ja&to=ja-hist&text=" + encodeURIComponent("そうだろう？\n<b>言う</b>{{A}}&+")), [200, "さうだらう？\n<b>言ふ</b>{{A}}&+", plain]);
      check("XUnity: 頁に出る題名", [(await a.state()).game.title, (await a.state()).old], ["あの日", false]);
      check("XUnity: 長い文", (await x("/xunity?text=" + encodeURIComponent("そう".repeat(1000))))[1] === "さう".repeat(1000), true);
      check("XUnity: 文が無い・長すぎる・番地がおかしい", [(await x("/xunity"))[0], (await x("/xunity?text=" + "a".repeat(2001)))[0], (await x("/xunity/%zz?text=a"))[0], (await x("/xunityx?text=a"))[0]], [400, 413, 400, 404]);
      check("XUnity: よそのサイトから", (await x("/xunity?text=a", { "Sec-Fetch-Site": "cross-site" }))[0], 403);
      await a.conv("花。", "g1");

      const now = async (list, id = "g1") => { const out = []; for (const t of list) out.push((await a.conv(t, id)).text); return out; };
      check("試験の字", [await a.act({ what: "probe", value: true }), ...await now(["{思/おも}い出[l]そうだよ、もう少し待ってくれ。", "街の喧噪の中に立っている時とは打って変わって、静かだ……。", "｢もうおそいから､いっしょにかえろう｣"])], [200, PROBE + "[l]{思/おも}", PROBE, PROBE]);
      check("試験の字: 名前の付いた文では、名前を残す", await now(["【かおり】「うん、そうだよ。もう帰ろうか」", "[かおり]「うん、そうだよ。もう帰ろうか」", "かおり\n「うん、そうだよ。もう帰ろうか」", "由岐「うん、そうだよ。もう帰ろうか」"]), ["【かおり】" + PROBE, "[かおり]" + PROBE, "かおり\n" + PROBE, "由岐" + PROBE]);
      const kept = ["ざくろ", "？？？", "由岐＆ざくろ", "クラスメイト（女）", "アナウンサー（テレビ）", "「アレクサンダー」", "「え？」", "……", "セーブしますか？", "タイトルに戻りますか？", "由岐「うん」", "Hello"];
      check("試験の字にしない名前と短い文(ゲームが覚えて、試験の後も残る)", await now(kept), kept);
      await a.ask("POST", "/hello", { plugin: 2, game: "w", hooks: [["EOHV@1", 0]] });
      check("元の文の上に書くフックでは、試験の字も長くしない", await now(["そうだそうだ、そうだったのか。[l]", "HP100/MP20"], "w"), [PROBE.slice(0, 15) + "[l]", "HP100/MP20"]);
      await a.act({ what: "probe", value: false });
      check("元の文の上に書くフックでは、長くなる文を変えない", [(await a.conv("かじになった。", "w")).text, (await a.conv("そうだろう。", "w")).text, (await a.conv("かじになった。", "g2")).text], ["かじになった。", "さうだらう。", "くわじになつた。"]);
      check("深い入れ子の知らせでも止まらない", [(await a.ask("POST", "/hello", { plugin: 2, game: "w", settings: { x: JSON.parse("[".repeat(1000) + "]".repeat(1000)), wait: 2 } })).status, (await a.state()).info.settings], [200, { wait: 2 }]);
      a.stop();

      const b = await start({ ...base, ...known(openStore(dir).settings()) });
      check("起動し直しても、設定とゲームの字の種類が残る", [(await b.conv("毎日そうだ")).text, openStore(dir).settings()], ["毎日さうだ", { kyuji: false, kata: true, hira: true, small: false }]);
      check("名前も残る", (await b.conv("「しずかさん、そうだよ」")).text, "「しずかさん、さうだよ」");
      check("ゲームの字の種類", [(await b.state()).settings.charset, (await b.state()).game.title], ["unicode", "試しのゲーム"]);
      check("前の合い言葉では入れない", (await b.ask("GET", "/state", undefined, a.page)).status, 403);
      b.stop();
      fs.writeFileSync(path.join(dir, "settings.json"), "{");
      const log = console.error; console.error = () => {};
      {
        const x = openStore(dir), y = openStore(dir), names = () => openStore(dir).game("t").names.map((n) => n.name);
        x.game("t"); y.game("t");
        x.changeGame("t", (g) => { g.names.push({ name: "かおり" }); }); y.changeGame("t", (g) => { g.names.push({ name: "あおい" }); });
        check("2 つのサーバーが同じ場所を使っても、名前が消えない", names(), ["かおり", "あおい"]);
        fs.appendFileSync(path.join(dir, "wrong.jsonl"), '{"s":"書きか'); x.addWrong({ s: "次" });
        check("書きかけの行に続けない", JSON.parse(fs.readFileSync(path.join(dir, "wrong.jsonl"), "utf8").trim().split("\n").at(-1)), { s: "次" });
        const bad = path.join(dir, "bad"); fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, "games"), "");   // games がフォルダーでない
        const z = openStore(bad), bridge = createBridge(engine, base, z);
        check("ゲームの設定が読めなくても、変換と頁は動く", [bridge.convert("そうだろう。", { game: "g" }), bridge.view(0).lines.length], ["さうだらう。", 1]);
        let failed = false; try { bridge.act({ what: "name", name: "かおり" }); } catch { failed = true; }
        check("残せなかった名前は、足したように見せない", [failed, bridge.view(0).game.names], [true, []]);
      }
      check("壊れた設定は名前を変えて残す", [openStore(dir).settings(), fs.existsSync(path.join(dir, "settings.json.broken"))], [{}, true]);
      console.error = log;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  if (fails.length) { console.log(`✗ ${fails.length} / ${n} 件が期待と違う:`); for (const f of fails) console.log("  " + f); process.exit(1); }
  console.log(`✓ ${n} 件すべて期待どおり(望みどおりにならない例 ${gaps} 件は --show で表示)`);
})().catch((e) => { console.error(e); process.exit(1); });
