#!/usr/bin/env python3
"""run.py — 拡張機能を本物のブラウザ(ヘッドレス)に入れて確かめる。content.js・explain.js・background.js・service-worker.js を直したら走らせる。

  python3 browser-test/run.py                      # Firefox と Chrome で全部(8 スレッドで 4 分、4 スレッドで 8 分ほど)
  python3 browser-test/run.py --browser firefox    # 片方だけ
  python3 browser-test/run.py --only basic         # 種類だけ: basic(設定・戻る・背景の停止など) / cases(頁の書き換へ 136 通り) / random(乱数で重ねた書き換へ)
  python3 browser-test/run.py --only cases --names rx6,un_text
  python3 browser-test/run.py --only random --seed 123 --sets N,X --rounds 25     # 同じ seed なら同じ操作になる
  python3 browser-test/run.py --ext OLD.xpi ...    # 別の版で走らせる(前からの食ひ違ひかどうかを見る。0.11.0 までは Chrome で動かないので --browser firefox)
  python3 browser-test/run.py --old OLD.xpi        # 前の版からの更新も確かめる(Firefox)

要る物: Python 3.9 以降、npm install、Firefox 140 以降か Chrome 148 以降。自分の Firefox・Chrome には触らない。
random の食ひ違ひは、すぐに誤りとは限らない。知られてゐるのは:
  * <rt> の中で語を割る。割るのと書き足しが同じ瞬間に起きる(切つた後に 1 語残る)
  * s_mark・s_split の後の f_data など: 印を付ける所を字数で決めるので、綴りの長さが変はる文では、二つの木で違ふ所に付く(試験の方の都合)
はつきりしない時は、--ext で前の版と同じ seed を比べる。random だけの食ひ違ひでは、終了コードは 0 のまま。
"""
import argparse, collections, functools, http.server, json, os, random, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); sys.path.insert(0, HERE)
from browsers import Chrome, Firefox, wait

# 直さないと決めたもの(名 → ブラウザ)
KNOWN = {"rx7": ("firefox", "chrome"),      # 頁が自分の変換後の innerHTML を入れ直してから、一字づつ書き換へる
         "formn": ("chrome",)}              # <form> の中に nodeType といふ名の欄がある。Chrome では、それが form.nodeType を隠す
SETS = {
    "F": "f_data f_text f_html f_grow f_growtext f_same f_flip f_replw f_replc b_move b_sortnodes b_reuse b_rows s_detach",
    "A": "f_data f_text f_html a_data a_type a_text a_typetext a_html a_typehtml a_append a_stream a_adj",
    "S": "f_data f_text f_html s_split s_mark s_unmark s_norm s_rewrite s_retext s_clone s_order b_move b_rewrite",
    "U": "f_html f_data h_split a_data a_append b_move u_text u_textn u_outer u_nodes u_nodesn",
    "W": "f_html f_data h_split h_twice h_ins h_insblk w_wrap w_wrapadd a_append a_adj b_reup s_clone b_move b_sortnodes",
    "C": "f_html f_text c_append c_span c_two c_mix a_append a_data h_split s_detach",
    "X": "f_html h_split x_rminl x_rmtext x_erase h_ins a_append b_movein",
    "I": "f_html h_split r_flip r_all r_empty r_one f_data f_same h_twice f_replw f_replc s_detach",
    "N": "f_html h_split s_norm s_split s_mark s_unmark a_append c_two a_text a_html",
    "J": "k_type k_per k_jq k_rep k_clone k_put k_det k_grow",
}
SETS["all"] = " ".join(sorted({o for v in SETS.values() for o in v.split()} - {"k_type", "k_per", "k_jq", "k_rep", "k_clone", "k_put", "k_det", "k_grow"}))
cut = lambda s: s if len(s) < 200 else s[:60] + " … " + s[-120:]


class Out:
    """一つの仕事の結果。ok(名, 今, 期待) で比べる"""
    def __init__(self): self.n = self.bad = 0; self.lines = []
    def say(self, s): self.lines.append(s)
    def ok(self, name, got, want):
        self.n += 1
        if got != want: self.bad += 1; self.say(f"✗ {name}\n     今   {cut(str(got))}\n     期待 {cut(str(want))}")


def text(b, tab, i="a"): return b.page(tab, f"return (document.getElementById('{i}') || {{}}).textContent || ''")
def converted(b, tab):
    """初めの変換を待つ。始まらなければ止める(変換しない頁どうしを比べると、同じになつてしまふ)"""
    if not wait(lambda: "だつた" in text(b, tab), 40): raise RuntimeError("変換が始まらない(拡張機能が動いてゐない)")


