#!/usr/bin/env python3
"""fetch-oldkana.py — 青空文庫の「新字旧仮名」の作品(著作権切れ)の本文を取得する(モデルの学習用)。

  python3 train/fetch-oldkana.py [--kyuji] [--max-mb N] [出力ディレクトリ(既定 ~/.cache/seikanakun/aozora)]

  ・検証用(test)の作品の著者は丸ごと除く。調整用(dev)・検証用の並行版にある作品そのものも除く。
  ・ルビ・注記・前付け・奥付を落とした UTF-8 のテキストを txt/<作品ID>.txt(--kyuji なら txt-kyuji/) に置く。
  ・元のテキスト(ルビ《》・外字注記 ※［＃…］つき、UTF-8 に直しただけ)も raw/<作品ID>.txt(raw-kyuji/)に残す。
    ルビは漢字の語の歴史的仮名(train/ruby.py)、外字注記は旧字体(train/kyuji.py)の手がかりになる。
  ・青空文庫のサーバに負荷をかけないよう、間隔を空けて 1 件ずつ取る。途中から再開できる。
  ・--max-mb N: N MB を超える zip(挿絵の画像つき)は飛ばす。
"""
import csv, io, json, os, re, sys, time, urllib.request, zipfile

KYUJI = "--kyuji" in sys.argv            # 旧字旧仮名の作品を txt-kyuji/ へ(既定は 新字旧仮名 を txt/ へ)
if KYUJI: sys.argv.remove("--kyuji")
MAX_MB = None
if "--max-mb" in sys.argv: _k = sys.argv.index("--max-mb"); MAX_MB = float(sys.argv[_k + 1]); del sys.argv[_k:_k + 2]
KIND, SUB = ("旧字旧仮名", "txt-kyuji") if KYUJI else ("新字旧仮名", "txt")
OUT = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/.cache/seikanakun/aozora")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = "https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip"
UA = {"User-Agent": "Mozilla/5.0 (compatible; text-fetch; one request per 0.4s)"}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r: return r.read()


def clean(t):
    # 前付け: 題名・著者のあと、区切り線 2 本に挟まれた記号の説明
    parts = re.split(r"\n-{20,}\n", t)
    if len(parts) >= 3: t = "\n".join(parts[2:])
    else: t = t.split("\n\n", 1)[-1]
    i = t.rfind("\n底本：")
    if i >= 0: t = t[:i]
    t = re.sub(r"《[^》\n]*》", "", t)          # ルビ
    t = t.replace("｜", "")
    t = re.sub(r"※?［＃[^］\n]*］", "", t)      # 注記・外字
    lines = [ln.rstrip() for ln in t.split("\n")]
    return "\n".join(ln for ln in lines if ln.strip()) + "\n"


def main():
    os.makedirs(os.path.join(OUT, SUB), exist_ok=True)
    RAW = SUB.replace("txt", "raw")
    os.makedirs(os.path.join(OUT, RAW), exist_ok=True)
    csv_path = os.path.join(OUT, "list_person_all_extended_utf8.csv")
    if not os.path.exists(csv_path):
        zipfile.ZipFile(io.BytesIO(get(INDEX))).extractall(OUT)
    rows = list(csv.DictReader(open(csv_path, encoding="utf-8-sig")))
    meta = json.load(open(os.path.join(ROOT, "aozora/pairs/meta.json"), encoding="utf-8"))
    test_authors = {m["author"] for m in meta if m["split"] == "test"}
    pair_ids = set()
    for m in meta:
        for x in m["name"].split("_"): pair_ids.add(str(int(x)))
    pair_titles = {(m["author"], m["title"]) for m in meta}      # 並行版と同じ作品の別の版も除く
    todo, seen = [], set()
    for r in rows:
        if r["文字遣い種別"] != KIND or r["作品著作権フラグ"] != "なし" or r["役割フラグ"] != "著者": continue
        wid = str(int(r["作品ID"]))
        author = r["姓"] + r["名"]
        if wid in seen or wid in pair_ids or author in test_authors or (author, r["作品名"]) in pair_titles or not r["テキストファイルURL"].endswith(".zip"): continue
        if not r["テキストファイルURL"].startswith("https://www.aozora.gr.jp/"): continue
        seen.add(wid); todo.append((wid, author, r["作品名"], r["テキストファイルURL"]))
    print(f"対象 {len(todo)} 作品 (検証用の著者 {len(test_authors)} 人を除く)", flush=True)
    with open(os.path.join(OUT, "works-kyuji.tsv" if KYUJI else "works.tsv"), "w", encoding="utf-8") as f:
        for w in todo: f.write("\t".join(w) + "\n")
    done = fail = 0
    for k, (wid, author, title, url) in enumerate(todo):
        dst = os.path.join(OUT, SUB, wid + ".txt"); raw = os.path.join(OUT, RAW, wid + ".txt")
        if os.path.exists(raw):
            if not os.path.exists(dst): open(dst, "w", encoding="utf-8").write(clean(open(raw, encoding="utf-8").read()))
            done += 1; continue
        try:
            if MAX_MB:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=60) as r:
                    size = int(r.headers.get("Content-Length") or 0)
                if size > MAX_MB * 1e6: fail += 1; print(f"  飛ばす {wid} {title}: {size / 1e6:.1f} MB", flush=True); continue
            z = zipfile.ZipFile(io.BytesIO(get(url)))
            name = next(n for n in z.namelist() if n.lower().endswith(".txt"))
            t = z.read(name).decode("cp932", errors="replace").replace("\r\n", "\n")
            open(raw, "w", encoding="utf-8").write(t)
            if not os.path.exists(dst): open(dst, "w", encoding="utf-8").write(clean(t))
            done += 1
        except Exception as e:
            fail += 1; print(f"  失敗 {wid} {title}: {e}", flush=True)
        time.sleep(0.4)
        if (k + 1) % 250 == 0: print(f"  {k + 1}/{len(todo)} (取得 {done}, 失敗 {fail})", flush=True)
    print(f"完了: 取得 {done}, 失敗 {fail}", flush=True)


if __name__ == "__main__":
    main()
