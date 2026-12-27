#!/usr/bin/env node
// server.cjs — LunaTranslator の埋め込み翻訳から使う、変換だけの小さなサーバー(試験中)。使い方は luna/README.md。
//
//   node luna/server.cjs [--port N] [--unicode] [--kyuji --oldwords --common --odoriji] [--no-sense --no-names --no-kata --no-model] [--data DIR | --no-save] [--idle 分]
//
//   POST /convert  {"text": "…", "game"?, "plugin"?} → {"text": "…", "hello"?}   selfbuild.py から。hello: 設定を知らせてほしい
//   POST /hello    LunaTranslator の設定とゲームの知らせ(selfbuild.py の report)
//   GET  /xunity[/題名]?text=…   XUnity.AutoTranslator(Unity)から。返事は変換した文だけ
//   GET  /         ブラウザには頁(page.html)、ほかには版数と設定
//   GET  /state, POST /do   頁からだけ(合い言葉が要る)
//
//   127.0.0.1 だけで待ち受けるので、ほかの機器からは使えない。よそのサイトのページからの要求も断る(foreign)。
//   文はどこにも送らない。最近の文はメモリーにだけ置き、書き残すのは「違ふ」「変へ残し」で控えた文と、頁で決めた設定・名前だけ(store.cjs)。
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { load, ROOT } = require("./engine.cjs");
const { convertLine, nameFinder, parse, LUNA_MARKS } = require("./convert-line.cjs");
const { openStore, defaultDir, NAME } = require("./store.cjs");
const { advice, hookKind } = require("./advice.cjs");

const PORT = 17871;            // selfbuild.py の URL と合わせる
const MAX_BODY = 64 * 1024;
// 同じ記号が続く文は遅く、2000 字で 0.6 秒ほどかかる。これより長いと selfbuild.py の待つ時間(1 秒)に間に合わない。
// LunaTranslator が埋め込むのは 1000 バイトまでなので、これで足りる
const MAX_CHARS = 2000;
const KEEP_LINES = 1000, SHOW_LINES = 200;   // 覚えておく文と、頁に出す文。頁で控えを書いている間に進んだ文が 200 を超えても、控えられるように
const PER_VIEW = 20, VIEW_MS = 40;   // 頁への 1 度の返事に入れる文の数と時間。訳を調べる間もゲームの文は待つので、小分けにする
const KEEP_OUTPUTS = 5000;     // 自分の変換した文を覚えておく数
const MAX_NAMES = 200;         // 1 つのゲームの名前の数
const KANA_NAME = /^[ぁ-ゖァ-ヺー]{2,10}$/;

// 既定は拡張機能の書き方「仮名だけ」(src/content.js の DEFAULTS)と同じ。ずれると test.cjs が失敗する。「標準」にしないのは、
// Shift-JIS のゲームでは旧字体 373 字のうち 62 字が出せず新字体と混ざり、ルビを漢字と組にして別に持つゲーム(BGI)では、旧字体にした字のルビが消えるため。
// 合略仮名(ligature)と変体仮名(hentaigana)は、字の種類と同じく、頁でゲームごとに選ぶ(PER_GAME)。UTF-16 で 2 つに分かれる字で、出ないゲームが多いため。
const DEFAULTS = { odoriji: false, model: true, kyuji: false, kata: true, oldwords: false, sense: true, common: false, names: true };