def reference(b, url, blocks):
    """現代文の HTML の一覧を、新しい頁で初めから変換した字"""
    tab = b.open(url + "ref.html"); b.page(tab, f"localStorage.setItem('ref', {json.dumps(''.join('<div class=x>' + h + '</div>' for h in blocks))})")
    b.nav(tab, url + "ref.html"); converted(b, tab); last, since = None, time.time()
    while time.time() - since < 1.5:
        v = b.page(tab, "return [...document.querySelectorAll('.x')].map(view); function view(e) { return e.children.length && [...e.children].every(x => /^(P|DIV|BUTTON|UL|SECTION)$/.test(x.tagName)) ? [...e.children].map(x => x.textContent).join(' | ') : e.textContent }")
        if v != last: last, since = v, time.time()
        time.sleep(.2)
    b.page(tab, "localStorage.clear()"); b.close_tab(tab); return last


# ---- 頁の書き換へを一つづつ
def cases(b, url, out, names):
    pop = b.popup()
    for k in range(0, len(names), 10):
        part = names[k:k + 10]; tabs = {n: b.open(url + "cases.html") for n in part}
        for t in tabs.values(): converted(b, t)
        for n, t in tabs.items(): b.page(t, f"go('{n}')")
        for t in tabs.values(): wait(lambda: b.page(t, "return document.body.dataset.done"), 40)
        time.sleep(1.5)
        got = {n: b.page(t, "return [view(z), view(twin), [...twin.children].map(x => x.outerHTML).join('')]") for n, t in tabs.items()}
        want = dict(zip(part, reference(b, url, [got[n][2] for n in part])))
        for n, t in tabs.items():
            b.front(t); time.sleep(.1); b.click(pop, "enabled"); off = wait(lambda: (lambda v: v if v == got[n][1] else None)(b.page(t, "return view(z)")), 2) or b.page(t, "return view(z)")
            time.sleep(.2); off2 = b.page(t, "return view(z)"); b.click(pop, "enabled")
            on2 = wait(lambda: (lambda v: v if v == want[n] else None)(b.page(t, "return view(z)")), 3) or b.page(t, "return view(z)")
            r = (got[n][0], off, off2, on2); w = (want[n], got[n][1], got[n][1], want[n])
            if b.name in KNOWN.get(n, ()): out.say(f"  {n}: 知られてゐる食ひ違ひ{'' if r != w else 'だつたが、直つてゐる(KNOWN から外す)'}"); continue
            for what, x, y in zip(("変換", "切つた時", "切つて少し後", "入れ直した時"), r, w): out.ok(f"{n} {what}", x, y)
            b.close_tab(t)


# ---- 乱数で重ねた書き換へ
def rand(b, url, out, name, seed, rounds):
    ops = SETS[name].split(); pop = b.popup(); tab = b.open(url + "random.html?nohist" + ("&rich" if name == "J" else "")); converted(b, tab)
    def switch(): b.click(pop, "enabled"); time.sleep(.35)
    b.page(tab, f"init({seed}); await quiet();"); on, snaps, bad, st = True, [], [], collections.Counter()
    for i in range(rounds):
        r = b.page(tab, f"return await round({seed * 1000 + i}, {json.dumps(ops)}, {str(on).lower()})")
        if on: snaps.append(r)
        if i % 5 != 4: continue
        switch(); on = not on
        if on: b.page(tab, "await quiet(true)"); continue
        v = b.page(tab, "await quiet(); return { live: texts(live), mod: texts(twin), log: LOG.map((l) => l.slice(-6)) }")
        for k, (x, y, log) in enumerate(zip(v["live"], v["mod"], v["log"])):
            st["切つた時"] += 1
            if x != y:
                bad.append(("切つた時", x, y, log))
                if name != "J": b.page(tab, f"reset({k}, twin.children[{k}].innerHTML)")
    if not on: switch()
    want = iter(reference(b, url, ["<p>" + h + "</p>" for s in snaps for h in s["twin"]])); seen = set()
    for s in snaps:
        for x, log in zip(s["live"], s["log"]):
            y = next(want); st["変換"] += 1
            if x != y and (x, y) not in seen: seen.add((x, y)); bad.append(("変換", x, y, log))
    out.n += sum(st.values()); out.say(f"  random {name} seed {seed}: 変換 {st['変換']}・切つた時 {st['切つた時']} のうち、食ひ違ひ {len(bad)}")
    for what, x, y, log in bad: out.say(f"  △ {what}\n     今   {cut(x)}\n     期待 {cut(y)}\n     操作 {log}")


