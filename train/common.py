#!/usr/bin/env python3
"""common.py — 設定「昔の本に多い綴りを優先する」の表(src/engine/common-table.js)を作る。

  python3 train/common.py WORDS.json src/engine/common-table.js

  既定の綴りは、今の学説・国語辞典の歴史的仮名遣い(随分 ずいぶん・泥鰌 どぢやう)。戦前の本のルビには、それと違う綴りの方が多い
  語がある(ずゐぶん・どぜう)。設定を入れた時は、下の JION の字音と WORDS の語だけをその綴りにする。
  JION は、青空文庫の旧仮名の作品のルビ(train/ruby.py の集計)で、辞書と違う綴りの語の方が多かった、または同じくらい多かった字音。

  表の中身:
    jion   字 \\t 音 \\t 綴り            ルビと括弧の中の読みに使う(ruby.js が字音から組み立てる時に、もとの表より先に見る)
    words  語(または送り仮名の前の漢字) \\t 読み \\t 綴り
    kana   読み \\t 既定の綴り \\t 昔の本に多い綴り \\t 印        仮名で書いた語。1 = その読みの語がどれも同じ綴り(読みだけで決まる)、2 = 下の KANA、
                                             3 = 同じ読みの別の語の既定の綴りでもある(一報 いつぱう と 一方 いつぱう)、0 = そのほか
    stem   動詞の終止形 \\t 語幹 \\t 綴り   仮名で書いた動詞
"""
import collections, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lexicon, synth

JION = """
中 ちゅう ちう / 中 じゅう ぢう / 仲 ちゅう ちう / 忠 ちゅう ちう / 注 ちゅう ちう / 註 ちゅう ちう / 虫 ちゅう ちう / 衷 ちゅう ちう
重 じゅう ぢう / 充 じゅう じう / 従 じゅう じう / 銃 じゅう じう / 窮 きゅう きう / 宮 きゅう きう / 竜 りゅう りう / 乳 にゅう にう / 衆 しゅう しう
水 すい すゐ / 水 ずい ずゐ / 推 すい すゐ / 睡 すい すゐ / 酔 すい すゐ / 衰 すい すゐ / 翠 すい すゐ / 炊 すい すゐ / 粋 すい すゐ
随 ずい ずゐ / 髄 ずい ずゐ / 追 つい つゐ / 類 るい るゐ / 累 るい るゐ / 涙 るい るゐ / 唯 ゆい ゆゐ / 遺 ゆい ゆゐ
帽 ぼう ばう / 暴 ぼう ばう / 冒 ぼう ばう / 乏 ぼう ばふ / 宝 ほう はう / 報 ほう はう / 報 ぽう ぱう / 褒 ほう はう / 毛 もう まう / 耄 もう まう
捷 しょう せふ / 踏 とう たう
"""
WORDS = """
銀杏 いちょう いてふ / 公孫樹 いちょう いてふ / 鴨脚樹 いちょう いてふ / 大銀杏 おおいちょう おほいてふ / 泥鰌 どじょう どぜう / 鰌 どじょう どぜう
机 つくえ つくゑ / 小机 こづくえ こづくゑ / 文机 ふづくえ ふづくゑ / 女形 おやま をやま / 女方 おやま をやま / 居候 いそうろう ゐさふらふ
候 そうろう さふらふ / 気配 けはい けはひ / 漆喰 しっくい しつくひ / 烏帽子 えぼし ゑぼし / 繃帯 ほうたい ほうたい / 包帯 ほうたい ほうたい / 由緒 ゆいしょ ゆゐしよ
"""
# 仮名で書いた時も、その語と見てよいもの(読み 既定の綴り 昔の本に多い綴り 印)。印 2 = その字の並びなら必ずその語。
# 0 = 同じ読みの語がほかにもあるので(土壌・胃腸)、見分けのモデルなどが既定の綴りにした時だけ
# うずくまる は、大辞泉・大辞林が ず を正しいとし、昔の本は づ(旧字旧仮名の作品で うづくま 32 : うずくま 1)
KANA = """
どじょう どぢやう どぜう 0 / いちょう いちやう いてふ 0 / つくえ つくえ つくゑ 2 / えぼし えぼし ゑぼし 2 / しっくい しつくい しつくひ 2
いそうろう ゐさうらふ ゐさふらふ 2 / けはい けはい けはひ 2 / ゆいしょ ゆいしよ ゆゐしよ 2 / ゆいごん ゆいごん ゆゐごん 2 / うずくま うずくま うづくま 2
"""
NOT = re.compile(r"ちゅうこ$|じゅう(まい|だい|びょう|まん|さい|にん|ほん|かい|ねん|ばん|てん|えん|ど|こ|じ|ふん|ぷん|ぴき|わ|せん|いち|に|さん|し|ご|ろく|なな|しち|はち|く|きゅう)$")   # ちゅうこと(と言ふこと)、十枚・十代・十秒(じふ)
RARE = 0.6                                              # 仮名で書いた語は、よく使う語だけ(WORDS の prob。よく出る語ほど小さい。銃把・似組類 の類は入れない)
STEMS = "遮る さえぎる さえぎ さへぎ"                    # 語 終止形 語幹 綴り


