#!/usr/bin/env node
// amo-status.cjs — Mozilla(AMO)に送つた版の状態を見る / 署名済みのファイルを取る。
//   node amo-status.cjs                   # 版の一覧と状態(public = 署名済み)
//   node amo-status.cjs 0.12.0 OUT.xpi    # 署名済みのファイルを取る
// npm run sign は、署名が済んでゐても「fetch failed」で終はることがある。送り直す前に、必ずこれで確かめる(同じ版数は二度と受け付けられない)。
// 鍵は、npm run sign と同じ環境変数 WEB_EXT_API_KEY・WEB_EXT_API_SECRET から読む(表示しない)。
"use strict";
const crypto = require("crypto"), fs = require("fs"), path = require("path");
const b64 = (b) => Buffer.from(b).toString("base64url");
function jwt() {
  const iat = Math.floor(Date.now() / 1000);
  const h = b64(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64(JSON.stringify({ iss: process.env.WEB_EXT_API_KEY, jti: crypto.randomUUID(), iat, exp: iat + 240 }));
  return `${h}.${p}.${crypto.createHmac("sha256", process.env.WEB_EXT_API_SECRET).update(`${h}.${p}`).digest("base64url")}`;
}
if (!process.env.WEB_EXT_API_KEY || !process.env.WEB_EXT_API_SECRET) { console.error("WEB_EXT_API_KEY と WEB_EXT_API_SECRET が要る"); process.exit(1); }
(async () => {
  const id = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8")).browser_specific_settings.gecko.id;
  const r = await fetch(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(id)}/versions/?filter=all_with_unlisted`, { headers: { Authorization: "JWT " + jwt() } });
  if (!r.ok) { console.log("HTTP", r.status, (await r.text()).slice(0, 300)); return; }
  const d = await r.json();
  for (const v of d.results) console.log(v.version, v.channel, "file:", v.file && v.file.status, v.file && v.file.size, v.file && v.file.hash);
  const want = process.argv[2], out = process.argv[3];
  const v = d.results.find((x) => x.version === want);
  if (v && out && v.file.status === "public") {
    const f = await fetch(v.file.url, { headers: { Authorization: "JWT " + jwt() } });
    if (!f.ok) { console.log("download HTTP", f.status); return; }
    const buf = Buffer.from(await f.arrayBuffer()); fs.writeFileSync(out, buf);
    console.log("saved", out, buf.length, "sha256:" + crypto.createHash("sha256").update(buf).digest("hex"));
  }
})().catch((e) => console.log("error", e.message));