// 試験の字: 甲 の後ろに歴史的仮名遣いの仮名、乙 に Shift-JIS にある旧字体、丙 に Shift-JIS に無い旧字体。丁 が見えれば終わりまで出ている
const PROBE = "甲ゐゑヰヱヂヅ　乙學國澤　丙步每歷　丁";
// 変体仮名と合略仮名が出るかを見る試験の字。戊 に変体仮名(は に し か)、己 に濁る変体仮名(ば が。濁点は別の字 U+3099)、庚 に より、辛 に こと の合略仮名。
// 変体仮名と 𛄣 は UTF-16 で 2 つに分かれる字で、1 つずつ描くエンジンでは化ける。止まるゲームもあるかもしれないので、上の行には混ぜない
const PROBE_SIGNS = "戊\u{1B09E}\u{1B08C}\u{1B048}\u{1B01A}　己\u{1B09E}\u3099\u{1B01A}\u3099　庚ゟ　辛\u{1B123}　丁";
// 試験の字にするのは、せりふか地の文と分かる長さの文だけ。出した文はゲームの側のフックがゲームを終えるまで覚えるので、
// 何度も出て来る名前(ざくろ・クラスメイト（女）)や短い文(「え？」・セーブしますか？)まで替えると、試験を止めた後もそこに試験の字が出続ける。
// 句読点のある文は 12 字から、無い文(選択肢や題かもしれない)は 30 字から。名前の付いた文では、名前を数えず、替えもしない
const SENTENCE = /[。、，．！？!?…‥―─—]|\.{3}/, SENTENCE_LEN = 12, PLAIN_LEN = 30;
const SPOKEN = /^[^「『（(。、！？…\n]{1,16}(?:\r?\n|\\n)?(?=[「『（(])/;

function parseArgs(args) {
  const opts = { ...DEFAULTS, charset: "sjis" }, given = {};
  let port = PORT, data = defaultDir(), idle = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i], m = /^--(no-)?([a-z]+)$/.exec(a);
    if (a === "--port") {
      port = Number(args[++i]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port には 0〜65535 の数を付けてください");
    } else if (a === "--data") {
      data = args[++i];
      if (!data) throw new Error("--data にはフォルダーを付けてください");
      data = path.resolve(data);
    } else if (a === "--idle") {
      idle = Number(args[++i]);
      if (!(idle > 0)) throw new Error("--idle には分の数を付けてください");
    } else if (a === "--no-save") data = null;
    else if (a === "--unicode") given.charset = "unicode";
    else if (m && Object.hasOwn(DEFAULTS, m[2])) given[m[2]] = !m[1];
    else throw new Error(`知らない引数です: ${a}`);
  }
  return { opts: { ...opts, ...given }, given, port, data, idle };
}

// 頁で変えて残した設定のうち、知っているものだけ
function known(saved) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === "boolean") out[k] = saved[k];
  if (saved.charset === "sjis" || saved.charset === "unicode") out.charset = saved.charset;
  return out;
}

// 訳の札に出す規則の名前は、拡張機能(explain.js)の表を使う
function ruleNames() {
  const m = /const RULES = (\{[^]*?\n  \});/.exec(fs.readFileSync(path.join(ROOT, "src/explain.js"), "utf8"));
  return m ? new Function("return " + m[1])() : {};
}

