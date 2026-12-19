#!/usr/bin/env python3
# compare-aozora.py — 青空文庫の並行版(新仮名/旧仮名)で変換精度を測る。
#   使い方: python3 compare-aozora.py <URL1> <URL2> [名前]
#   2つの URL の新旧はゐ/ゑの有無で自動判定する。
import sys, re, subprocess, difflib, os, pathlib

ODORIJI = set("々ゝゞヽヾ〳〵〴／＼")

def fetch(url):
    raw = subprocess.check_output(["curl","-sS","-m","60",url])
    return raw.decode("shift_jis", errors="replace")

def extract(html):
    # main_text の中身を取り、ルビ(rt/rp)・注記・タグを除去して本文を返す
    i = html.find('class="main_text"')
    body = html[i:]
    body = body[body.find(">")+1:]
    for end in ('<div class="bibliographical_information"', '<div class="after_text"', "</body>"):
        j = body.find(end)
        if j != -1: body = body[:j]; break
    body = re.sub(r"<br\s*/?>", "\n", body)
    body = re.sub(r"<rp>.*?</rp>", "", body, flags=re.S)
    body = re.sub(r"<rt>.*?</rt>", "", body, flags=re.S)
    body = re.sub(r"<[^>]+>", "", body)
    body = re.sub(r"［＃.*?］", "", body)
    body = body.replace("&nbsp;", " ")
    lines = [ln.rstrip() for ln in body.split("\n")]
    while lines and not lines[0].strip(): lines.pop(0)
    while lines and not lines[-1].strip(): lines.pop()
    return "\n".join(lines)

def convert(path, odoriji):
    cmd = ["node","convert-file.cjs"] + (["--odoriji"] if odoriji else []) + [path]
    return subprocess.check_output(cmd).decode("utf-8")

def score(conv, gold, label):
    sm = difflib.SequenceMatcher(None, conv, gold)
    real, odori = [], []
    for tag,i1,i2,j1,j2 in sm.get_opcodes():
        if tag == "equal": continue
        a,b = conv[i1:i2], gold[j1:j2]
        (odori if (set(a)|set(b)) & ODORIJI else real).append((a,b))
    print(f"\n=== {label} ===")
    print(f"  文字一致率: {sm.ratio()*100:.2f}%  ({sum(k.size for k in sm.get_matching_blocks())}/{len(gold)})")
    print(f"  仮名遣いの相違: {len(real)}   踊り字関連の相違: {len(odori)}")
    if real:
        print("  --- 仮名遣いの相違(最大30) ---")
        for a,b in real[:30]:
            print(f"    ours={a!r}  gold={b!r}")
    return sm.ratio(), real

def main():
    if len(sys.argv) < 3:
        print("usage: compare-aozora.py <URL1> <URL2> [name]"); sys.exit(1)
    u1,u2 = sys.argv[1], sys.argv[2]
    name = sys.argv[3] if len(sys.argv) > 3 else "work"
    d = pathlib.Path("aozora")/name; d.mkdir(parents=True, exist_ok=True)
    t1,t2 = extract(fetch(u1)), extract(fetch(u2))
    # 旧仮名(gold)= ゐ/ゑ が多い方
    hist, modern = (t1,t2) if (t1.count("ゐ")+t1.count("ゑ")) > (t2.count("ゐ")+t2.count("ゑ")) else (t2,t1)
    (d/"modern.txt").write_text(modern, encoding="utf-8")
    (d/"hist.txt").write_text(hist, encoding="utf-8")
    print(f"[{name}] modern={len(modern)}字  hist={len(hist)}字  (ゐ/ゑ: t1={t1.count('ゐ')+t1.count('ゑ')} t2={t2.count('ゐ')+t2.count('ゑ')})")
    for od in (False, True):
        conv = convert(str(d/"modern.txt"), od)
        (d/("conv_od.txt" if od else "conv.txt")).write_text(conv, encoding="utf-8")
        score(conv, hist, "踊り字ON" if od else "踊り字OFF")

if __name__ == "__main__":
    main()
