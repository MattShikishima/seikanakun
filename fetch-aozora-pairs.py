#!/usr/bin/env python3
# fetch-aozora-pairs.py — 青空文庫で「新字新仮名」と「新字旧仮名」の両方が公開されている作品をまとめて取得し、
# eval-aozora.cjs 用の並行コーパスを作る。
#
#   python3 fetch-aozora-pairs.py [出力先=aozora/pairs]
#     → aozora/pairs/dev/<新ID>_<旧ID>/{modern.txt,hist.txt}   規則・辞書の調整に使う(約2/3)
#       aozora/pairs/test/<新ID>_<旧ID>/{modern.txt,hist.txt}  調整に使わない検証用(約1/3)
#       aozora/pairs/meta.json                                 作品名・著者・分割
#
# 作品一覧は青空文庫の公開 CSV(list_person_all_extended_utf8.zip)。著作権なしの作品のみ。
# 取得は1件ごとに間隔を空ける(約300件で数分)。HTML は <出力先>/.html に残すので再実行は速い。
import sys, re, io, csv, json, time, zipfile, hashlib, pathlib, subprocess

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "aozora/pairs")
CACHE = OUT / ".html"; CACHE.mkdir(parents=True, exist_ok=True)
INDEX = "https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip"

def curl(url):
    return subprocess.check_output(["curl", "-sS", "-m", "90", "-A", "curl (kana-orthography evaluation; low rate)", url])

def extract(html):
    # compare-aozora.py と同じ: main_text を取り、ルビ(rt/rp)・注記・タグを除く
    i = html.find('class="main_text"')
    if i < 0: return ""
    body = html[i:]; body = body[body.find(">") + 1:]
    for end in ('<div class="bibliographical_information"', '<div class="after_text"', "</body>"):
        j = body.find(end)
        if j != -1: body = body[:j]; break
    body = re.sub(r"<br\s*/?>", "\n", body)
    body = re.sub(r"<rp>.*?</rp>", "", body, flags=re.S)
    body = re.sub(r"<rt>.*?</rt>", "", body, flags=re.S)
    body = re.sub(r"<[^>]+>", "", body)
    body = re.sub(r"［＃.*?］", "", body)
    body = body.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    lines = [ln.rstrip() for ln in body.split("\n")]
    while lines and not lines[0].strip(): lines.pop(0)
    while lines and not lines[-1].strip(): lines.pop()
    return "\n".join(lines)

idx = CACHE / "index.zip"
if not idx.exists(): idx.write_bytes(curl(INDEX))
z = zipfile.ZipFile(idx)
rows = list(csv.reader(io.StringIO(z.read(z.namelist()[0]).decode("utf-8-sig"))))[1:]
by = {}
for r in rows:
    if r[23] != "著者" or r[10] != "なし" or not r[50]: continue      # 著者本人・著作権なし・XHTML あり
    by.setdefault((r[14], r[15] + r[16], r[1], r[4]), {}).setdefault(r[9], (r[0], r[50]))
pairs = [(k, d["新字新仮名"], d["新字旧仮名"]) for k, d in by.items() if "新字新仮名" in d and "新字旧仮名" in d]
print(f"並行版のある作品: {len(pairs)}", flush=True)

def get(wid, url):
    f = CACHE / f"{wid}.html"
    if not (f.exists() and f.stat().st_size > 500):
        f.write_bytes(curl(url)); time.sleep(0.8)
    return f.read_bytes().decode("shift_jis", errors="replace")

meta = []
for (pid, author, title, sub), m, h in pairs:
    try:
        tm, th = extract(get(*m)), extract(get(*h))
    except Exception as e:
        print("ERR", title, e, flush=True); continue
    if len(tm) < 300 or len(th) < 300: continue
    name = f"{m[0]}_{h[0]}"
    split = "test" if int(hashlib.md5(name.encode()).hexdigest(), 16) % 3 == 0 else "dev"   # 固定の分割
    d = OUT / split / name; d.mkdir(parents=True, exist_ok=True)
    (d / "modern.txt").write_text(tm, encoding="utf-8"); (d / "hist.txt").write_text(th, encoding="utf-8")
    meta.append({"name": name, "split": split, "author": author, "title": title, "sub": sub, "chars": len(tm)})
json.dump(meta, open(OUT / "meta.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
for sp in ("dev", "test"):
    ms = [x for x in meta if x["split"] == sp]
    print(f"{sp}: {len(ms)} 作品 / {sum(x['chars'] for x in ms)} 字")
