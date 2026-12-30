// service-worker.js — Chrome 用の背景。Chrome の MV3 は背景ページの代りに Service Worker を使ふので、
// manifest の background.scripts(Firefox 用)と同じファイルを同じ順に読み込む。中身は background.js にある。
// 30 秒ほど使はれないと Chrome が止め、次の変換の時にここから起動し直す(辞書も読み直す)。
"use strict";
importScripts(
  "vendor/kuromoji.js",
  "engine/kana.js",
  "engine/lexicon.js",
  "engine/dict.js",
  "engine/convert.js",
  "engine/context-model.js",
  "engine/context.js",
  "engine/kyuji-table.js",
  "engine/kyuji-model.js",
  "engine/kyuji.js",
  "engine/ruby-table.js",
  "engine/ruby.js",
  "engine/common-table.js",
  "engine/names-table.js",
  "engine/names.js",
  "engine/lone-table.js",
  "engine/lone.js",
  "engine/kata-table.js",
  "engine/kata.js",
  "engine/oldwords-table.js",
  "engine/oldwords.js",
  "engine/hentai.js",
  "engine/stretch.js",
  "engine/bert.js",
  "engine/sense.js",
  "modelstore.js",
  "background.js"
);
