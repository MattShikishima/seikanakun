// store.cjs — サーバーの頁で決めたことを、リポジトリーの外に残す。
//
//   settings.json       頁で変えた設定
//   games/<番号>.json   ゲームごとの設定と名前({ id, title, names: [{ name, always }], charset(頁で選んだ時だけ), found(フックから分かった字の種類) })。found だけの時は title と id を書かない
//   wrong.jsonl         「違ふ」「変へ残し」で控えた文だけ(1 行に 1 つ)。ゲームの文なので、公開の場所には置かない
//
//   ゲームの文は、頁で控えた時のほかは書かない。フォルダーは自分だけが読めるようにする。
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const NAME = /^[ぁ-ゖァ-ヺー一-鿿㐀-䶿々〆ヶ・＝]{2,20}$|^[一-鿿㐀-䶿]$/;   // 名前として受け取る形

function defaultDir(env = process.env, platform = process.platform) {
  const base = platform === "win32" ? env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support")
      : env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : path.join(os.homedir(), ".local", "state");
  return path.join(base, "seikanakun-luna");
}

// dir が null なら何も書かない(試験・--no-save)
function openStore(dir) {
  const memory = new Map();
  const file = (id) => path.join(dir, "games", crypto.createHash("sha256").update(id).digest("hex").slice(0, 16) + ".json");
  const read = (f, other) => {
    let text;
    try { text = fs.readFileSync(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return other; throw e; }
    try { return JSON.parse(text); }
    catch { fs.renameSync(f, f + ".broken"); console.error(`読めないので、名前を変えて残しました: ${f}.broken`); return other; }
  };
  const write = (f, data) => {   // 途中で止まっても壊れないよう、書き終えてから入れ替える
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    fs.writeFileSync(f + ".new", JSON.stringify(data, null, 1) + "\n", { mode: 0o600 });
    fs.renameSync(f + ".new", f);
  };
  const load = (id) => {
    const g = { title: "", ...(dir && id ? read(file(id), {}) : {}), id };
    g.names = (Array.isArray(g.names) ? g.names : []).filter((n) => n && typeof n.name === "string" && NAME.test(n.name)).map((n) => ({ name: n.name, always: !!n.always }));
    for (const k of ["charset", "found"]) if (g[k] !== "sjis" && g[k] !== "unicode") delete g[k];
    return g;
  };
  return {
    dir,
    settings: () => (dir ? read(path.join(dir, "settings.json"), {}) : {}),
    saveSettings: (s) => { if (dir) write(path.join(dir, "settings.json"), s); },
    game(id) {
      if (!memory.has(id)) {
        let g;
        try { g = load(id); }   // 読めなくても(権限・壊れたディスク)、文の変換は続ける
        catch (e) { console.error(`このゲームの設定と名前を読めません: ${file(id)} (${e.code || e.message})`); g = { title: "", names: [], id }; }
        memory.set(id, g);
      }
      return memory.get(id);
    },
    // change(g) が false を返さなければ残す。ファイルを読み直してから変えるので、同じ場所を使うもう 1 つのサーバーの分も消えない。
    // 読めない・書けない時は例外になり、ファイルも覚えている物も変わらない。g は作り直すので、前に渡した物は変わらない
    changeGame(id, change) {
      const now = this.game(id), g = dir && id ? load(id) : { ...now, names: now.names.map((n) => ({ ...n })) };
      if (now.title) g.title = now.title;
      if (change(g) === false) return false;
      const { title, id: _, ...bare } = g;
      if (dir && id) write(file(id), g.names.length || g.charset ? g : bare);      // 字の種類(found)だけなら、ゲームの題は書かない
      memory.set(id, g);
      return true;
    },
    addWrong(w) {
      if (!dir) return;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const f = path.join(dir, "wrong.jsonl"), old = fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0);   // 書きかけで終わった行(ディスクが一杯だった)には続けない
      fs.appendFileSync(f, (old.length && old.at(-1) !== 10 ? "\n" : "") + JSON.stringify(w) + "\n", { mode: 0o600 });
    }
  };
}

module.exports = { openStore, defaultDir, NAME };
