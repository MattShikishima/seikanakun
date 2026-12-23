#!/usr/bin/env node
// make-updates.cjs — 自動更新の案内 updates.json を、署名済みの .xpi から作る(Firefox が manifest の update_url で読む)。
//   node make-updates.cjs web-ext-artifacts/seikanakun-0.11.0.xpi [URL] > updates.json
//   URL は .xpi の置き場所(省けば GitHub Releases の v版数/seikanakun-版数.xpi)。案内だけが先に出ないよう、Releases に置いてから公開する。
//   渡すのは Releases に添付したのと同じファイル(sha256 が違うと Firefox は入れない)。署名の無いものは断る(--unsigned で試験用に作れる)
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync } = require("child_process");
const args = process.argv.slice(2), test = args.includes("--unsigned"), [file, url] = args.filter((a) => a !== "--unsigned");
if (!file) { console.error("usage: make-updates.cjs [--unsigned] FILE.xpi [URL] > updates.json"); process.exit(1); }
const inZip = (name) => execFileSync("unzip", ["-p", file, name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const m = JSON.parse(inZip("manifest.json")), gecko = m.browser_specific_settings.gecko;
let signed = true;
try { signed = inZip("META-INF/mozilla.rsa").length > 0; } catch { signed = false; }
if (!signed && !test) { console.error(`${path.basename(file)} には Mozilla の署名が無い(npm run build の出力ではなく、npm run sign の出力を渡す)`); process.exit(1); }
process.stdout.write(JSON.stringify({ addons: { [gecko.id]: { updates: [{
  version: m.version,
  update_link: url || `https://github.com/MattShikishima/seikanakun/releases/download/v${m.version}/seikanakun-${m.version}.xpi`,
  update_hash: "sha256:" + crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
  applications: { gecko: { strict_min_version: gecko.strict_min_version } }
}] } } }, null, 2) + "\n");
