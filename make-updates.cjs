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
const link = (v) => `https://github.com/MattShikishima/seikanakun/releases/download/v${v}/seikanakun-${v}.xpi`;
const entry = (version, update_link, sha256, min) => ({ version, update_link, update_hash: "sha256:" + sha256, applications: { gecko: { strict_min_version: min } } });
// 古い Firefox で使へる最後の版。Firefox は、入れられる版のうち一番新しい物を選ぶので、並べておけば、0.12.0 以前の人もここまでは更新される
const LAST = [entry("0.13.0", link("0.13.0"), "295f0125c9a4d391047bf802bc23d90808a0b70dc9255b00f3aff23dd5d5680f", "140.0")];      // 0.14.0 から Firefox 153 以降
const now = entry(m.version, url || link(m.version), crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), gecko.strict_min_version);
process.stdout.write(JSON.stringify({ addons: { [gecko.id]: { updates: [...LAST.filter((e) => e.version !== m.version), now] } } }, null, 2) + "\n");