# ---- 設定・サイトごとの切り替へ・戻る・背景の停止・変換の訳・モデルの取り込み・入れ直し
def basic(b, url, out, ext, old):
    ORIG, CONV = "今日は良い天気だったので、友達と川へ行った。", "今日は良い天気だつたので、友達と川へ行つた。"
    page = url + "page.html"; A = b.open(page); converted(b, A); P = b.popup(); b.front(A)
    def until(want, i="a", t=6): wait(lambda: text(b, A, i) == want, t); return text(b, A, i)
    b.ext(P, "location.reload()"); time.sleep(1.2)                  # 今のタブが頁になつてから読み直すと、サイトの名前が出る
    out.ok("本文", text(b, A), CONV); out.ok("ルビ", text(b, A, "r"), "随分ずいぶん・泥鰌どぢやう"); out.ok("名前", text(b, A, "m"), "ゐのうへさんは福島県いはき市のをがは歯科へ行つた。")
    out.ok("語の見分け", until("台所からくわじになつて、消防車が来た。", "s"), "台所からくわじになつて、消防車が来た。"); out.ok("触らない所", b.page(A, "return document.getElementById('x').textContent"), "使いたい" * 3)
    out.ok("サイトの名前", b.ext(P, "document.getElementById('site').textContent"), "127.0.0.1")
    b.click(P, "siteoff"); out.ok("このサイトでは変換しない", until(ORIG), ORIG); b.page(A, "document.getElementById('n').firstChild.nodeValue = '残りは8個だった。'"); time.sleep(.5); out.ok("切つてゐる間の書き換へ", text(b, A, "n"), "残りは8個だった。")
    b.click(P, "siteoff"); out.ok("入れ直す", [until(CONV), text(b, A, "n")], [CONV, "残りは8個だつた。"])
    pick = lambda v: b.ext(P, f"document.querySelector('input[value={v}]').click()"); K = CONV.replace("気", "氣")
    pick("prewar"); out.ok("書き方: 戦前の本", until(K), K); pick("standard"); out.ok("書き方: 標準", until(CONV), CONV)
    b.click(P, "enabled"); out.ok("全体を切る", until(ORIG), ORIG); b.click(P, "enabled"); out.ok("全体を入れる", until(CONV), CONV)
    b.click(P, "explain"); size = lambda: b.page(A, "return CSS.highlights.has('seikana-kun') ? CSS.highlights.get('seikana-kun').size : 0"); out.ok("変換の訳の色", bool(wait(lambda: size() > 3, 5)), True)
    P = b.popup(); b.front(A); b.click(P, "explain")                # 設定の画面は、ボタンを押すと自分で閉ぢる
    wait(lambda: not size(), 5); out.ok("訳を見るのをやめる", [size(), text(b, A)], [0, CONV])
    b.stop_background(); b.page(A, "document.getElementById('n').firstChild.nodeValue = '残りは7個だった。'"); out.ok("背景を止めた後の変換", until("残りは7個だつた。", "n", 15), "残りは7個だつた。")
    for d in (0, .1, .4):                                            # 変換を待つ間に離れた頁へ、「戻る」で戻る
        T = b.open(page + "?1"); converted(b, T); b.stop_background(); b.nav(T, page + "?2"); time.sleep(d); b.nav(T, page + "?3"); converted(b, T); b.back(T)
        wait(lambda: text(b, T) == CONV, 10); out.ok(f"{d} 秒で離れて戻る", text(b, T), CONV); b.close_tab(T)
    M = b.popup("src/models.html"); b.file(M, "file", os.path.join(ROOT, "data/test-model.skm")); state = lambda: b.ext(M, "document.getElementById('state').textContent") or ""
    wait(lambda: state().startswith("取り込みました"), 20); out.ok("モデルの取り込み", state()[:7], "取り込みました"); b.click(M, "remove"); time.sleep(.5); b.close_tab(M)
    if b.name != "firefox": return
    G = lambda: b.page(A, "return document.body.textContent"); before = G()
    b.install(ext); time.sleep(5); out.ok("入れ直しても二重に変換しない", G(), before)
    b.addon("await a.disable(); await a.enable();"); time.sleep(5); out.ok("無効にして有効にしても", G(), before)
    if not old: return
    b2 = Firefox(old, os.path.dirname(b.dir))
    try:
        A2 = b2.open(page); converted(b2, A2); before = b2.page(A2, "return document.body.textContent"); b2.install(ext); time.sleep(6)
        out.ok("前の版からの更新: 開いてゐる頁", b2.page(A2, "return document.body.textContent"), before); T = b2.open(page + "?1"); converted(b2, T); out.ok("更新の後に開いた頁", text(b2, T), CONV)
    finally: b2.close()


