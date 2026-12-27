// advice.cjs — LunaTranslator の設定とフックの符号から、うまくいかない訳を頁で知らせる。
"use strict";

// フックの符号(LunaHook の hookcode.cpp): E = 組み込み、D = Shift-JIS に無い字を代わりの符号で送る、O = 元の文の上に書く。
// H(か B)の次の字が文字コード: M・Q・W = UTF-16、V・C = UTF-8、U・I = UTF-32、ほかは Shift-JIS など
// 後ろに 65001# があれば UTF-8。Artemis・Debonosu は、動き出してから UTF-8 と見分けるので、符号からは分からない
function hookKind(code, engine = "") {
  const m = /^E(X|D?S?[NO]?)[HB]([A-Z])X?F?N?(?:(\d+)#)?/.exec(code);
  if (!m) return { charset: "", dynamic: false, overwrite: false };
  const charset = /[MQW]/.test(m[2]) ? "UTF-16" : /[VC]/.test(m[2]) ? "UTF-8" : /[UI]/.test(m[2]) ? "UTF-32" : m[3] === "65001" ? "UTF-8" : /^(?:Artemis|Debonosu)$/.test(engine) ? "Shift-JIS か UTF-8" : "Shift-JIS";
  return { charset, dynamic: m[1].includes("D"), overwrite: m[1].includes("O") };
}

// → [{ level: "bad" | "note", text, fix }]。読めなかった設定(undefined・null)については何も言わない
function advice(info, opts) {
  const out = [], say = (level, text, fix = "") => out.push({ level, text, fix });
  if (!info) return out;
  const s = info.settings, kinds = info.hooks.map(([c]) => hookKind(c, info.engine)), sjis = kinds.some((k) => k.charset === "Shift-JIS");
  if (!info.game) say("note", "ゲームがまだつながつてゐません。", "ゲームを起動し、LunaTranslator の「ゲームを選択」でつないでください。");
  else if (!info.hooks.length) say("bad", "このゲームでは、まだ「組み込み」がオンになつてゐません。", "「テキストを選択」の画面で、せりふや地の文の行の「組み込み」をオンにしてください。欄が無いゲームでは使へません。");
  if (s.preferred === false) say("bad", "カスタム翻訳が「優先」になつてゐません。ほかの翻訳の訳がゲームに出たり、別の文と取り違へたりすることがあります。", "翻訳設定 → その他 → カスタム翻訳 で「優先に設定」を選んでください。");
  if (s.autorun === false) say("bad", "LunaTranslator の自動翻訳が止まつてゐます。", "ツールバーの「オートモード」をオンにしてください。ボタンが無ければ、表示設定 → ツールボタン で出せます。");
  if (s.normalize === true) say("bad", "「！？」や「……」が「!?」や「......」に変はります。", "テキスト処理 → Unicode正規化 をオフにしてください。");
  if (s.displaymode > 0) say("bad", "組み込み翻訳の表示モードが「翻訳」ではありません。", "組み込み翻訳の設定で、表示モードを「翻訳」にしてください。");
  if (s.cleartext === true) say("bad", "ゲームの文が消える設定です。", "組み込み翻訳の設定で「ゲーム内のテキストをクリア」をオフにしてください。");
  if (s.kanji === true) say("bad", "旧字体と新字体が入り混じります。", "組み込み翻訳の設定で「漢字を繁体字/日本漢字に変換」をオフにしてください。");
  if (s.limit === true) say("bad", "行が途中で切られます。", "組み込み翻訳の設定で「1行あたりの文字数を制限」をオフにしてください。");
  if (typeof s.wait === "number" && s.wait < 1.5) say("bad", "翻訳待ち時間が短く、間に合はないことがあります。", "組み込み翻訳の設定で、翻訳待ち時間を 1.5 秒より長くしてください。");
  if (kinds.some((k) => k.overwrite)) say("note", "このゲームでは、変へた文の最後の字が消えることがあります。", "LunaTranslator の書き戻し方のためで、こちらでは直せません。元より長くなる文（かじ → くわじ）は、ゲームを壊さないやうに変へません。");
  // Softpal(Pal)と、D の付かない Shift-JIS のフックでは、表せない字は送られもしない
  const lost = sjis && (info.engine === "Pal" || kinds.some((k, i) => k.charset === "Shift-JIS" && !k.dynamic && !/^EX/.test(info.hooks[i][0]))), old = opts.kyuji || opts.oldwords || opts.odoriji;
  if (opts.charset === "unicode" && old && lost) say("bad", "このゲームでは、Shift-JIS に無い旧字体は出せません。", "「Shift-JIS に無い旧字体も使ふ」をオフにしてください。");
  else if (opts.charset === "unicode" && old && sjis && !s.font) say("bad", "Shift-JIS のゲームなので、表せない旧字体が化けます。", "「Shift-JIS に無い旧字体も使ふ」をオフにするか、組み込み翻訳の設定で「ゲームフォントを変更」をオンにしてください。");
  if (opts.charset !== "unicode" && opts.kyuji && kinds.length && kinds.every((k) => /^UTF/.test(k.charset))) say("note", "このゲームは Unicode です。", "試験の字で 丙 の字が出れば、「Shift-JIS に無い旧字体も使ふ」をオンにできます。");
  if (opts.charset === "unicode" && (opts.hentaigana || opts.ligature)) {
    if (sjis) say("bad", "Shift-JIS のゲームでは、変体仮名と合略仮名は出せません。", "どちらもオフにしてください。");
    else if (opts.hentaigana && /^(?:KiriKiri|BGI|Siglus|TyranoScript|RPGMakerMV)/i.test(info.engine)) say("note", "このゲームでは、変体仮名が化けるかもしれません。", "1 字を 2 つに分けて描くエンジンのやうです。先にセーブして、「変体仮名の試験の字」で確かめてください。");
  }
  if (s.online > 0) say("note", "ほかの翻訳もオンです。", "LunaTranslator の窓に出した文は、その翻訳のサイトへ送られます。要らなければオフにしてください。");
  return out;
}

module.exports = { advice, hookKind };