// ---- 変換と、その記録 --------------------------------------------------------------------
function createBridge(engine, opts, store = openStore(null)) {
  // ゲームごとの設定と、その値。charset の決まっていないゲームでは、引数か settings.json の値を使う
  const PER_GAME = { charset: ["sjis", "unicode"], ligature: [false, true], hentaigana: ["", ...Object.keys(engine.SK.HENTAI)] };
  const state = {
    opts: { ...opts }, probe: "",      // probe: 出している試験の字("" = 出さない / "main" / "signs")
    current: "", next: 1, lines: [], infos: new Map(), counts: new Map(), old: false, last: 0,
    labels: new Map(),   // ゲームごとの、名札にあった名前と回数。頁で名前の候補に出すだけで、変換には使わない
    outputs: new Map()   // 自分の変換した文。ゲームが履歴などで送り返して来た時に、もう一度変換しない
  };
  const count = (id) => { if (!state.counts.has(id)) state.counts.set(id, { all: 0, changed: 0, same: 0, own: 0, failed: 0, slowest: 0 }); return state.counts.get(id); };
  const optsFor = (id) => { const g = store.game(id); return { ligature: false, hentaigana: "", ...state.opts, ...Object.fromEntries(Object.keys(PER_GAME).filter((k) => PER_GAME[k].includes(g[k])).map((k) => [k, g[k]])), nameList: g.names }; };

  // 履歴では、行ごとに送られたり、名札が付いたり、括弧・記号・折り返しが変わったりする。本文だけを、行と閉じ括弧で分けて覚える
  // 変体仮名は元の仮名に戻してくらべる。変体仮名のある文は、こちらの書いた文と決まっている(サーバーを起動し直して、覚えた文が消えていても)
  const OURS = /[\u{1B000}-\u{1B12F}]/u, plain = engine.SK.hentaiPlain;
  const bare = (s) => parse(plain(s)).map((it) => (it.type === "text" ? it.raw : it.type === "context" ? it.base : "")).join("").replace(/[\s　「」『』（）]/g, "");
  const split = (s) => s.split(/(\r\n?|\n|\\n(?![A-Za-z[])|<br\s*\/?>|\[(?:r|lr|br|n|p)\])|(?<=[」』）])/i).filter(Boolean), pieces = (s) => split(s).filter((x) => bare(x));
  // 名札(由岐「…」・由岐：…)は、付いて来る時も来ない時もある。漢字の名札は本文と見分けられないので、外した形も覚えて、くらべる
  const unnamed = (s) => s.replace(/^[^「『（(。、！？!?…\n：:]{1,16}(?:[：:][ 　]*|(?=[「『]))/, "");
  // ルビの読みだけが変わった文は、本文が元の文と同じなので、読みも入れて覚える(もう一度変換すると、読みが崩れることがある)
  const read = (s) => "\n" + parse(s).map((it) => it.raw).join("");
  const remember = (src, out) => {
    const a = pieces(src), b = pieces(out);
    const keys = [[src, out], ...(a.length === b.length ? b.map((x, i) => [a[i], x]) : [])].filter(([x, y]) => x !== y).flatMap(([x, y]) =>
      (bare(x) === bare(y) ? [read(y)] : [bare(y), ...(bare(unnamed(x)) === bare(unnamed(y)) ? [] : [bare(unnamed(y))])]));      // そう言った「花だ」 では、花だ は変わっていない
    for (const k of new Set(keys)) {
      if (k.length < 2) continue;
      state.outputs.delete(k); state.outputs.set(k, true);
    }
    while (state.outputs.size > KEEP_OUTPUTS) state.outputs.delete(state.outputs.keys().next().value);
  };
  // 自分の変換した文なら、変えなくてよい文(覚えた行と新しい行が混じっていれば、新しい行だけを変えた文。変体仮名のある行も、覚えた行と同じに見る)。そうでなければ null。
  // 設定や名前を変えても忘れない(元の今の仮名遣いの文は、新しい設定で変わる。覚えているのは変えた後の文だけ)
  const own = (s, o) => {
    const known = (x) => state.outputs.has(bare(x)) || state.outputs.has(bare(unnamed(x))) || state.outputs.has(read(x)), mine = (x) => OURS.test(x) || known(x), all = split(s);
    if (known(s) || (OURS.test(s) && all.filter((x) => bare(x)).length < 2)) return s;
    return all.some(mine) ? all.map((x) => (mine(x) ? x : convertLine(x, engine, o))).join("") : null;
  };

  function noteLabels(text, id) {
    if (!state.labels.has(id)) state.labels.set(id, new Map());
    const seen = state.labels.get(id);
    for (const it of parse(text)) {
      const m = it.type === "label" && /[ぁ-ゖァ-ヺー]{2,10}(?=[^ぁ-ゖァ-ヺー]*$)/.exec(it.raw);
      if (m && KANA_NAME.test(it.raw.replace(/^[^ぁ-ゖァ-ヺー一-鿿]+|[^ぁ-ゖァ-ヺー一-鿿]+$/g, "")) && (seen.has(m[0]) || seen.size < 300)) seen.set(m[0], (seen.get(m[0]) || 0) + 1);
    }
  }
  function candidates(id) {
    const have = new Set(store.game(id).names.map((n) => n.name)), info = state.infos.get(id), seen = state.labels.get(id) || new Map();
    const fromLuna = (info ? info.names : []).flatMap((n) => n.split(/[ 　・＝]/));
    return [...new Set([...[...seen].sort((a, b) => b[1] - a[1]).map(([n]) => n), ...fromLuna])].filter((n) => KANA_NAME.test(n) && !have.has(n)).slice(0, 40);
  }

  // 元の文の上に書くフックでは、バイト数が増えるとゲームのほかの所を壊す(かじ → くわじ)
  const BYTES = { "UTF-16": (s) => s.length * 2, "UTF-32": (s) => [...s].length * 4, "UTF-8": (s) => Buffer.byteLength(s) };
  const sjisBytes = (s) => [...s].reduce((n, c) => n + (/[\x00-\x7f｡-ﾟ]/.test(c) ? 1 : 2), 0);
  const tooLong = (from, to, id) => {
    const info = state.infos.get(id);
    return !!info && info.hooks.some(([code]) => { const k = hookKind(code, info.engine), size = BYTES[k.charset] || sjisBytes; return k.overwrite && size(to) > size(from); });
  };
  // 文の頭の名前([かおり]・【かおり】・\n<かおり>・由岐「…」)と、その後ろの本文
  function speech(text) {
    let head = "";
    for (const it of parse(text)) { if (it.type !== "label" && !(head && it.type === "break")) break; head += it.raw; }
    return head || (SPOKEN.exec(text) || [""])[0];
  }
  // その文に出す試験の字。替えない文なら null
  function probeLine(text, id) {
    const head = speech(text), body = text.slice(head.length), said = bare(body).normalize("NFKC").replace(/[^ぁ-ゖァ-ヺー一-鿿㐀-䶿々]/g, "").length;
    if (said < (SENTENCE.test(body.normalize("NFKC")) || SENTENCE.test(body) ? SENTENCE_LEN : PLAIN_LEN)) return null;
    const marks = LUNA_MARKS.flatMap((re) => body.match(re) || []).join("");
    let p = state.probe === "signs" ? PROBE_SIGNS : PROBE;
    while (p && tooLong(text, head + p + marks, id)) p = [...p].slice(0, -1).join("");      // 2 つに分かれる字を割らない
    return head + p + marks;
  }

  function convert(text, { game = "", title = "", plugin } = {}) {
    if (title && !store.game(game).title) store.game(game).title = title;
    const c = count(game), t0 = process.hrtime.bigint();
    state.last = Date.now(); state.old = plugin === undefined;
    if (game) state.current = game;
    let o = optsFor(game), out, kind;
    if (plugin && !state.infos.has(game)) o = { ...o, hentaigana: "" };      // フックの種類がまだ分からない(始めの一文)。元の文の上に書くフックなら、長い文は書けない
    try {
      if (state.probe && (out = probeLine(text, game)) !== null) kind = "probe";
      else if ((out = own(text, o)) === text) kind = "own";
      else {
        out = out === null ? convertLine(text, engine, o) : out; kind = out === text ? "same" : "changed";
        if (kind === "changed" && o.hentaigana && tooLong(text, out, game)) { o = { ...o, hentaigana: "" }; out = own(text, o) ?? convertLine(text, engine, o); kind = out === text ? "same" : "changed"; }      // 変体仮名だけをあきらめる
        if (kind === "changed" && tooLong(text, out, game)) { out = text; kind = "long"; }
        if (kind === "changed") remember(text, out);
      }
    } catch (e) { out = null; kind = "failed"; console.error("[正仮名くん] 変換に失敗しました:", e); }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (kind === "same" || kind === "changed") noteLabels(text, game);
    c.all++; if (Object.hasOwn(c, kind)) c[kind]++; c.slowest = Math.max(c.slowest, ms);
    state.lines.push({ id: state.next++, game, src: text, out: out === null ? text : out, kind, ms: Math.round(ms * 10) / 10, opts: o });
    if (state.lines.length > KEEP_LINES) state.lines.shift();
    return out;
  }

  // 頁に出す時に初めて、変えた所の訳を調べる。opts: その文を変えた時の設定
  function explained(l) {
    if (l.why) return l;
    l.why = [];
    if (l.kind === "changed") {
      const why = [];
      if (convertLine(l.src, engine, l.opts, why) === l.out) l.why = why.map(({ at, len, from, to, rules, base, p, word }) => ({ at, len, from, to, rules, base, p, word }));
    }
    return l;
  }

  function hello(info) {
    const text = (v, n = 300) => (typeof v === "string" ? v.slice(0, n) : "");
    const clean = {
      plugin: Number(info.plugin) || 0, game: text(info.game), title: text(info.title), engine: text(info.engine, 80), luna: text(info.luna, 40),
      hooks: (Array.isArray(info.hooks) ? info.hooks : []).slice(0, 50).filter((h) => Array.isArray(h) && typeof h[0] === "string").map((h) => [h[0].slice(0, 300), Number(h[1]) || 0]),
      names: (Array.isArray(info.names) ? info.names : []).slice(0, 300).filter((n) => typeof n === "string" && n.length <= 30),
      settings: Object.fromEntries(Object.entries(info.settings && typeof info.settings === "object" ? info.settings : {}).filter(([, v]) => ["boolean", "number", "string"].includes(typeof v)))
    };
    state.infos.set(clean.game, clean);
    if (clean.game) state.current = clean.game;
    if (clean.title) store.game(clean.game).title = clean.title;
  }

  function view(since) {
    const id = state.current, info = state.infos.get(id) || null, g = store.game(id), lines = [], t0 = Date.now(), fresh = state.lines.slice(-SHOW_LINES).filter((l) => l.id > since);
    while (lines.length < fresh.length && lines.length < PER_VIEW && (!lines.length || Date.now() - t0 < VIEW_MS)) { const { opts: _, ...l } = explained(fresh[lines.length]); lines.push(l); }
    return {
      settings: optsFor(id), probe: state.probe, last: state.last, old: state.old, saves: !!store.dir,
      game: { id, title: g.title, names: g.names.map((n) => ({ ...n, words: finder().words(n.name), common: finder().common(n.name) })), candidates: candidates(id) }, info,
      advice: advice(info, optsFor(id)), hooks: info ? info.hooks.map(([code, role]) => ({ code, role, ...hookKind(code, info.engine) })) : [],
      counts: count(id), lines, more: lines.length < fresh.length
    };
  }

  const finder = () => nameFinder(engine);
  // 頁に出ているゲーム。押すまでの間に、別のゲームの文が届いていることがある。知らないゲームなら null
  const shown = (game) => (game === undefined ? state.current : state.counts.has(game) ? game : null);
  const actions = {
    // 名前を足す・直す(always: 語と紛れる所でも名前と見る)・外す
    name({ name, always, remove, game }) {
      const id = shown(game);
      if (id === null || typeof name !== "string" || !NAME.test(name)) return false;
      if (always && finder().common(name)) return false;
      return store.changeGame(id, (g) => {
        const i = g.names.findIndex((n) => n.name === name);
        if (remove) { if (i < 0) return false; g.names.splice(i, 1); }
        else if (i >= 0) { if (typeof always === "boolean") g.names[i].always = always; }
        else if (g.names.length < MAX_NAMES) g.names.push({ name, always: !!always });
        else return false;
      });
    },
    set({ key, value, game }) {
      if (Object.hasOwn(PER_GAME, key)) {   // 字の種類と、出る字は、ゲームで決まる
        const id = shown(game);
        return !!id && PER_GAME[key].includes(value) && store.changeGame(id, (g) => { g[key] = value; });
      } else if (Object.hasOwn(DEFAULTS, key) && typeof value === "boolean") {
        store.saveSettings({ ...known(store.settings()), [key]: value });
        state.opts[key] = value;
      } else return false;
      return true;
    },
    probe({ value }) { state.probe = value === "signs" ? "signs" : value ? "main" : ""; return true; },
    wrong({ id, at, want }) {
      const l = state.lines.find((x) => x.id === id), m = l && explained(l).why.find((x) => x.at === at);
      if (!l || (at !== undefined && !m)) return false;
      // 拡張機能の控え(explain.js の note)と同じ形
      const parts = m ? l.why.filter((x) => x.word === m.word) : [], end = m && parts.at(-1);   // 制御記号で割れた語(思\C[1]い)は、記号を除いて 1 つにする
      // {思/おも}い出し は 思い出し で 1 語。変えられない {…} から始まる語なら、そこから置き換える
      const inside = m && parts.reduce((n, x) => n + plain(l.out.substr(x.at, x.len)).length, 0) < m.to.length && /[{[][^\]}]+[\]}]$/.exec(l.out.slice(0, parts[0].at)), from = m ? parts[0].at - (inside ? inside[0].length : 0) : 0;
      const s = m ? l.out.slice(0, from) + "【" + m.from + "】" + l.out.slice(end.at + end.len) : l.src;
      store.addWrong({ s: plain(s), to: plain(m ? m.to : l.out), rules: m ? m.rules.join("+") : "", want: typeof want === "string" ? plain(want).slice(0, 2 * MAX_CHARS) : "", v: engine.version, game: store.game(l.game).title });
      return true;
    },
    forget() { state.lines.length = 0; return true; }
  };
  return { convert, hello, view, act: (body) => (Object.hasOwn(actions, body.what) ? actions[body.what](body) : false), state, store };
}

