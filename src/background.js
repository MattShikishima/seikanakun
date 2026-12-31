// background.js — kuromoji の初期化 & エンジンのホスト & ツールバー切替
//
// 読み込み順(manifest 参照。Chrome では service-worker.js が同じ順に読み込む): vendor/kuromoji.js → engine/kana,lexicon,dict,convert,context-model,context,kyuji-table,kyuji-model,kyuji,ruby-table,ruby,common-table,names-table,names,lone-table,lone,kata-table,kata,oldwords-table,oldwords,hentai,stretch,bert,sense → modelstore.js → 本ファイル。
// 仮名で書いた語の見分けの重み(engine/sense-model.json・.bin、約 8 MB)は、その設定を使ふ時に初めて読み込む。
// 形態素解析器の辞書(dict/*.dat.gz, 約18MB)は、ブラウザの起動の時と初めの変換の時に読む。しばらく使わないと、ブラウザが背景ごと止め、次の変換でまた読む。
"use strict";

let tokenizer = null;

// 辞書読み込みは非同期。完了するまで変換要求は待たせる。ブラウザの起動と、入れた時・更新した時には、先に読んでおく。
// 背景が起きただけでは読まない: 変換しないサイトの枠(iframe)が、外の頁の名前を尋ねるだけのこともある(mainPage)
let loading = null;
const ready = () => loading || (loading = new Promise((resolve) => {
  try {
    kuromoji
      .builder({ dicPath: browser.runtime.getURL("dict/") })
      .build((err, tok) => {
        if (err) {
          console.error("[正仮名くん] 辞書の読み込みに失敗しました:", err);
          resolve(); // フォールバック(辞書のみ最長一致)で動く
          return;
        }
        tokenizer = tok;
        console.log("[正仮名くん] 形態素解析器の準備完了");
        resolve();
      });
  } catch (e) {
    console.error("[正仮名くん] kuromoji 初期化エラー:", e);
    resolve();
  }
}));

// content.js からの変換要求。tokenizer 準備後に処理する。
//   runs: テキストノードのラン(1語が複数ノードに割れる場合の連結解析用)
//   rt  : ルビ読み(単独文字列)。rtBase はその親文字(漢字)で、読みの歴史的仮名を決めるのに使う(ruby.js)
//   odoriji: 踊り字(繰返し記号)を使うか
//   ligature: 合略仮名を使うか / hentaigana: 変体仮名の書き方("meiji"。使わなければ ""。0.13 までの true は明治風と見る)。どちらも本文のみ。ルビ読みには使わない
//   model: 文脈モデル(context.js)で、辞書に無い語も文脈から直すか(本文のみ)
//   kyuji: 漢字を旧字体にするか(kyuji.js。本文とルビの親文字。ルビの読みに漢字があればそれも)
//   kata: 片仮名を戦前の書き方にするか(kata.js。小書きを大書きに、ラジオ → ラヂオ)
//   oldwords: 戦後に書き換へた語を元に戻すか(oldwords.js。区画 → 区劃、改ざん → 改竄)
//   sense: 同じ読みの語を見分けるか(sense.js。こうえん → こうゑん / かうえん。本文のみ)
//   names: 仮名で書いた名前も変えるか(names.js。ゐのうへ・かをり。本文だけ。ルビは親文字で決まる)
//   common: 辞書より昔の本に合はせるか(ruby.js・common-table.js。ずゐぶん・どぜう。本文とルビの読み)
//   hira: 平仮名を歴史的仮名遣ひにするか(本文とルビの読み。false の時だけ変へない) / small: 小さい仮名を使ふか(とほって。片仮名も)
//   noKyuji: ランごとの「旧字体にしない・片仮名を変えない」印(中国語などの所と、日本語の頁とまだ分からない所。content.js の plain)
// 仮名で書いた語の見分けの重み。設定が入つてゐる時だけ、最初の変換の前に読み込む(読めなければ見分けなしで変換する)。
let senseLoading = null;
function loadSense() {
  if (SK.SENSE_MODEL) return Promise.resolve();
  if (!senseLoading) {
    const get = (name) => fetch(browser.runtime.getURL("src/engine/" + name)).then((r) => { if (!r.ok) throw new Error(name + " " + r.status); return r; });
    senseLoading = Promise.all([get("sense-model.json").then((r) => r.json()), get("sense-model.bin").then((r) => r.arrayBuffer())])
      .then(([meta, buf]) => { SK.senseLoad(meta, buf); })
      .catch((e) => { console.error("[正仮名くん] 語の見分けの重みを読み込めませんでした:", e); senseLoading = null; });
  }
  return senseLoading;
}