def package(tmp, src):
    """(Firefox 用の .xpi, Chrome 用のフォルダ)。src を渡さなければ、今のファイルから作る"""
    x = os.path.join(tmp, "ext.xpi"); d = os.path.join(tmp, "ext")
    if src and os.path.isdir(src): shutil.make_archive(x, "zip", src); os.rename(x + ".zip", x)
    elif src: shutil.copy(src, x)
    else:
        r = subprocess.run(["npx", "web-ext", "build", "--artifacts-dir", tmp, "--filename", "ext.zip", "--overwrite-dest"], cwd=ROOT, capture_output=True, text=True)
        if r.returncode: sys.exit("web-ext build が失敗した(npm install は済んでゐるか):\n" + r.stdout[-800:] + r.stderr[-800:])
        os.rename(os.path.join(tmp, "ext.zip"), x)
    zipfile.ZipFile(x).extractall(d); return x, d


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--browser", choices=["firefox", "chrome"]); ap.add_argument("--only", choices=["basic", "cases", "random"]); ap.add_argument("--names"); ap.add_argument("--ext"); ap.add_argument("--old")
    ap.add_argument("--seed", type=int, default=random.randrange(1, 100000)); ap.add_argument("--sets", default=",".join(SETS)); ap.add_argument("--rounds", type=int, default=20)
    ap.add_argument("--jobs", type=int, default=max(1, min(5, (os.cpu_count() or 2) * 2 // 3))); o = ap.parse_args()
    use = [c for c in (Firefox, Chrome) if o.browser in (None, c.name)]
    for c in list(use):
        if not c.exe(): print(f"{c.name} が見つからないので飛ばす(環境変数 {c.name.upper()} で指せる)"); use.remove(c)
    if not use: sys.exit(1)
    tmp = tempfile.mkdtemp(prefix="seikana-test-"); t0 = time.time()
    class H(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=os.path.join(HERE, "www"))); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/"
    try:
        xpi, folder = package(tmp, o.ext); src = open(os.path.join(HERE, "www/cases.js"), encoding="utf-8").read()
        names = o.names.split(",") if o.names else re.findall(r"^ ([a-z]\w*):\{h:", src, re.M); jobs = []
        for c in use:
            if o.only in (None, "basic") and not o.names: jobs.append((c, "basic", lambda b, out: basic(b, url, out, xpi, o.old)))
            if o.only in (None, "cases"):
                m = max(1, min(5, len(names) // 8))
                for k in range(m): jobs.append((c, f"cases {k + 1}/{m}", lambda b, out, p=names[k::m]: cases(b, url, out, p)))
            if o.only in (None, "random") and not o.names:
                for k, s in enumerate(o.sets.split(",")): jobs.append((c, f"random {s}", lambda b, out, s=s, k=k: rand(b, url, out, s, o.seed + k, o.rounds)))
        print(f"{len(jobs)} 件を {o.jobs} つづつ({'・'.join(c.name for c in use)}、seed {o.seed})", flush=True); total = collections.Counter()

        def run(job):
            c, name, fn = job; out = Out(); b = None; t = time.time()
            try: b = c(xpi if c is Firefox else folder, tmp); fn(b, out)
            except Exception as e: out.bad += 1; out.say(f"✗ 途中で止まつた: {type(e).__name__} {str(e)[:300]}")
            finally:
                if b: b.close()
            total["n"] += out.n; total["bad"] += out.bad
            print(f"{'✗' if out.bad else '✓'} {c.name} {name}: {out.n} 件({time.time() - t:.0f} 秒)" + "".join("\n" + l for l in out.lines), flush=True)
        with ThreadPoolExecutor(o.jobs) as ex: list(ex.map(run, jobs))
        print(f"\n{'✗ ' + str(total['bad']) + ' 件の食ひ違ひ' if total['bad'] else 'すべて期待どおり'}({total['n']} 件、{time.time() - t0:.0f} 秒)"); sys.exit(1 if total["bad"] else 0)
    finally: srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__": main()