// ---- HTTP ------------------------------------------------------------------------------
function createServer(engine, opts, { store } = {}) {
  const bridge = createBridge(engine, opts, store), token = crypto.randomBytes(18).toString("base64url");
  const pluginVersion = Number((/^VERSION = (\d+)$/m.exec(fs.readFileSync(path.join(__dirname, "selfbuild.py"), "utf8")) || [])[1]);
  const page = fs.readFileSync(path.join(__dirname, "page.html"), "utf8");
  const facts = { version: engine.version, probe: PROBE, signs: PROBE_SIGNS, plugin: pluginVersion, rules: ruleNames(), token, data: bridge.store.dir };

  // maxHeaderSize: /xunity は文を番地に入れて送る(仮名 1 字が 9 バイト)
  const server = http.createServer({ maxHeaderSize: MAX_BODY }, (req, res) => {
    const send = (status, body, type = "application/json; charset=utf-8", more = {}) => {
      const buf = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
      res.writeHead(status, { "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...more });
      res.end(buf);
    };
    const url = req.url.split("?")[0], key = req.method + " " + url;
    if (foreign(req, server)) return send(403, { error: "forbidden" });
    const secret = () => { const t = Buffer.from(String(req.headers["x-token"] || "")), u = Buffer.from(token); return t.length === u.length && crypto.timingSafeEqual(t, u); };

    if (key === "GET /") {
      if (!/text\/html/.test(req.headers.accept || "")) return send(200, { name: "seikanakun", version: engine.version, settings: bridge.state.opts });
      const nonce = crypto.randomBytes(12).toString("base64");
      return send(200, page.replaceAll("{{nonce}}", nonce).replace("{{facts}}", () => JSON.stringify(facts).replace(/</g, "\\u003c")), "text/html; charset=utf-8", {
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin"
      });
    }
    if (key === "GET /state") {
      if (!secret()) return send(403, { error: "reload" });
      try { return send(200, bridge.view(Number(new URL(req.url, "http://x").searchParams.get("since")) || 0)); }
      catch (e) { console.error("[正仮名くん]", e); return send(500, { error: "failed" }); }
    }
    if (req.method === "GET" && /^\/xunity(?:\/|$)/.test(url)) {
      let title = "", text = null;
      try { title = decodeURIComponent(url.slice(8)).slice(0, 100); text = new URL(req.url, "http://x").searchParams.get("text"); } catch { /* 下で 400 */ }
      if (text === null) return send(400, "?text=", "text/plain; charset=utf-8");
      if (text.length > MAX_CHARS) return send(413, "too long", "text/plain; charset=utf-8");
      const out = bridge.convert(text, { game: "xunity/" + title, title, plugin: 0 });
      return out === null ? send(500, "conversion failed", "text/plain; charset=utf-8") : send(200, out, "text/plain; charset=utf-8");
    }
    if (key !== "POST /convert" && key !== "POST /hello" && key !== "POST /do") return send(404, { error: "not found" });

    const chunks = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on("end", () => {
      if (size > MAX_BODY) return send(413, { error: "too large" });
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* 下で 400 */ }
      if (!body || typeof body !== "object") return send(400, { error: "expected JSON" });
      try {
        if (url === "/hello") { bridge.hello(body); return send(200, {}); }
        if (url === "/do") return secret() ? (bridge.act(body) ? send(200, {}) : send(400, { error: "bad request" })) : send(403, { error: "reload" });
        const { text } = body, game = typeof body.game === "string" ? body.game.slice(0, 300) : "";
        if (typeof text !== "string") return send(400, { error: 'expected {"text": "..."}' });
        if (text.length > MAX_CHARS) return send(413, { error: "too long" });
        const out = bridge.convert(text, { game, plugin: body.plugin });
        if (out === null) return send(500, { error: "conversion failed" });
        send(200, body.plugin !== undefined && !bridge.state.infos.has(game) ? { text: out, hello: true } : { text: out });
      } catch (e) { console.error("[正仮名くん]", e); send(500, { error: "failed" }); }
    });
  });
  server.bridge = bridge;
  return server;
}

// よそのサイトから: 名前を 127.0.0.1 に向けたサイト(DNS rebinding)は Host で、ふつうのサイトのページは Origin と Sec-Fetch-Site で分かる
function foreign(req, server) {
  const address = server.address(), port = address && address.port, host = req.headers.host, origin = req.headers.origin, site = req.headers["sec-fetch-site"];
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}` && !(port === 80 && (host === "127.0.0.1" || host === "localhost"))) return true;
  return (origin !== undefined && origin !== `http://${host}`) || (site !== undefined && site !== "same-origin" && site !== "none");
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
  // 端末を閉じると、書いた知らせが 2 度目に例外になってサーバーが落ちる
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {});
  const { port, given } = args, store = openStore(args.data), opts = { ...args.opts, ...known(store.settings()), ...given };
  const engine = await load({ sense: true });
  nameFinder(engine).prepare();   // 1 秒ほどかかるので、ゲームの文が来る前に済ませる
  convertLine("準備の変換をしている。", engine, opts);   // 表の展開を先に済ませ、最初の文を待たせない
  const server = createServer(engine, opts, { store });
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `ポート ${port} は使われています。もう動いているか、--port で別の番号にしてください(selfbuild.py の URL も合わせる。luna/start.sh --port なら自動で合う)` : String(e));
    process.exit(1);
  });
  if (args.idle) {   // selfbuild.py が始めた時。何も頼まれなくなったら終わる(頁を開いている間は頼まれ続ける)
    let last = Date.now();
    server.on("request", () => { last = Date.now(); });
    setInterval(() => { if (Date.now() - last > args.idle * 60000) process.exit(0); }, Math.min(30000, args.idle * 20000));
  }
  server.listen(port, "127.0.0.1", () => {
    const on = Object.keys(DEFAULTS).filter((k) => opts[k]).join("・");
    console.log(`正仮名くん ${engine.version} http://127.0.0.1:${server.address().port}/  設定: ${on} / 文字: ${opts.charset}` + (process.env.SEIKANAKUN_START ? "" : "  (終わる時は Ctrl+C)"));
    console.log("ブラウザで上の番地を開くと、つながり具合・設定・最近の文が見られます。");
  });
}

if (require.main === module) main().catch((e) => { console.error("起動できませんでした:", e); process.exit(1); });

module.exports = { createServer, createBridge, parseArgs, known, ruleNames, DEFAULTS, PROBE, PROBE_SIGNS };