// 利用者が取り込んだ大きなモデル(models.html)。見分けの設定が入つてゐて、取り込んである時だけ読み込む。
let big = null, bigLoading = null, bigTurn = 0;      // bigTurn: 取り替へ・取り外しのたびに増やす。読んでゐる途中で外されたら使はない
function loadBig() {
  if (!bigLoading) {
    const mine = bigTurn;
    bigLoading = (async () => {
      const m = await seikanaStore.get();
      if (!m) return;
      await SK.bertWasm(await (await fetch(browser.runtime.getURL("src/engine/bert.wasm"))).arrayBuffer());
      const M = SK.bertModel(SK.modelOpen(await m.blob.arrayBuffer()));
      if (mine === bigTurn) big = M;
    })().catch((e) => { console.error("[正仮名くん] 取り込んだモデルを読み込めませんでした:", e); });
  }
  return bigLoading;
}

// 入れた・更新した時。0.11 までの設定画面は、どれか一つを変へると全部の設定を書いたので、語の見分けには昔の既定(切)が残つてゐる。
// 0.12.0 で既定を入にしたので、一度だけ消して新しい既定に合はせる。
const started = Date.now();
let tellStart;
const start = new Promise((ok) => { tellStart = ok; });
// 休んでゐた背景が起きただけか(storage.session は、拡張機能を更新したり切つたりすると空になる)
const woken = browser.storage.session.get({ awake: false }).then(({ awake }) => { browser.storage.session.set({ awake: true }); return awake; }).catch(() => true);
browser.runtime.onStartup.addListener(() => { tellStart("startup"); ready(); });
browser.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  tellStart(reason);
  // 辞書を読み始めると背景が塞がり、保存が 0.3〜0.6 秒遅れる。その間に開いた頁は「標準」にならないので、先に書く
  if (reason === "install") first().catch((e) => console.error("[正仮名くん] 初めの設定を保存できませんでした:", e)).then(ready); else ready();
  const [a, b] = String(previousVersion || "").split(".").map(Number);
  if (reason === "update" && a === 0 && b < 12) browser.storage.local.remove(["sense", "fallback"]);
});

// 初めて入れた時だけ、書き方を「標準」(presets.js)にして保存する。0.13 までに入れた人の書き方は変へない:
// 設定の画面を使つたことの無い人は何も保存してゐないので、content.js の DEFAULTS の方を「標準」にすると、更新しただけで、見てゐる頁の漢字が旧字体になつてしまふ。
// 更新の時に昔の既定を書く方法では、切つてある間に更新された時に知らせが来ず、書く前に開いた頁にも間に合はない。
const FIRST = { kata: true, kyuji: true, oldwords: true };
async function first() {
  if (Object.keys(await browser.storage.local.get(Object.keys(FIRST))).length) return;      // 前の設定が残つてゐる
  await browser.storage.local.set(FIRST);
  // Firefox は、入れた時に開いてゐる頁にも content.js を入れる。それが先に設定を読んでゐるかもしれない
  for (const t of await browser.tabs.query({})) browser.tabs.sendMessage(t.id, { type: "apply" }).catch(() => {});
}

// 変体仮名の小さいフォント(signfont.js): 明朝の頁の字・太字・ゴシックの頁の字。字として渡すので、頁の CSP に掛からず、web_accessible_resources も要らない
let signs = null;
async function base64(path) {
  const r = await fetch(browser.runtime.getURL(path));
  let s = "";
  for (const b of new Uint8Array(await r.arrayBuffer())) s += String.fromCharCode(b);
  return btoa(s);
}
function signFont() {
  if (!signs) signs = Promise.all([["1 599", "medium", false], ["600 1000", "black"], ["1 599", "semibold", true]].map(async ([weight, name, gothic]) => [weight, await base64(`src/fonts/hentaigana-${name}.woff2`), gothic]))
    .catch((e) => { signs = null; console.error("[正仮名くん] 変体仮名のフォントを読み込めませんでした:", e); return null; });
  return signs;
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === "main") return mainPage(sender.tab);
  if (msg && msg.type === "font") return signFont();
  if (msg && msg.type === "model-changed") { big = null; bigLoading = null; bigTurn++; return Promise.resolve(true); }
  // 読み終はつた頁に後から入つた content.js が、前の版(または切る前)の変換が残つてゐるかどうかを尋ねる
  if (msg && msg.type === "injected") return leftover(msg.loaded);
  // explain: 同じ変換をして、変へた所の訳も返す(explain.js)
  if (msg && (msg.type === "convert" || msg.type === "explain") && Array.isArray(msg.runs)) return sender.frameId > 0 && sender.tab && !msg.big ? inTurn(msg, sender.tab.id + " " + sender.frameId) : answer(msg, sender.frameId > 0);
  // それ以外は他リスナに委ねる(undefined を返す)。ツールバーの切替は popup が担う。
});

// 背景が動き出す前に開いた頁で、更新か、切つて入れ直した時(何の知らせも来ない)なら true。初めて入れた時とブラウザの起動では false
async function leftover(loaded) {
  if (!(loaded < started) || await woken) return false;
  return !/^(install|startup)$/.test(await Promise.race([start, new Promise((ok) => setTimeout(ok, Math.max(0, started + 3000 - Date.now()), ""))]));
}

