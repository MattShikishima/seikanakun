// frames.js — 枠(iframe)の試験で、外の頁も枠の中の頁も読む。run.py の frames が使う。
//   add(属性) で枠を足し、ask([番号, 中の番号, …], 式) で、よその番地の枠や、枠の中の枠の中で式を動かす(番号は頁の中の順)。
//   同じ番地の枠なら、contentDocument でそのまま見られる。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const box = () => document.getElementById("box") || document.body;
const all = () => [...document.querySelectorAll("iframe, frame, object")];
const text = (i = "a") => (document.getElementById(i) || {}).textContent || "";

function add(attrs = {}, load = true) {
  const f = document.createElement("iframe");
  for (const [k, v] of Object.entries(attrs)) f.setAttribute(k, v);
  const loaded = new Promise((ok) => f.addEventListener("load", ok, { once: true }));
  box().append(f);
  return load ? Promise.race([loaded, sleep(8000)]).then(() => all().indexOf(f)) : all().indexOf(f);
}

const asked = new Map(); let count = 0;
function ask([i, ...rest], code, t = 5000) {
  const id = ++count, f = all()[i];
  if (!f || !f.contentWindow) return Promise.resolve("枠が無い");
  return new Promise((ok) => { asked.set(id, ok); f.contentWindow.postMessage({ id, rest, code }, "*"); setTimeout(ok, t, "答えない"); });
}
addEventListener("message", async ({ data, source }) => {
  if (!data || !data.id) return;
  if (!("code" in data)) { const ok = asked.get(data.id); asked.delete(data.id); if (ok) ok(data.r); return; }
  let r;
  try { r = data.rest.length ? await ask(data.rest, data.code) : await new Function("return (async () => {" + data.code + "})()")(); } catch (e) { r = "ERR " + e; }
  source.postMessage({ id: data.id, r }, "*");
});

// 頁が自分の作った枠に書く所。kind ごとに、よくある編集欄の作り方をまねる(字は後で読む)
const OPEN = (html) => { const f = document.createElement("iframe"); box().append(f); const d = f.contentDocument; d.open(); d.write(html); d.close(); return d; };
const EDITORS = {
  body: async (s) => { const d = OPEN("<body></body>"); d.body.contentEditable = "true"; d.body.innerHTML = s; return d; },                       // 編集できるようにしてから字を入れる
  late: async (s) => { const d = OPEN(s); await sleep(30); d.body.contentEditable = "true"; return d; },                                          // 字を書いてから、少し後で
  shown: async (s) => { const d = OPEN(s); await until(() => d.body.textContent.includes("つた")); d.body.contentEditable = "true"; return d; },  // 変換された後で(プレビューから編集へ)
  design: async (s) => { const d = OPEN(s); d.designMode = "on"; return d; },
  designlate: async (s) => { const d = OPEN(s); await until(() => d.body.textContent.includes("つた")); d.designMode = "on"; return d; },
  rewritten: async (s) => { const d = OPEN(s); await until(() => d.body.textContent.includes("つた")); d.open(); d.write(s); d.close(); await sleep(2000); d.designMode = "on"; d.defaultView.focus(); return d; },      // document.open() は listener を消す
  readonly: async (s) => OPEN("<body contenteditable=false>" + s + "</body>"),                                                                    // 初めから読むだけの編集欄
  readonlylate: async (s) => { const d = OPEN(s); await until(() => d.body.textContent.includes("つた")); d.body.contentEditable = "false"; return d; },
};
async function until(f, t = 8000) { for (const end = Date.now() + t; Date.now() < end && !f();) await sleep(20); return f(); }
