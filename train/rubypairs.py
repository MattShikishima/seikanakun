#!/usr/bin/env python3
"""rubypairs.py — 並行版(新仮名／旧仮名)の作品のルビを突き合わせて、ルビの変換の採点用の表を作る。

  python3 train/rubypairs.py MIRROR_DIR OUT.tsv [dev|test]

  MIRROR_DIR は青空文庫のテキストの写し(aozorahack/aozorabunko_text を展開したもの)。aozora/pairs/meta.json の作品について、
  新仮名版と旧仮名版のルビ(親文字《読み》)を順に並べ、親文字が同じもの同士を対にする。
  1 行 = 親文字 \\t 新仮名版の読み \\t 旧仮名版の読み \\t 件数。読みが平仮名だけで、旧仮名版の読みが新仮名版の読みの
  歴史的仮名として通るもの(aozora.hist_matches)だけ。採点は train/eval-ruby.cjs。
  旧仮名版でもルビは新仮名で付けてある作品があるので、Wiktionary に歴史的仮名の明記された語(data/wikt.json)のルビを見て、
  歴史的仮名のものが 8 割に満たない作品(と、確かめられるルビが 5 つ未満の作品)は使わない。
"""
import csv, json, os, re, sys, collections, difflib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aozora, synth

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HIRA = re.compile("^[ぁ-ゖ]+$")


def rubies(path, tab):
    t = open(path, encoding="cp932", errors="replace").read().replace("\r\n", "\n")
    t = aozora.strip_notes(aozora.gaiji(aozora.body(t)))
    out = []
    for line in t.split("\n"):
        plain, spans = aozora.parse_ruby(line)
        for a, b, r in spans: out.append((plain[a:b].translate(tab), r))
    return out


def main():
    mirror, outp = sys.argv[1], sys.argv[2]; split = sys.argv[3] if len(sys.argv) > 3 else "dev"
    rows = csv.DictReader(open(os.path.expanduser("~/.cache/seikanakun/aozora/list_person_all_extended_utf8.csv"), encoding="utf-8-sig"))
    url = {}
    for r in rows:
        m = re.search(r"/cards/(\d+)/files/([^/]+)\.zip$", r["テキストファイルURL"])
        if m: url[str(int(r["作品ID"]))] = os.path.join(mirror, "cards", m.group(1), "files", m.group(2))
    meta = json.load(open(os.path.join(ROOT, "aozora/pairs/meta.json"), encoding="utf-8"))
    tab = synth.kyuji_table(); cnt = collections.Counter(); works = miss = dropped = 0
    byk = collections.defaultdict(set)
    for w, pos, infl, mod, hist, src in json.load(open(os.path.join(ROOT, "data/wikt.json"), encoding="utf-8")):
        if src == 1 and hist: byk[w + "\t" + mod].add(synth.big(hist))
    wikt = {k: next(iter(v)) for k, v in byk.items() if len(v) == 1 and next(iter(v)) != synth.big(k.split("\t")[1])}
    for mt in meta:
        if mt["split"] != split: continue
        ids = [str(int(x)) for x in mt["name"].split("_")]
        try: files = [os.path.join(url[i], next(f for f in os.listdir(url[i]) if f.lower().endswith(".txt"))) for i in ids]
        except (KeyError, OSError, StopIteration): miss += 1; continue
        new, old = rubies(files[0], tab), rubies(files[1], tab)
        sm = difflib.SequenceMatcher(None, [b for b, _ in new], [b for b, _ in old], autojunk=False)
        got = collections.Counter(); good = modern = 0
        for a, b, n in sm.get_matching_blocks():
            for k in range(n):
                base, rn, ro = new[a + k][0], new[a + k][1], old[b + k][1]
                if not (HIRA.match(rn) and HIRA.match(ro) and aozora.hist_matches(ro, rn)): continue
                got[(base, rn, ro)] += 1
                h = wikt.get(base + "\t" + rn)
                if h: good += synth.big(ro) == h; modern += synth.big(ro) == synth.big(rn)
        if good < 5 or good < 0.8 * (good + modern): dropped += 1; continue
        works += 1; cnt.update(got)
    with open(outp, "w", encoding="utf-8") as f:
        for (base, rn, ro), n in sorted(cnt.items()): f.write(f"{base}\t{rn}\t{ro}\t{n}\n")
    print(f"作品 {works}(写しに無い {miss}、ルビが新仮名・少ない {dropped})、ルビの対 {sum(cnt.values())}(異なり {len(cnt)})")


if __name__ == "__main__":
    main()