// 枠(iframe)に入った content.js が、利用者の見ている頁のことを尋ねる(訳を見ているか。名前は、枠から分からない時だけ使う。content.js の mainSite)。
// tab.url を読むには権限が要る(Chrome)ので、その頁の top.js に答えてもらう。答える者のいない頁(拡張機能の入れない頁)では null。
// 拡張機能を入れ直した時は、枠の方に先に入ることがあるので、少し待って尋ね直す
async function mainPage(tab) {
  for (let i = 0; tab && i < 3; i++) {
    const r = await browser.tabs.sendMessage(tab.id, { type: "main" }, { frameId: 0 }).catch(() => undefined);
    if (r) return r;
    await new Promise((ok) => setTimeout(ok, 300));
  }
  return null;
}

// 枠の変換は途中で休む(answer の each)ので、同じ枠の中では、頼まれた順に答える。でないと、語の切れ端までしか見ていない古い答え(きょ → きよ)が、
// 後から来て、書き足した後の答え(きょう → けふ)を消してしまう。大きいモデルの見直し(big)は、content.js が今の字を確かめてから書くので、待たせない
const LAST = new Map();
function inTurn(msg, key) {
  const t0 = Date.now(), mine = (LAST.get(key) || Promise.resolve()).then(() => answer(msg, true, t0)), end = mine.catch(() => {});
  LAST.set(key, end);
  end.then(() => { if (LAST.get(key) === end) LAST.delete(key); });
  return mine;
}

async function answer(msg, framed, t0 = Date.now()) {
  const explain = msg.type === "explain", run = explain ? SK.explainRun : SK.convertRun;
  const od = !!msg.odoriji;
  const fb = true; // 仮名書き和語の補正(SK.FALLBACK)はいつも使ふ
  const style = { ligature: !!msg.ligature, hentaigana: SK.hentaiStyle(msg.hentaigana), model: !!msg.model, kyuji: !!msg.kyuji, kata: !!msg.kata, oldwords: !!msg.oldwords, sense: !!msg.sense, common: !!msg.common, names: !!msg.names, hira: msg.hira !== false, small: !!msg.small };
  const rtStyle = { kyuji: !!msg.kyuji, kata: !!msg.kata, common: !!msg.common, hira: style.hira, small: style.small };
  const plain = Object.assign({}, style, { kyuji: false, kata: false, oldwords: false });
  const skip = Array.isArray(msg.noKyuji) ? msg.noKyuji : [];
  // 1 つのランで失敗しても、ほかのランは変換する(失敗したランは元のまま)
  const safe = (f, back) => { try { return f(); } catch (e) { console.error("[正仮名くん] 変換できない所がありました:", e); return back; } };
  const wait = [], one = (strings, i) => { const w = SK.SENSE_WAIT, r = safe(() => run(strings, tokenizer, od, fb, skip[i] ? plain : style), explain ? { out: strings, marks: [] } : strings); if (SK.SENSE_WAIT > w) wait.push(i); return r; };
  // 枠(iframe)の長い頁が、利用者の見ている頁を待たせないように、枠の変換は 30 ミリ秒ごとに手を休め、間に来ている変換を先に通す(枠の方が先に頼むことが多い)。
  // 15 秒を過ぎたら休まない: Firefox は最後の知らせから 30 秒で背景を止めるが、続けて計算している間は止められない
  const each = async (list, f) => {
    const r = [];
    let t = Date.now();
    for (let i = 0; i < list.length; i++) {
      if (framed && Date.now() - t > 30 && t - t0 < 15000) { await new Promise((ok) => setTimeout(ok)); t = Date.now(); }
      r.push(f(list[i], i));
    }
    return r;
  };
  await ready();
  if (!style.hira) style.sense = false;                                        // 平仮名を変へない時は、見分けの重み(8 MB)も要らない
  if (style.sense) await Promise.all([loadSense(), loadBig()]);
  if (style.sense && big) {
    // 大きいモデルは 1 か所に数十ミリ秒かかる。初めの変換では計算済みの所だけに使ひ、まだの所があるランの番号を wait で返す。
    // content.js が、そのランだけを少しづつ big: true で送り直す。その時は、尋ねる所を集めて 1 つづつ計算し、間にほかの頁の変換を通す。
    const M = big; style.sense = plain.sense = { big: M, bigMode: "scan" };
    if (msg.big) {
      const ask = SK.SENSE_ASK = [];
      msg.runs.forEach(one); SK.SENSE_ASK = null; wait.length = 0;
      // Firefox は、最後の知らせから 30 秒で背景を止める。その前に一度返し、続きは送り直してもらふ(計算した所は M が覚えてゐる)
      const until = Math.max(t0 + 15000, Date.now() + 2000);
      for (let i = 0; i < ask.length; i++) {
        if (i && Date.now() > until) return { more: true };
        safe(() => M.ask(...ask[i])); await new Promise((ok) => setTimeout(ok));
      }
    }
  }
  return {
    runs: await each(msg.runs, one), wait,
    rt: await each(msg.rt || [], (s, i) => safe(() => SK.convertRuby((msg.rtBase || [])[i] || "", s, tokenizer, od, fb, rtStyle), s))
  };
}
