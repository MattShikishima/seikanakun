#!/usr/bin/env python3
"""katapairs.py — 新仮名版と旧仮名版のある作品から、片仮名の語の対(現代の綴り・底本の綴り)を取り出す。

  python3 train/katapairs.py OUT.tsv PAIR_DIR…          (PAIR_DIR には modern.txt と hist.txt がある)

  両方の版の片仮名の並び(2 字以上)を順に並べ、綴りの違いをならした形(小書き → 大書き、ヂヅヰヱ → ジズイエ)が
  同じもの同士を difflib で対応させる。出力: 現代の綴り \\t 底本の綴り \\t 回数。train/eval-kata.cjs が採点する。
"""
import collections, difflib, os, re, sys

RUN = re.compile("[ァ-ヺー]{2,}")
FOLD = str.maketrans("ァィゥェォッャュョヮヂヅヰヱ", "アイウエオツヤユヨワジズイエ")


def main():
    out = sys.argv[1]; pairs = collections.Counter(); works = 0
    for d in sys.argv[2:]:
        try:
            M = open(os.path.join(d, "modern.txt"), encoding="utf-8").read(); H = open(os.path.join(d, "hist.txt"), encoding="utf-8").read()
        except OSError: continue
        if len(re.findall("[ぁ-ゖ]", H)) < len(re.findall("[ァ-ヺ]", H)): continue        # 漢字片仮名交じり文
        a = RUN.findall(M); b = RUN.findall(H)
        ka = [x.translate(FOLD) for x in a]; kb = [x.translate(FOLD) for x in b]
        works += 1
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, ka, kb, autojunk=False).get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1): pairs[(a[i1 + k], b[j1 + k])] += 1
    with open(out, "w", encoding="utf-8") as f:
        for (m, h), n in sorted(pairs.items(), key=lambda x: -x[1]): f.write(f"{m}\t{h}\t{n}\n")
    print(f"{works} 作品、対 {sum(pairs.values())}(種類 {len(pairs)})")


if __name__ == "__main__":
    main()
