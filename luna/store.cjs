// store.cjs — サーバーの頁で決めたことを、リポジトリーの外に残す。
//
//   settings.json       頁で変えた設定
//   games/<番号>.json   ゲームごとの設定と名前({ id, title, names: [{ name, always }], charset })
//   wrong.jsonl         「違ふ」を押した文だけ(1 行に 1 つ)。ゲームの文なので、公開の場所には置かない
//
//   ゲームの文は「違ふ」を押した時のほかは書かない。フォルダーは自分だけが読めるようにする。
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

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
  return {
    dir,
    settings: () => (dir ? read(path.join(dir, "settings.json"), {}) : {}),
    saveSettings: (s) => { if (dir) write(path.join(dir, "settings.json"), s); },
    game(id) {
      if (!memory.has(id)) {
        const g = { title: "", ...(dir && id ? read(file(id), {}) : {}), id };
        g.names = (Array.isArray(g.names) ? g.names : []).filter((n) => n && typeof n.name === "string" && n.name).map((n) => ({ name: n.name, always: !!n.always }));
        memory.set(id, g);
      }
      return memory.get(id);
    },
    saveGame(g) { memory.set(g.id, g); if (dir && g.id) write(file(g.id), g); },
    addWrong(w) {
      if (!dir) return;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(dir, "wrong.jsonl"), JSON.stringify(w) + "\n", { mode: 0o600 });
    }
  };
}

module.exports = { openStore, defaultDir };