def triples(s): return [tuple(x.split()) for x in re.split(r"[/\n]", s) if x.strip()]


def main():
    d = json.load(open(sys.argv[1], encoding="utf-8")); words, jion, prob = d["words"], d["jion"], d["prob"]; on = lexicon.unihan_on(); big = synth.big
    over = {f"{c}\t{r}": h for c, r, h in triples(JION)}; jion2 = {**jion, **over}
    hand = {f"{w}\t{r}": h for w, r, h in triples(WORDS)}
    w1, term, st, sh = STEMS.split(); extra = dict(hand); extra[w1[0] + "\t" + st] = sh
    # 仮名で書いた語: 表の語ごとに、既定の綴りと昔の本に多い綴りを並べる
    pair = collections.defaultdict(set); usual = set(); n = 0
    for k, h in {**{k: h for k, h in words.items()}, **{k: words.get(k) or big(k.split("\t")[1]) for k in hand}}.items():
        w, r = k.split("\t"); c = hand.get(k)
        if c is None:
            c = h
            if any(q.split("\t")[0] in w for q in over) and lexicon.compose(w, r, jion, on) == h:
                c = lexicon.compose(w, r, jion2, on) or h
        n += c != h; pair[r].add((h, c))
        if c != h and prob.get(k, 1) <= RARE: usual.add(r)
    kana = ["\t".join(t) for t in triples(KANA)]; fixed = {k.split("\t")[0] for k in kana}
    for r, ps in sorted(pair.items()):
        if len(r) < 3 or r in fixed or r not in usual or NOT.match(r): continue
        for h in sorted({h for h, _ in ps}):
            cs = {c for h2, c in ps if h2 == h}
            if len(cs) == 1 and (c := next(iter(cs))) != h: kana.append(f"{r}\t{h}\t{c}\t{1 if len(ps) == 1 else 3 if any(c == h2 for h2, _ in ps) else 0}")
    js = lambda L: json.dumps("\n".join(L), ensure_ascii=False)
    open(sys.argv[2], "w", encoding="utf-8").write("\n".join([
        "// ★自動生成★ train/common.py が作る。手で編集しない。",
        "// 設定「昔の本に多い綴りを優先する」の表(ruby.js が使う)。青空文庫の旧仮名の作品のルビで多い綴り。語の一覧は ruby-table.js と同じ出典(CC BY-SA 4.0。NOTICE 参照)",
        '"use strict";', "(globalThis.SK = globalThis.SK || {}).COMMON = {",
        "  jion: " + js(f"{k}\t{h}" for k, h in over.items()) + ",", "  words: " + js(f"{k}\t{h}" for k, h in extra.items()) + ",",
        "  stem: " + js([f"{term}\t{st}\t{sh}"]) + ",", "  kana: " + js(kana), "};", ""]))
    print(f"字音 {len(over)}、語 {len(extra)}、綴りの変わる表の語 {n}、仮名で書いた語 {len(kana)}(読みだけで決まる {sum(k[-1] in '12' for k in kana)}) / {os.path.getsize(sys.argv[2])} バイト")


if __name__ == "__main__":
    main()
