#!/usr/bin/env python3
"""rubytable.py — ルビの読みを親文字から歴史的仮名にするための表(src/engine/ruby-table.js)を作る。

  python3 train/rubytable.py WORDS.json src/engine/ruby-table.js

  WORDS.json は train/lexicon.py の出力(語＋現代仮名の読み → 歴史的仮名、字＋音 → 歴史的な音)。
  実行時(src/engine/ruby.js)は lexicon.compose と同じ手順で、漢字だけの語を 1 字ずつの字音から組み立てる。
  そこで、表には次のものだけを入れる:
    words  組み立てでは同じ綴りにならない語(訓読み・熟字訓・送り仮名のある語・例外)と、送り仮名のある語の語幹
           (遮る さえぎる → 遮＋さえぎ → さへぎ。ルビは 遮《さえぎ》る のように漢字にだけ付く)
    read   読みだけで綴りが決まる語(3 字以上で、その読みの語がどれも同じ綴り: おとこ → をとこ)。
           男児《おとこ》・表面《うわべ》のような、表に無い当て字のルビに使う
    jion   字＋音 → 歴史的な音
    on     字 → 音読みの一覧(Unicode の Unihan データベースの kJapanese)。jion か words に出る字と、常用漢字など
           よく使う字に限らず、音読みのある字は全部入れる(変わりようのない読みは実行時に判定する)
"""
import collections, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lexicon, synth

OKURI = re.compile("^([一-鿿㐀-䶿々]+)([ぁ-ゖ]+)$")


def main():
    d = json.load(open(sys.argv[1], encoding="utf-8"))
    words, jion = d["words"], d["jion"]
    on = lexicon.unihan_on()
    keep = {}; same = 0
    for k, h in sorted(words.items()):
        w, r = k.split("\t")
        if lexicon.compose(w, r, jion, on) == h: same += 1
        else: keep[k] = h
    # 送り仮名のある語の語幹(活用形ごとの語から。綴りが一通りのものだけ)
    st = collections.defaultdict(set)
    for k, h in words.items():
        w, r = k.split("\t"); m = OKURI.match(w)
        if not m: continue
        K, tail = m.groups(); n = len(tail)
        if len(r) <= n or len(h) != len(r) or synth.big(r[-n:]) != synth.big(tail): continue
        if tail[0] == "う" and h[-n - 1] != synth.big(r[-n - 1]): continue       # 斯う かう の 斯《こ》: 長音の綴りは送り仮名しだい
        st[K + "\t" + r[:-n]].add(h[:-n])
    stems = 0
    for k, hs in sorted(st.items()):
        if len(hs) != 1 or k in words: continue
        h = next(iter(hs)); w, r = k.split("\t"); c = lexicon.compose(w, r, jion, on)
        if c is None: keep[k] = h; stems += 1                   # 字音でも読める組み合わせ(c がある)は字音に任せる
    # 読みだけで綴りが決まる語
    by = collections.defaultdict(set)
    for k, h in words.items(): by[k.split("\t")[1]].add(h)
    read = {r: next(iter(hs)) for r, hs in by.items() if len(hs) == 1 and len(r) >= 3 and next(iter(hs)) != synth.big(r)}
    # 実行時に要る字だけ: 基本多言語面の字(ページに出るのはほぼこれ)
    onl = [f"{ch}\t{' '.join(sorted(rs))}" for ch, rs in sorted(on.items()) if len(ch) == 1 and ord(ch) < 0x10000 and rs]
    js = lambda s: json.dumps(s, ensure_ascii=False)
    out = ["// ★自動生成★ train/rubytable.py が作る。手で編集しない。",
           "// ルビの読みを親文字から歴史的仮名にするための表(ruby.js が使う)。",
           "//   words: 語\\t現代仮名\\t歴史的仮名 / read: 現代仮名\\t歴史的仮名 / jion: 字\\t音\\t歴史的な音 / on: 字\\t音読み(空白区切り)",
           "//   出典: 英語版 Wiktionary(CC BY-SA 4.0)・青空文庫の本文のルビ・Unicode の Unihan データベース(NOTICE 参照)",
           '"use strict";',
           "(globalThis.SK = globalThis.SK || {}).RUBY = {",
           "  words: " + js("\n".join(f"{k}\t{h}" for k, h in keep.items())) + ",",
           "  read: " + js("\n".join(f"{r}\t{h}" for r, h in sorted(read.items()))) + ",",
           "  jion: " + js("\n".join(f"{k}\t{h}" for k, h in sorted(jion.items()))) + ",",
           "  on: " + js("\n".join(onl)),
           "};", ""]
    open(sys.argv[2], "w", encoding="utf-8").write("\n".join(out))
    print(f"語 {len(words)}: 表に入れた {len(keep)}(うち語幹 {stems})、読みだけで決まる {len(read)}、字音から組み立てられる {same} / 字音 {len(jion)} / 音読みのある字 {len(onl)} / {os.path.getsize(sys.argv[2])} バイト")


if __name__ == "__main__":
    main()
