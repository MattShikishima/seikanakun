#!/usr/bin/env python3
"""run.py — 拡張機能を本物のブラウザ(ヘッドレス)に入れて確かめる。content.js・explain.js・background.js・service-worker.js を直したら走らせる。

  python3 browser-test/run.py                      # Firefox と Chrome で全部(8 スレッドで 7 分、4 スレッドで 17 分ほど)
  python3 browser-test/run.py --browser firefox    # 片方だけ
  python3 browser-test/run.py --only basic         # 種類だけ: basic(設定・戻る・背景の停止など) / frames(枠 iframe の中) / langs(言葉の印と旧字体) / signs(変体仮名のフォント) / web(ウェブ版の画面) / cases(頁の書き換へ 151 通り。変体仮名の一番多い書き方でも) / random(乱数で重ねた書き換へ)
  python3 browser-test/run.py --only cases --names rx6,un_text
  python3 browser-test/run.py --only random --seed 123 --sets N,X --rounds 25     # 同じ seed なら同じ操作になる
  python3 browser-test/run.py --only cases --hentai edo                           # cases・random を、その書き方の変体仮名で(src/engine/hentai.js の表の名。"" なら使はずに)
  python3 browser-test/run.py --ext OLD.xpi ...    # 別の版で走らせる(前からの食ひ違ひかどうかを見る。0.11.0 までは Chrome で動かないので --browser firefox)
  python3 browser-test/run.py --old OLD.xpi        # 前の版からの更新も確かめる(Firefox)

要る物: Python 3.9 以降、npm install、Firefox 153 以降か Chrome 148 以降。自分の Firefox・Chrome には触らない。Windows での動かし方は docs/development.md「コマンド」。
random の食ひ違ひは、すぐに誤りとは限らない。知られてゐるのは:
  * <rt> の中で語を割る。割るのと書き足しが同じ瞬間に起きる(切つた後に 1 語残る)
  * s_mark・s_split の後の f_data など: 印を付ける所を字数で決めるので、綴りの長さが変はる文では、二つの木で違ふ所に付く(試験の方の都合)
はつきりしない時は、--ext で前の版と同じ seed を比べる。random だけの食ひ違ひでは、終了コードは 0 のまま。
"""
import argparse, collections, functools, html, http.server, json, os, random, re, shutil, subprocess, sys, tempfile, threading, time, unicodedata, urllib.parse, zipfile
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
    "E": "f_html h_split r_prep e_word e_text e_html",
    "J": "k_type k_per k_jq k_rep k_clone k_put k_det k_grow",
}
SETS["all"] = " ".join(sorted({o for v in SETS.values() for o in v.split()} - {"k_type", "k_per", "k_jq", "k_rep", "k_clone", "k_put", "k_det", "k_grow"}))
def tables():
    """変体仮名の表(src/engine/hentai.js の STYLES)→ {書き方: {字: 仮名}}"""
    s = open(os.path.join(ROOT, "src/engine/hentai.js"), encoding="utf-8").read(); s = s[s.index("const STYLES"):]; s = s[:s.index("\n  };")]; p = re.split(r"^    (\w+): \{", s, flags=re.M)
    return {n: {c: unicodedata.normalize("NFD", k)[0] for k, row in re.findall(r'"(\w)": (\{[^{}]*\}|"[^"]*")', t) for c in re.findall("[\U0001B001-\U0001B11E]", row)} for n, t in zip(p[1::2], p[2::2])}
STYLES = tables(); SG = "".join(k + c for c, k in {c: k for t in STYLES.values() for c, k in t.items()}.items())      # SG: 仮名と字の組(signs.html が使ふ)
DENSE = "edo"       # cases の二度目に使ふ書き方。字の種類も数も一番多く、だ・た・す など、語の終はりの仮名も変はる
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
    if not wait(lambda: "だった" not in (text(b, tab) or "だった"), 40): raise RuntimeError("変換が始まらない(拡張機能が動いてゐない)")


def plain(b, old_ext):
    """漢字を今のままにする(書き方「仮名だけ」)。初めて入れた時の「標準」では、期待する字の漢字まで変はる。前の版(--ext)でも同じになるやうに、設定を直に書く"""
    P = b.popup()
    if not old_ext: wait(lambda: b.ext(P, "browser.storage.local.get(null).then((r) => 'kyuji' in r)"), 20)      # 「標準」が書かれてから
    b.ext(P, "browser.storage.local.set({ kata: true, kyuji: false, oldwords: false, common: false, odoriji: false }).then(() => 1)"); b.close_tab(P)


def dress(b, url, style):
    """変体仮名の書き方を決める(この後に開いた頁で効く)。その書き方を知らない版では止める"""
    P = b.popup(); b.ext(P, f"browser.storage.local.set({{ hentaigana: '{style}' }}).then(() => 1)"); b.close_tab(P)
    if style: T = b.open(url + "cases.html"); converted(b, T); v = text(b, T); b.close_tab(T)
    if style and not set(v) & set(STYLES[style]): raise RuntimeError(f"変体仮名の「{style}」が効かない: {v}")


def picked(v):
    """設定の画面・ウェブ版の欄で、変体仮名の書き方を選ぶ式(0.14 まではラジオボタン)"""
    return f"((s) => {{ if (s) {{ s.value = '{v}'; s.dispatchEvent(new Event('change')); }} else document.querySelector('input[name=hentaigana][value=\"{v}\"]').click(); }})(document.querySelector('select#hentaigana'))"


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
    if snaps and snaps[-1]["lost"]: out.say(f"  △ 見張りの字が {snaps[-1]['lost']} 度、20 秒待つても変はらなかつた")
    for what, x, y, log in bad: out.say(f"  △ {what}\n     今   {cut(x)}\n     期待 {cut(y)}\n     操作 {log}")


# ---- 設定・サイトごとの切り替へ・戻る・背景の停止・変換の訳・モデルの取り込み・入れ直し
def basic(b, url, out, ext, old, old_ext):
    ORIG, CONV = "今日は良い天気だったので、友達と川へ行った。", "今日は良い天気だつたので、友達と川へ行つた。"
    page = url + "page.html"; A = b.open(page); converted(b, A); P = b.popup(); b.front(A); K = CONV.replace("気", "氣")
    def until(want, i="a", t=6): wait(lambda: text(b, A, i) == want, t); return text(b, A, i)
    chosen = "(document.querySelector('input[name=preset]:checked') || {}).value"; pick = lambda v: b.ext(P, f"document.querySelector('input[value={v}]').click()")
    if not old_ext: out.ok("初めて入れた時は「標準」", [until(K), b.ext(P, chosen)], [K, "standard"]); pick("kana"); out.ok("書き方: 仮名だけ", until(CONV), CONV)
    else: plain(b, True); b.nav(A, page); converted(b, A)
    b.ext(P, "location.reload()"); time.sleep(1.2)                  # 今のタブが頁になつてから読み直すと、サイトの名前が出る
    out.ok("本文", text(b, A), CONV); out.ok("ルビ", text(b, A, "r"), "随分ずいぶん・泥鰌どぢやう"); out.ok("名前", text(b, A, "m"), "ゐのうへさんは福島県いはき市のをがは歯科へ行つた。")
    out.ok("語の見分け", until("台所からくわじになつて、消防車が来た。", "s"), "台所からくわじになつて、消防車が来た。"); out.ok("触らない所", b.page(A, "return document.getElementById('x').textContent"), "使いたい" * 3)
    # 見えてゐる字を読んで、一字づつ終はりへ送る頁(電光掲示板)。語を途中で切るので、一周した時に、字の減つたり変はつたりしてゐないか
    r = b.page(A, "const p = document.createElement('p'), zz = (ms) => new Promise((ok) => setTimeout(ok, ms)); p.textContent = 'きょうは雨が降るだろう。帰るでしょう。'; document.body.append(p); for (let i = 0; i < 100 && !p.textContent.includes('けふ'); i++) await zz(50); const s = p.textContent; for (const c of s) { p.textContent = p.textContent.slice(1) + p.textContent[0]; await zz(80) } await zz(500); const t = p.textContent; p.remove(); return [s, t]")
    out.ok("一字づつ送る字", r, ["けふは雨が降るだらう。帰るでせう。"] * 2)
    out.ok("サイトの名前", b.ext(P, "document.getElementById('site').textContent"), "127.0.0.1")
    b.click(P, "siteoff"); out.ok("このサイトでは変換しない", until(ORIG), ORIG); b.page(A, "document.getElementById('n').firstChild.nodeValue = '残りは8個だった。'"); time.sleep(.5); out.ok("切つてゐる間の書き換へ", text(b, A, "n"), "残りは8個だった。")
    b.click(P, "siteoff"); out.ok("入れ直す", [until(CONV), text(b, A, "n")], [CONV, "残りは8個だつた。"])
    if not old_ext:
        # 保存の前に storage を読むと、返事を待つ間に窓が閉ぢた時に、選んだ設定が失はれる(popup.js の save)。読んでも返事が来ないやうにして確かめる
        b.ext(P, "(() => { browser.storage.local.get = () => new Promise(() => {}); return 1; })()"); pick("standard"); got = [until(K)]; b.click(P, "siteoff"); got.append(until(ORIG)); b.click(P, "siteoff"); got.append(until(K)); pick("kana"); got.append(until(CONV))
        out.ok("storage の返事を待たずに保存する", got, [K, ORIG, K, CONV]); b.ext(P, "location.reload()"); time.sleep(1.2)
        pick("prewar"); out.ok("書き方: 戦前の本", [until(K), until("隨分ずゐぶん・泥鰌どぜう", "r")], [K, "隨分ずゐぶん・泥鰌どぜう"]); pick("standard"); out.ok("書き方: 標準", [until("隨分ずいぶん・泥鰌どぢやう", "r"), until(K)], ["隨分ずいぶん・泥鰌どぢやう", K])
        # 漢字だけ・小さい仮名を使ふ。「平仮名をどこまで直すか」の欄は、平仮名を変へない時は働かない
        KO, KM = ORIG.replace("気", "氣"), "ゐのうへさんは福島縣いはき市のをがは齒科へ行った。"; gray = lambda: b.ext(P, "[...document.querySelectorAll('input[type=checkbox]:disabled')].map((e) => e.id)")
        pick("kanji"); out.ok("書き方: 漢字だけ", [until(KO), until("隨分ずいぶん・泥鰌どじょう", "r"), gray()], [KO, "隨分ずいぶん・泥鰌どじょう", ["model", "names", "sense", "small"]])
        pick("standard"); b.click(P, "small"); out.ok("小さい仮名を使ふ", [until(KM, "m"), text(b, A), until("隨分ずいぶん・泥鰌どぢゃう", "r"), b.ext(P, chosen), gray()], [KM, KO, "隨分ずいぶん・泥鰌どぢゃう", "standard", []])
        if b.name == "firefox":                                       # 小さい仮名の残る頁に入れ直しても、変換した字を元の字と思はない
            G0 = b.page(A, "return document.body.textContent"); b.install(ext); time.sleep(5); out.ok("小さい仮名を残した頁に入れ直しても二重に変換しない", b.page(A, "return document.body.textContent"), G0)
            b.nav(A, page); P = b.popup(); b.front(A); b.ext(P, "location.reload()"); time.sleep(1.2); out.ok("読み直せば、また変換する", until(KM, "m", 12), KM)
            # 設定を別の頁で戻してから入れ直しても、前に変換した頁はそのまま(popup.js の mixed)
            G1 = b.page(A, "return document.body.textContent"); B = b.open(page); b.front(B); b.click(P, "small"); wait(lambda: text(b, B) == K, 8); time.sleep(.5); out.ok("別の頁で設定を戻す", [text(b, B), text(b, A, "m")], [K, KM])
            b.install(ext); time.sleep(5); out.ok("設定を戻した後に入れ直しても二重に変換しない", b.page(A, "return document.body.textContent"), G1)
            b.nav(A, page); P = b.popup(); b.front(A); b.ext(P, "location.reload()"); time.sleep(1.2); out.ok("読み直せば、今の設定で変換する", until(K, t=12), K); b.click(P, "small"); until(KM, "m")
        b.click(P, "small"); out.ok("小さい仮名を使ふのをやめる", until(K), K)
        pick("kana"); out.ok("書き方: 仮名だけに戻す", until(CONV), CONV)
    b.click(P, "enabled"); out.ok("全体を切る", until(ORIG), ORIG); b.click(P, "enabled"); out.ok("全体を入れる", until(CONV), CONV)
    b.click(P, "explain"); size = lambda: b.page(A, "return CSS.highlights.has('seikana-kun') ? CSS.highlights.get('seikana-kun').size : 0"); out.ok("変換の訳の色", bool(wait(lambda: size() > 3, 5)), True)
    P = b.popup(); b.front(A); b.click(P, "explain")                # 設定の画面は、ボタンを押すと自分で閉ぢる
    wait(lambda: not size(), 5); out.ok("訳を見るのをやめる", [size(), text(b, A)], [0, CONV])
    b.stop_background(); b.page(A, "document.getElementById('n').firstChild.nodeValue = '残りは7個だった。'"); out.ok("背景を止めた後の変換", until("残りは7個だつた。", "n", 15), "残りは7個だつた。")
    P = b.popup(); hentai = lambda v: b.ext(P, f"browser.storage.local.set({{ hentaigana: '{v}' }}).then(() => 1)"); CH = CONV.replace("今日は", "今日\U0001B09E")
    for d, v, want in ((0, "", CONV), (.1, "", CONV), (.4, "", CONV), (0, "meiji", CH), (.25, "meiji", CH), (.4, "meiji", CH)):      # 変換を待つ間に離れた頁へ、「戻る」で戻る。変体仮名では、フォントの返事も失はれる
        if v and old_ext: continue
        hentai(v); T = b.open(page + "?1"); converted(b, T); b.stop_background(); b.nav(T, page + "?2"); time.sleep(d); b.nav(T, page + "?3"); converted(b, T); b.back(T)
        wait(lambda: text(b, T) == want, 10); out.ok(f"{d} 秒で離れて戻る {v}", text(b, T), want); b.close_tab(T)
    hentai("")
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
        out.ok("前の版からの更新: 開いてゐる頁", b2.page(A2, "return document.body.textContent"), before); T = b2.open(page + "?1"); converted(b2, T); new = since14(old); out.ok("更新の後に開いた頁", text(b2, T), K if new else CONV)
        P = b2.popup(); out.ok("更新しても、書き方は変はらず、何も保存しない", [b2.ext(P, chosen), b2.ext(P, "browser.storage.local.get(null).then((r) => Object.keys(r).sort())")], ["standard", ["kata", "kyuji", "oldwords"]] if new else ["kana", []])
    finally: b2.close()


def undo(b, url, out):
    """変へた字を元に戻し続ける頁(ほかの拡張機能)。ちらつき続けず、戻されなくなつてから変換するか"""
    state = lambda t: b.page(t, "return state()"); O = b.open(url + "undo.html?once"); converted(b, O)
    wait(lambda: not state(O)["left"], 5); b.page(O, "await redo()"); wait(lambda: not state(O)["left"], 1.5); out.ok("一覧を一度だけ作り直す頁は、待たせない", [state(O)["left"], state(O)["rows"]], [0, 40])
    N = b.open(url + "undo.html?now"); W = b.open(url + "undo.html?watch")      # W を最後に(前に)開く。後ろのタブでは、Firefox が頁の時計を一秒に一度まで遅らせる
    done = lambda: (lambda s: s["rows"] == 12 and not s["left"] and s["quiet"] > 5000)(state(W)); wait(done, 25, .5); s = state(W)
    out.ok("見回つて戻す頁: 終はりには変換した字で落ち着く", [s["rows"], s["left"], s["quiet"] > 5000], [12, 0, True]); out.ok("見回つて戻す頁: 戻された回数", s["most"] if s["most"] > 20 else "20 回まで", "20 回まで")
    few = lambda n: "ほとんどいつも" if n >= 32 else f"{n} / 40"
    for node, how in (("false", ""), ("true", "(nodeValue)")):
        T = b.open(url + "undo.html?own"); converted(b, T); wait(lambda: b.page(T, "return hud.textContent !== SAY"), 5); r = b.page(T, f"return await own({node})")
        out.ok("一秒ごとに同じ字を書き直す所" + how, few(r["beat"]), few(40)); out.ok("ほかの所が書き直され続けてゐる間の、二度書き直した所" + how, few(r["log"]), few(40)); out.ok("休む間によその塊へ移した字" + how, few(r["move"]), few(40))
        out.ok("0.1 秒ごとに書き直す所は休ませておき、止まつたら変換する" + how, [r["hud"] if r["hud"] > 4 else "4 回まで", r["end"]], ["4 回まで", True])
    s = state(N); out.ok("すぐに戻す頁: 戻された回数", s["most"] if not 1 <= s["most"] <= 20 else "20 回まで", "20 回まで")


def since14(xpi):
    """初めて入れた時に「標準」を保存する版(0.14.0 から)か"""
    with zipfile.ZipFile(xpi) as z: return [int(x) for x in json.loads(z.read("manifest.json"))["version"].split(".")[:2]] >= [0, 14]


# ---- 前の版の設定のままで更新した時(--old に、署名済みの 0.13.0 から後の版)。前の書き方 → 更新の後の書き方・変体仮名・頁の字。0.14.0 からは、何も変はらない
UPDATES14 = {"kana": ("kana", "", "今日は良い天気だつたので、友達と川へ行つた。"), "standard": ("standard", "", "今日は良い天氣だつたので、友達と川へ行つた。"), "prewar": ("prewar", "", "今日は良い天氣だつたので、友達と川へ行つた。"),
             "meiji": ("standard", "meiji", "今日\U0001B09E良い天氣だつたので、友達と川へ行つた。")}
UPDATES = {"kana": ("", "", "今日は良い天気だつたので、友達と川へ行つた。"), "standard": ("kana", "", "今日は良い天気だつたので、友達と川へ行つた。"), "prewar": ("prewar", "", "今日は良い天氣だつたので、友達と川へ行つた。"),
           "meiji": ("prewar", "meiji", "今日\U0001B09E良い天氣だつたので、友達と川へ行つた。"), "hentaigana": ("kana", "meiji", "今日\U0001B09E良い天気だつたので、友達と川へ行つた。")}
def update(b, url, out, ext, way, want):
    P = b.popup(); b.ext(P, "document.getElementById('hentaigana').click()" if way == "hentaigana" else f"(() => {{ const i = document.querySelector('input[value={way}]'), s = document.getElementById('hentaigana'); if (i) return i.click(); s.value = '{way}'; s.dispatchEvent(new Event('change', {{ bubbles: true }})); }})()"); time.sleep(.6);      # 0.15.0 からは、変体仮名は選ぶ欄(select)
    was = b.ext(P, "browser.storage.local.get(null)"); b.close_tab(P)
    b.install(ext); time.sleep(2); T = b.open(url + "page.html"); wait(lambda: text(b, T) == want[2], 10); P = b.popup(); v = lambda n: b.ext(P, f"(document.querySelector('select#{n}, input[name={n}]:checked') || {{}}).value || ''")
    out.ok(f"{way} からの更新", [v("preset"), v("hentaigana"), text(b, T)], list(want)); out.ok("  保存してある設定", b.ext(P, "browser.storage.local.get(null)"), was)


# ---- 枠(iframe)の中。外の頁は 127.0.0.1、よその枠は localhost(番地が違えば、ブラウザは別のサイトと見る)
def frames(b, url, out, ext):
    far = url.replace("127.0.0.1", "localhost"); HO, HC = "今日は良い天気だったので、友達に会いに行った。", "今日は良い天気だつたので、友達に会ひに行つた。"; FO, FC = "枠の中でも、言う通りになった。", "枠の中でも、言ふ通りになつた。"
    js = lambda x: json.dumps(x, ensure_ascii=False)
    def add(t, attrs, load=True): return b.page(t, f"return await add({js(attrs)}, {js(load)})")
    def ask(t, path, code, ms=5000): return b.page(t, f"return await ask({js(path)}, {js(code)}, {ms})")
    def read(t, path): return ask(t, path, "return text()")
    def until(fn, want, t=8):                                        # 合った時に読んだ値を返す(もう一度読むと、頁が書き直した所に当たることがある)
        v = []; wait(lambda: v.append(fn()) or v[-1] == want, t, .1); return v[-1]
    def panel(t): p = b.popup(); b.front(t); b.ext(p, "location.reload()"); time.sleep(1.2); return p      # 今のタブが頁になってから読み直す
    def inner(s, tail=""): return f"<meta charset=utf-8><p id=a>{s}</p><script src={url}frames.js></script>{tail}"
    A = b.open(url + "frames.html"); converted(b, A)

    # いろいろな枠。中の字は、枠の中の式(ask)か、同じ番地なら外から読む
    far1 = add(A, {"src": far + "frame.html"}); out.ok("よその番地の枠", until(lambda: read(A, [far1]), FC), FC)
    for name, attrs in {"同じ番地の枠": {"src": "frame.html"}, "srcdoc の枠": {"srcdoc": inner(FO)}, "sandbox の枠": {"src": far + "frame.html", "sandbox": "allow-scripts"}, "sandbox の srcdoc": {"srcdoc": inner(FO), "sandbox": "allow-scripts"},
                        "data: の枠": {"src": "data:text/html;charset=utf-8," + inner(FO)}}.items():
        i = add(A, attrs); out.ok(name, until(lambda: read(A, [i]), FC), FC)
    i = add(A, {"src": "frame.html", "sandbox": "allow-same-origin"}); out.ok("スクリプトの動かない sandbox", until(lambda: b.page(A, f"return all()[{i}].contentDocument.getElementById('a').textContent"), FC), FC)
    i = b.page(A, f"return await add({{ src: URL.createObjectURL(new Blob([{js(inner(FO))}], {{ type: 'text/html' }})) }})"); out.ok("blob: の枠", until(lambda: read(A, [i]), FC), FC)
    b.page(A, f"window.w = OPEN(''); await sleep(700); w.open(); w.write({js('<p>' + FO + '</p>')}); w.close();"); out.ok("後から書いた about:blank の枠", until(lambda: b.page(A, "return w.body.textContent"), FC), FC)
    ask(A, [far1], f"await add({{ src: {js(url + 'frame.html')} }})"); out.ok("枠の中の枠", until(lambda: read(A, [far1, 0]), FC), FC)
    i = add(A, {"src": far + "blank.html"}); ask(A, [i], f"setTimeout(() => {{ const p = document.createElement('p'); p.id = 'b'; document.body.append(p); let k = 0; const h = setInterval(() => {{ p.textContent = {js(FO)}.slice(0, ++k); if (k > 20) clearInterval(h); }}, 20); }}, 300)")
    out.ok("後から字の出る枠", until(lambda: ask(A, [i], "return text('b')"), FC), FC)
    S = b.open(url + "frameset.html"); out.ok("昔のフレームの頁", until(lambda: [read(S, [0]), read(S, [1])], [FC, FC]), [FC, FC]); b.close_tab(S)
    out.ok("外の頁はそのまま", text(b, A), HC)

    # 編集欄になっている枠の字は変えない(変えると、保存する文が変わる)。編集をやめた後も変えない: 保存の間だけ止める頁や、読むだけにして見せる頁がある(TinyMCE・CKEditor で確かめた)
    for k in ("body", "late", "shown", "design", "designlate", "rewritten", "readonly", "readonlylate"):
        b.page(A, f"window.d = await EDITORS.{k}({js('<p>' + FO + '</p>')})"); time.sleep(1.6); out.ok(f"編集欄の枠: {k}", b.page(A, "return d.body.textContent"), FO)
        out.ok(f"編集を止めた枠: {k}", b.page(A, "d.designMode = 'off'; d.body.contentEditable = 'false'; await sleep(500); const s = d.body.textContent; d.body.removeAttribute('contenteditable'); d.body.append('もう言うな。'); await sleep(500); return [s, d.body.textContent]"), [FO, FO + "もう言うな。"])
    out.ok("枠の中の一部だけの編集欄", b.page(A, f"""const d = OPEN({js(f'<div id=e>{FO}</div><p id=p>{FO}</p>')}), e = d.getElementById('e'), r = []; await until(() => d.body.textContent.split('ふ').length > 2);
        for (const v of ['true', 'false', 'inherit']) {{ e.contentEditable = v; await sleep(500); r.push(e.textContent, d.getElementById('p').textContent); }} return r"""), [FO, FC] * 3)

    # 頁が、変換した後の字を枠へ写す・枠から写す(printThis など)。もう一度変換しない(人間にならふ にならない)し、切れば元に戻る。移った枠・書き直した枠・隠した枠も
    WO, WC = "人間になろう。", "人間にならう。"; p, p2 = [js("<p>" + s + "</p>") for s in (WO, "友達になろう。")]
    # 編集を始めてから出来た編集欄(「編集」を押すと、字を編集欄で包む頁)にも、元の字を返す。外の頁でも
    for where, box in (("枠", "OPEN('<body>').body"), ("外の頁", "box()")):
        out.ok(f"後から出来た編集欄({where})", b.page(A, f"""const to = {box}, d = to.ownerDocument, r = [], put = () => {{ const p = d.createElement('p'); p.textContent = {js(FO)}; to.append(p); return p; }}, done = (p) => until(() => p.textContent.includes('ふ'));
            const a = put(); await done(a); a.contentEditable = 'true'; await sleep(400); r.push(a.textContent); a.remove();
            const c = put(); await done(c); const w = d.createElement('div'); w.contentEditable = 'true'; c.replaceWith(w); w.append(c); await sleep(400); r.push(w.textContent); w.remove();
            const e = put(); await done(e); const h = d.createElement('div'); h.innerHTML = '<div contenteditable=true>' + e.innerHTML + '</div>'; e.replaceWith(h); await sleep(400); r.push(h.textContent); h.remove(); return r"""), [FO] * 3)
    # 語の途中までを頼んだ答えが、書き足した後の答えより後に来ても、消さない
    out.ok("変換の間に書き足した枠", b.page(A, f"""const i = await add({{ src: 'blank.html' }}), d = all()[i].contentDocument, X = [['きょ', 'うは会えなかった。'], ['そうでしょ', 'う。']];
        d.body.innerHTML = X.map((x) => '<p class=x>' + x[0] + '</p>').join('') + {js('<p>' + FO * 3 + '</p>')}.repeat(60); await sleep(100); const ps = [...d.querySelectorAll('.x')]; ps.forEach((q, k) => q.append(X[k][1]));
        await until(() => d.body.lastChild.textContent.includes('言ふ'), 20000); await sleep(1500); return ps.map((q) => q.textContent)"""), ["けふは会へなかつた。", "さうでせう。"])
    b.page(A, f"""window.R = {{}}; const has = (n) => until(() => (n.body || n).textContent.includes('ならう')), put = (to, n) => {{ const c = to.ownerDocument.importNode(n, true); to.append(c); return c; }};
        box().insertAdjacentHTML('beforeend', '<div id=w>' + {p} + {p} + '</div>'); const [x, y] = document.getElementById('w').children; await has(x); await has(y);
        R.写し = put(OPEN('<body>').body, x); const e = R.直した写し = put(OPEN('<body>').body, x), m = OPEN('<body>'); m.body.append(y); await sleep(800); window.IN = y.textContent; e.textContent = e.textContent.replace('人間', '仲間'); box().append(y); R.行って戻る = y;
        const d = OPEN({p2}); await has(d); R.枠から枠へ = put(OPEN('<body>').body, d.body.firstChild); R.枠から頁へ = put(box(), d.body.firstChild);      // 頁の知らない文
        const o = OPEN({p}); await has(o); o.open(); o.write({p}); o.close(); R.書き直した枠 = o.body;
        const f = document.createElement('iframe'); box().append(f); f.contentDocument.body.innerHTML = {p}; await has(f.contentDocument); f.src = 'blank.html'; await new Promise((ok) => f.onload = ok); f.contentDocument.body.innerHTML = {p}; R.移った枠 = f.contentDocument.body;""")
    words = lambda: b.page(A, "return Object.values(R).map((n) => n.textContent)"); names = b.page(A, "return Object.keys(R)"); time.sleep(1); out.ok("枠へ移した字", b.page(A, "return IN"), WC); P = panel(A)
    for what, want in (("写した字", WC), ("切った時", WO), ("入れた時", WC), ("もう一度切った時", WO), ("もう一度入れた時", WC)):
        wants = [want.replace("人間", "友達" if n.startswith("枠から") else "仲間" if n.startswith("直した") else "人間") for n in names]; until(words, wants, 4); time.sleep(.3)
        for n, got, x in zip(names, words(), wants): out.ok(f"{n}: {what}", got, x)
        b.click(P, "enabled") if what != "もう一度入れた時" else None
    b.close_tab(P); b.front(A)
    for st in ("display:none", "width:0;height:0;border:0"):
        i = add(A, {"src": "frame.html", "style": st}); time.sleep(.8); seen = lambda: b.page(A, f"return all()[{i}].contentDocument.getElementById('a').textContent"); out.ok(f"見えない枠({st})", seen(), FO); b.page(A, f"all()[{i}].style = ''"); out.ok("  見せた時", until(seen, FC), FC)

    # 長い枠の変換の間に、外の頁の変換が通る
    out.ok("長い枠は外の頁を待たせない", b.page(A, f"""const i = await add({{ src: 'blank.html' }}), d = all()[i].contentDocument; d.body.innerHTML = {js('<p>' + FO * 12 + '</p>')}.repeat(400); await sleep(150);
        const a = document.getElementById('a'), last = () => d.body.lastChild.textContent.includes('言ふ'); a.textContent = '残りは2個だった。'; await until(() => a.textContent.includes('だつた'), 20000); const first = !last(); await until(last, 20000); return [first, a.textContent, d.body.lastChild.textContent]"""), [True, "残りは2個だつた。", FC * 12])
    b.close_tab(A)

    # 入り切りと書き方は、どの枠にも届く。サイトの名前は外の頁のもの
    A = b.open(url + "frames.html?" + far + "frame.html"); converted(b, A); ask(A, [0], f"await add({{ src: {js(url + 'frame.html')} }})"); P = panel(A)
    three = lambda t=None: [text(b, t or A), read(t or A, [0]), read(t or A, [0, 0])]; ON, OFF = [HC, FC, FC], [HO, FO, FO]
    out.ok("枠のある頁", until(three, ON), ON); out.ok("サイトの名前", b.ext(P, "document.getElementById('site').textContent"), "127.0.0.1")
    b.click(P, "enabled"); out.ok("全体を切る", until(three, OFF), OFF); add(A, {"src": far + "frame.html"}); time.sleep(.6); out.ok("切っている間に出来た枠", read(A, [1]), FO)
    b.click(P, "enabled"); out.ok("全体を入れる", until(lambda: three() + [read(A, [1])], ON + [FC]), ON + [FC])
    b.ext(P, "document.querySelector('input[value=prewar]').click()"); K = HC.replace("気", "氣").replace("会", "會"); out.ok("書き方も届く: 外の頁", until(lambda: text(b, A), K), K); ask(A, [0], "document.getElementById('a').append('国の学校へ行った。')"); out.ok("書き方も届く: 枠", until(lambda: "國の學校へ行つた。" in read(A, [0]), True), True)
    b.ext(P, "document.querySelector('input[value=kana]').click()"); ask(A, [0], "document.getElementById('a').lastChild.remove()"); out.ok("書き方を戻す", until(three, ON), ON)

    # このサイトでは変換しない: 枠の番地でなく、外の頁に従う
    b.click(P, "siteoff"); out.ok("サイトを切る", until(three, OFF), OFF)
    i = add(A, {"src": far + "frame.html"}); j = add(A, {"srcdoc": inner(FO)}); time.sleep(.8); out.ok("切ったサイトに後から出来た枠", [read(A, [i]), read(A, [j])], [FO, FO])
    b.stop_background(); i = add(A, {"src": far + "frame.html", "referrerpolicy": "no-referrer"}); time.sleep(3); out.ok("同じく、背景が止まっていて、枠から外の頁の名前が見えない時", read(A, [i]), FO)
    out.ok("同じく、頁の開いた about:blank の窓の中の枠", b.page(A, f"""const w = window.open('', 'w1', 'width=500,height=400'); await sleep(500); const [f, g] = [1, 2].map(() => w.document.createElement('iframe')); w.document.body.append(f); f.contentDocument.body.innerHTML = {js('<p>' + FO + '</p>')};
        g.src = {js(far + 'frame.html')}; w.document.body.append(g); await new Promise((ok) => g.onload = ok); await sleep(4000);      // 変換するとすれば、止めた背景が辞書を読み直してから
        const r = await new Promise((ok) => {{ addEventListener('message', (e) => {{ if (e.data && e.data.id === 'w') ok(e.data.r); }}); g.contentWindow.postMessage({{ id: 'w', rest: [], code: 'return text()' }}, '*'); setTimeout(ok, 3000, '答えない'); }}); const t = f.contentDocument.body.textContent; w.close(); return [t, r]"""), [FO, FO]); b.front(A)
    T = b.open(url + "frames.html?" + far + "frame.html"); ask(T, [0], f"await add({{ src: {js(url + 'frame.html')} }})"); time.sleep(1.5); out.ok("切ったサイトを開く", three(T), OFF); b.close_tab(T)
    T = b.open(far + "frames.html?" + url + "frame.html"); out.ok("切ったサイトの枠でも、ほかのサイトの頁の中では変換する", until(lambda: [text(b, T), read(T, [0])], [HC, FC]), [HC, FC]); b.close_tab(T)
    for u, want, name in ((url, FO, "切ったサイト"), (far, FC, "ほかのサイト")):      # 外の頁の読み込みが終わらないうちに、枠が先に読み終わる
        T = b.open("about:blank"); b.start(T, u + "frames.html?" + (far if u == url else url) + "frame.html&slow"); time.sleep(2.5); early = b.early(T, "ask([0], 'return text()')"); out.ok(f"外の頁が遅い({name}): 途中", early, ["loading", want])
        wait(lambda: b.page(T, "return document.readyState") == "complete", 8); time.sleep(.5); out.ok(f"外の頁が遅い({name}): 後", read(T, [0]), want); b.close_tab(T)
    b.front(A); b.click(P, "siteoff"); out.ok("サイトを入れる", until(lambda: three() + [read(A, [i])], ON + [FC]), ON + [FC])

    # 背景が止まった後に出来た枠・待つ間に外れた枠・待つ間に離れて「戻る」
    b.stop_background(); i = add(A, {"src": far + "frame.html"}); out.ok("背景を止めた後の枠", until(lambda: read(A, [i]), FC, 15), FC)
    for d in (0, 60, 250):
        b.stop_background(); b.page(A, f"const f = all()[{i}]; box().append(f); await sleep({d}); f.remove(); document.getElementById('a').textContent = '残りは{d}個だった。'"); out.ok(f"{d} ミリ秒で外した枠: 外の頁", until(lambda: text(b, A), f"残りは{d}個だつた。", 15), f"残りは{d}個だつた。")
        i = b.page(A, f"return await add({{ src: {js(far + 'frame.html')} }})"); out.ok(f"{d} ミリ秒で外した枠: 次の枠", until(lambda: read(A, [i]), FC, 15), FC)
    b.close_tab(P)
    for d in (0, .1, .4):
        T = b.open(url + "frames.html?1"); b.stop_background(); b.nav(T, url + "frames.html?" + far + "frame.html"); time.sleep(d); b.nav(T, url + "page.html"); converted(b, T); b.back(T); w = lambda: [text(b, T), read(T, [0])]
        out.ok(f"枠のある頁を {d} 秒で離れて戻る", until(w, [HC, FC], 12), [HC, FC]); b.close_tab(T)

    # 変換の訳: 色はどの枠にも付き、後から出来た枠にも付く。札は、押す所の層の下の字でも出る
    b.close_tab(A); A = b.open(url + "frames.html?" + far + "frame.html"); converted(b, A); until(lambda: read(A, [0]), FC); P = panel(A); SIZE = "const h = CSS.highlights.get('seikana-kun'); return h ? h.size : 0"
    b.click(P, "explain"); sizes = lambda: [b.page(A, SIZE) > 0, ask(A, [0], SIZE) > 0]; out.ok("変換の訳の色", until(sizes, [True, True]), [True, True])
    i = add(A, {"src": far + "novel.html", "width": 660, "height": 380}); ask(A, [i], "window.r = await line(1, 'all', 1)"); out.ok("後から出来た枠の訳", until(lambda: ask(A, [i], SIZE) > 2, True), True)
    card = ask(A, [i], """const r = document.createRange(), n = [...live.querySelectorAll('#msg span')].find((e) => e.textContent === 'ふ').firstChild; r.selectNodeContents(n); const c = r.getBoundingClientRect();
        document.elementFromPoint(c.x + 3, c.y + 5).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: c.x + 3, clientY: c.y + 5 })); await sleep(400);
        const k = document.documentElement.lastElementChild, q = k.getBoundingClientRect(), there = k.matches(':popover-open'); document.documentElement.dispatchEvent(new MouseEvent('mouseleave')); await sleep(600);
        return [document.elementFromPoint(c.x + 3, c.y + 5).id, there, q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight, !!document.querySelector(':popover-open')]""")
    out.ok("枠の中の札(層・出る・枠に収まる・離れると消える)", card, ["cover", True, True, False])
    out.ok("書き直した枠の札", b.page(A, f"""const h = '<body style="margin:0"><p style="margin:0">' + {js(FO)}, d = OPEN(h), w = d.defaultView, r = [];
        for (const k of [0, 1]) {{ if (k) {{ d.documentElement.dispatchEvent(new w.MouseEvent('mouseleave')); await sleep(600); d.open(); d.write(h); d.close(); }} await sleep(2000);
          const n = d.querySelector('p').firstChild, q = d.createRange(); q.setStart(n, 7); q.setEnd(n, 8); const c = q.getBoundingClientRect(); d.elementFromPoint(c.x + 3, c.y + 5).dispatchEvent(new w.MouseEvent('mousemove', {{ bubbles: true, clientX: c.x + 3, clientY: c.y + 5 }})); await sleep(400); r.push(q.toString(), !!d.querySelector(':popover-open')); }} return r"""), ["ふ", True] * 2)
    P = b.popup(); b.front(A); b.click(P, "explain"); out.ok("訳を見るのをやめる", until(lambda: [b.page(A, SIZE), ask(A, [0], SIZE), ask(A, [i], SIZE)], [0, 0, 0]), [0, 0, 0]); b.close_tab(P); b.close_tab(A)

    # 字の無い枠では、背景を起こさない。日本語が、画面に出ない所(script・書体の名・題)にだけある枠でも
    AD = "<title>広告</title><p>ad</p><script>const x = { title: '今だけのお得な情報' }; // 広告\n setTimeout(() => { const s = document.createElement('style'); s.textContent = 'p { font-family: メイリオ }'; document.head.append(s); }, 300)</script>"
    b.stop_background(); E = b.open(url + "blank.html"); b.page(E, f"await Promise.all([...Array(20)].map((_, k) => add({{ src: (k % 2 ? {js(url)} : {js(far)}) + 'blank.html' }}))); await add({{ srcdoc: {js(AD)} }})"); time.sleep(2)
    out.ok("字の無い枠", [len(b.page(E, "return all().map(() => 1)")), b.background_running()], [21, False]); b.close_tab(E)
    if b.name != "firefox": return
    A = b.open(url + "frames.html?" + far + "frame.html"); converted(b, A); until(lambda: read(A, [0]), FC); i = add(A, {"srcdoc": inner(WO)}); b.page(A, f"window.w = OPEN({p})"); short = lambda: [read(A, [i]), b.page(A, "return w.body.textContent")]; out.ok("短い字の枠", until(short, [WC] * 2), [WC] * 2)
    time.sleep(.5); b.install(ext); time.sleep(5); out.ok("入れ直しても、枠の字を二重に変換しない", [text(b, A), read(A, [0])], [HC, FC]); out.ok("同じく、小さい仮名の目印の無い短い字の枠", short(), [WC] * 2)


# ---- 言葉の印(lang)と旧字体。中国語・韓国語の所は変えず、印の無い頁は、仮名の量で日本語と分かるまで漢字を変えない
def langs(b, url, out):
    far = url.replace("127.0.0.1", "localhost"); P = b.popup(); b.ext(P, "browser.storage.local.set({ kyuji: true, oldwords: true })"); time.sleep(.5)
    at = lambda html, lang=None, u=url: u + "lang.html?" + urllib.parse.quote(json.dumps({"html": html, **({} if lang is None else {"lang": lang})}, ensure_ascii=False))
    JA = "<h1>会社概要</h1><p>当社は各国の学校へ機器を納めています。</p>"; JC = "會社槪要當社は各國の學校へ機器を納めてゐます。"; CN = "<p>国立図書館</p><p>美の中国</p>"; same = lambda h: re.sub(r"<[^>]*>", "", h)
    body = lambda t: b.page(t, "return [...document.body.children].filter((e) => e.localName !== 'script').map((e) => e.textContent).join('')")
    pages = [("印の無い日本語の頁", JA, None, JC), ("英語の雛形のままの日本語の頁", JA, "en", JC), ("日本語の印のある、仮名の無い頁", "<p>国立図書館</p>", "ja-JP", "國立圖書館"),
             ("日本語の頁の中の、印のある所", "<p>国立図書館</p>" + JA + "<div lang=zh-Hant>台湾</div><div lang=en>会社沿革</div>", "ja", "國立圖書館" + JC + "台湾會社沿革")]
    pages += [(f"lang={x}", CN, x, same(CN)) for x in ("zh", "zh-TW", "zh_CN", "cn", "cmn-Hans", "ko_KR", "vi")]
    pages += [(f"印の無い頁: {n}", h, None, same(h)) for n, h in {"中国語(簡体字)": "<p>中国的经济发展很快</p><p>美の中国</p>", "中国語(繁体字)": "<h1>關於我們</h1><p>台灣的經濟發展很快，歡迎來到台北總店。</p><p>鮮の味 台北總店</p>",
                                                                "韓国語": "<p>大韓民國의 主權은 國民에게 있고 台北</p>", "漢字だけ": "<p>国立図書館</p>"}.items()]
    tabs = [b.open(at(h, lang)) for _, h, lang, _ in pages]; wait(lambda: body(tabs[3]) == pages[3][3], 12); time.sleep(1.5)      # 先に全部を開き、まとめて待つ
    for t, (name, _, _, want) in zip(tabs, pages): out.ok(name, body(t), want); b.close_tab(t)
    # 後から日本語と分かった頁では、前に変えなかった所も変える
    T = b.open(at("<p id=a>国立図書館</p><p id=b></p>")); time.sleep(1.5); first = body(T); b.page(T, "document.getElementById('b').textContent = '「おはよう。よく眠れた？」'"); want = "國立圖書館「おはやう。よく眠れた？」"; wait(lambda: body(T) == want, 6); out.ok("後から仮名の出る頁", [first, body(T)], ["国立図書館", want])
    P2 = b.popup(); b.front(T); b.click(P2, "enabled"); want = "国立図書館「おはよう。よく眠れた？」"; wait(lambda: body(T) == want, 5); out.ok("  切った時", body(T), want); b.click(P2, "enabled"); want = "國立圖書館「おはやう。よく眠れた？」"; wait(lambda: body(T) == want, 5); out.ok("  入れ直した時", body(T), want); b.close_tab(P2); b.close_tab(T)
    # 字の少ない枠は、外の頁に合わせる
    for name, lang, html, want in (("日本語の頁", "ja", JA, "會員登錄"), ("印の無い日本語の頁", None, JA, "會員登錄"), ("印の無い中国語の頁", None, "<p>台灣的經濟發展很快</p>", "会員登録")):
        T = b.open(at(html, lang)); time.sleep(1.2); i = b.page(T, f"return await add({{ src: {json.dumps(at('<p id=a>会員登録</p>', None, far))} }})"); got = lambda: b.page(T, f"return await ask([{i}], 'return text()')"); wait(lambda: got() == want, 5 if want != "会員登録" else 1.5)
        out.ok(f"漢字だけの枠({name})", got(), want); b.close_tab(T)
    # 初めからある枠は、外の頁より先に尋ねる
    T = b.open(at(JA + "<iframe id=early srcdoc='<meta charset=utf-8><p>会員登録</p>'></iframe>")); got = lambda: b.page(T, "return document.getElementById('early').contentDocument.body.textContent"); wait(lambda: got() == "會員登錄", 8); out.ok("初めからある、漢字だけの枠", got(), "會員登錄"); b.close_tab(T)
    # 見出しの替はり続ける、日本語でない頁
    T = b.open(at("<p id=a>会員登録、国際学会、図書館</p>" + "<p>國內經濟發展很快，歡迎來到會社總店</p>" * 8 + "<p id=n></p>")); time.sleep(1.2); b.page(T, "for (let i = 0; i < 80; i++) { document.getElementById('n').textContent = ['カレー', '新番動畫'][i % 2]; await new Promise((ok) => setTimeout(ok, 40)); } await new Promise((ok) => setTimeout(ok, 800))"); out.ok("見出しの替はり続ける中国語の頁", text(b, T), "会員登録、国際学会、図書館"); b.close_tab(T)


# ---- 変体仮名の字と濁点が正しく見えるか(signfont.js)。none: 字のあるフォントが、パソコンに一つも無い時(Linux だけ)
def signs(b, url, out, none, ext):
    S = "雨\U0001B01A\u3099降れ\U0001B09E\u3099、私\U0001B09E家\U0001B08C居た。"; L = S + "\U0001B048ばらくすれ\U0001B09E\u3099行く\U0001B01A\u3099。"; T0 = "雨が降れば、私は家に居た。"; T1 = T0 + "しばらくすれば行くが。"
    P = b.popup(); b.ext(P, "browser.storage.local.set({ hentaigana: 'meiji' })"); time.sleep(.5)
    def fresh(q=""): t = b.open(url + "signs.html" + q); b.page(t, f"SG = {json.dumps(SG)}"); wait(lambda: text(b, t, "box") == S, 12); time.sleep(.4); return t
    for name, q in (("ふつうの頁", ""), ("CSP の厳しい頁", "?csp=" + urllib.parse.quote("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"))):
        T = fresh(q); out.ok(f"{name}: 字", [text(b, T, i) for i in ("m", "g", "b", "v", "n")], [L, L, L, L, "今日も暑い。"]); wait(lambda: not b.page(T, "return bad()"), 4)
        out.ok(f"{name}: 濁点の悪い所(縦書きは除く)", [x for x in b.page(T, "return bad()") if x != "v"], []); out.ok(f"{name}: 縦書き・字の無い段落", b.page(T, "return [document.getElementById('v').hasAttribute(M), document.getElementById('n').hasAttribute(M)]"), [True, False])
        if none: out.ok(f"{name}: 目印", b.page(T, "return [marks(), all().length, document.getElementById('hard').textContent, wrong()]"), [6, 6, T0, []])
        if q: b.close_tab(T)
    out.ok("行の高さ", b.page(T := fresh(), "const h = (i) => document.getElementById(i).getClientRects()[0].height; const a = document.createElement('p'); a.textContent = 'あ'; a.style.fontFamily = 'serif'; document.body.append(a); return h('n') === h('m') || h('m') === a.getClientRects()[0].height || [h('m'), a.getClientRects()[0].height]"), True)
    # 頁の書体の切り替へ
    r = b.page(T, "const p = document.querySelector('#sw p'), a = own(p); document.body.className = 'g'; await zz(900); return [a, own(p), bad().filter((x) => x !== 'v')]"); out.ok("頁の 明朝/ゴシック の切り替へ", r, ["serif", "sans-serif", []])
    r = b.page(T, "const p = document.getElementById('m'); p.style.writingMode = 'vertical-rl'; await zz(900); const a = p.hasAttribute(M); p.style.writingMode = ''; await zz(900); return [a, good(p)]"); out.ok("頁の 縦書き/横書き の切り替へ", r, [True, True])
    # こちらの規則の負ける頁では、正しく見える時だけ字を出し、でなければ、ふつうの仮名に戻す
    r = b.page(T, "const p = document.getElementById('hard'); return [p.textContent, p.hasAttribute(M) || /[\\u{1B000}-\\u{1B12F}]/u.test(p.textContent) && !good(p)]"); out.ok("頁の書体の規則に勝てない段落", [r[0] in (S, T0), r[1]], [True, False])
    # 編集欄に写した物には、字も目印も残さない。頁が写した物は、写した先の書体で測り直す
    r = b.page(T, "const e = document.createElement('div'); e.contentEditable = 'true'; e.innerHTML = document.getElementById('box').innerHTML; document.body.append(e); const c = document.createElement('div'); c.style.fontFamily = 'sans-serif'; c.innerHTML = document.getElementById('box').innerHTML; document.body.append(c); await zz(900); return [e.innerHTML, c.textContent, own(c.firstChild), good(c.firstChild)]")
    out.ok("編集欄への写しと、頁の中の写し", r, [f"<p>{T0}</p>", S, "sans-serif", True])
    r = b.page(T, "const e = document.getElementById('box'); e.contentEditable = 'true'; await zz(500); return e.innerHTML"); out.ok("後から編集欄になつた所", r, f"<p>{T0}</p>")
    r = b.page(T, "const p = document.querySelector('#sw p'); p.textContent = 'abc'; await zz(400); const a = p.hasAttribute(M); p.textContent = '雨が'; await zz(900); return [a, p.textContent, good(p)]"); out.ok("頁が書き換へた段落", r, [False, "雨\U0001B01A\u3099", True])
    # 目印を付けても出ない所(閉ぢた <select>・頭の一字だけ書体の違ふ段落・後から付いた !important)では、ふつうの仮名にする
    r = b.page(T, "document.body.insertAdjacentHTML('beforeend', '<style>#fl::first-letter { font-family: sans-serif } #se { font-family: serif }</style><select id=se><option value=1>雨が降れば、行く</option></select><p id=fl>しばらくすれば行く。</p><p id=im class=im>雨が降れば、行く。</p><p id=hd>しばらくすれば<span id=sp>しばらくすれば</span><b id=bo>しかし</b></p>'); await zz(1200); const $ = (i) => document.getElementById(i), sg = (e) => /[\\u{1B000}-\\u{1B12F}]/u.test(e.textContent); const a = sg($('im')); $('im').style.setProperty('font-family', 'sans-serif', 'important'); await zz(1500); return [a, sg($('se')) && !good($('se')), sg($('fl')) && $('fl').hasAttribute(M), sg($('im')) && !good($('im')), ...['hd', 'sp', 'bo'].map((i) => sg($(i)) && good($(i)))]")
    out.ok("目印を付けても出ない所", r, [True, False, False, False, True, True, True])
    r = b.page(T, "const x = document.getElementById('x'); return [x.hasAttribute(M), !all().includes(x) || good(x)]"); out.ok("monospace だけの並びには、目印を付けない(字の大きさが変はるので)", r, [False, True])
    r = b.page(T, "document.body.insertAdjacentHTML('beforeend', '<style>#f1::first-line { font-family: sans-serif }</style><p id=f1>雨が降れば、行く。</p>'); await zz(1200); const p = document.getElementById('f1'); return [sg(p), p.hasAttribute(M), good(p)]".replace("sg(p)", "all().includes(p)")); out.ok("一行目だけ書体の違ふ段落", bool(r[1] or r[0] and not r[2]), False)
    # 部品(shadow DOM)に差し込まれた字は、親でなく <slot> の周りの書体を受け継ぐ。閉ぢた部品・後から出来る部品も
    r = b.page(T, "const roots = {}, make = (n, mode) => customElements.define(n, class extends HTMLElement { constructor() { super(); roots[n] = this.attachShadow({ mode }); roots[n].innerHTML = '<style>div { font: 20px sans-serif }</style><div><slot></slot></div>'; } }); make('x-open', 'open'); make('x-shut', 'closed'); document.body.insertAdjacentHTML('beforeend', '<div style=\"font-family: serif\">' + ['open', 'shut', 'late'].map((n) => `<x-${n}>雨が降れば、行く。</x-${n}>`).join('') + '</div>'); await zz(1200); make('x-late', 'closed'); document.body.classList.toggle('late'); await zz(2500); return Object.keys(roots).map((n) => { const e = document.querySelector(n); return [n, /[\\u{1B000}-\\u{1B12F}]/u.test(e.textContent) && !good(roots[n].querySelector('slot'))] })")
    out.ok("部品の中へ差し込まれた字(字の悪い所)", r, [["x-open", False], ["x-shut", False], ["x-late", False]])
    r = b.page(T, "const e = document.createElementNS('http://www.w3.org/2000/svg', 'x-svg'); e.textContent = '雨が降れば、行く。'; const p = document.createElement('p'); p.id = 'af'; p.textContent = '雨が降れば、行く。'; document.body.append(e, p); await zz(1200); return [all().includes(p), good(p)]"); out.ok("名前に - のある、HTML でない要素の後の段落", r, [True, True])
    # 離れた親の規則で、形の同じ二つの箱の片方だけが変はる / 頁が段落を別の箱へ移す / 頁が、知らせの無い所でこちらの規則とフォントを捨てる
    r = b.page(T, "document.body.insertAdjacentHTML('beforeend', '<style>#w1, #w2 { font-family: serif } .w #w2 .in p { font-family: sans-serif } #w3 { font-family: sans-serif } #w4 { writing-mode: vertical-rl; height: 9em; font-family: serif }</style>' + ['w1', 'w2'].map((i) => `<div id=${i}><div class=in>${'<p>雨が降れば、行く。</p>'.repeat(3)}</div></div>`).join('') + '<div id=w3></div><div id=w4></div>'); await zz(1500); document.documentElement.classList.add('w'); await zz(2500); return ['w1', 'w2'].map((i) => [...document.querySelectorAll('#' + i + ' p')].map(own))"); out.ok("形の同じ二つの箱の、片方だけの切り替へ", r, [["serif"] * 3, ["sans-serif"] * 3])
    r = b.page(T, "const p = [...document.querySelectorAll('#w1 p')], f = (e) => getComputedStyle(e).fontFamily; document.getElementById('w3').append(p[0]); document.getElementById('w4').append(p[1]); await zz(2500); return [own(p[0]), good(p[0]), f(p[1]).includes('SeikanakunHentaigana')]"); out.ok("別の箱へ移した段落", r, ["sans-serif", True, True])
    r = b.page(T, "await zz(1500); setTimeout(() => { document.adoptedStyleSheets = []; document.fonts.clear(); }, 300); await zz(2500); return bad().filter((x) => x !== 'v')"); out.ok("頁の捨てたスタイルシートとフォント", r, [])
    # ふつうの仮名に戻した所にも、変換の訳の色が付く
    P1 = b.popup(); b.front(T); b.click(P1, "explain"); r = b.page(T, "const p = document.getElementById('hard'); p.textContent = '友達は家に帰るが、会うと言う。'; await zz(2500); return [...CSS.highlights.get('seikana-kun')].filter((h) => p.contains(h.startContainer)).map((h) => h.startContainer.data.slice(h.startOffset, h.endOffset))"); out.ok("字の出ない段落の、変換の訳の色", r, ["会ふ", "言ふ"])
    P1 = b.popup(); b.front(T); b.click(P1, "explain")
    # 同じ語の何度も出る段落に、頁が検索の印を付ける。変体仮名は 2〜3 単位なので、印の境目を字数だけで決めると、別の所へ移る
    r = b.page(T, "const p = document.createElement('p'); p.textContent = '雨が降る。雪が降る。風が吹く。雨が降る。雪が降る。風が吹くと言った。'; document.body.append(p); await zz(1200); for (const n of [...p.childNodes]) { const c = document.createElement('span'); c.append(...n.data.split(/(降る)/).map((s, i) => { if (i % 2 === 0) return document.createTextNode(s); const m = document.createElement('mark'); m.textContent = s; return m; })); n.replaceWith(...c.childNodes); } await zz(1500); const v = [...p.querySelectorAll('mark')].map((m) => m.textContent); p.remove(); return v")
    out.ok("頁の付けた検索の印", r, ["降る"] * 4)
    # 頁が書き足した・字の半分で切つた段落も、切れば元の仮名に戻る
    b.page(T, "const p = document.getElementById('g'); p.textContent = '★' + p.textContent; const q = document.createElement('p'); q.id = 'half'; q.textContent = '私は家に居た。'; document.body.append(q); await zz(900); q.textContent = q.textContent.slice(0, 2) + '…'; await zz(900)")
    # 切つた時・変体仮名をやめた時は、頁に何も残らない
    P2 = b.popup(); b.front(T); left = "return [marks(), document.adoptedStyleSheets.length, document.fonts.size, ...['m', 'g', 'half'].map((i) => document.getElementById(i).textContent)]"; O = [0, 0, 0, T1, "★" + T1, "私…"]
    b.click(P2, "enabled"); wait(lambda: text(b, T, "m") == T1, 5); out.ok("切つた時", b.page(T, left), O); b.click(P2, "enabled"); wait(lambda: text(b, T, "m") == L, 5); out.ok("入れ直した時", [text(b, T, "m"), [x for x in b.page(T, "return bad()") if x != "v"]], [L, []])
    b.ext(P2, picked("")); wait(lambda: text(b, T, "m") == T1, 5); out.ok("「使はない」にした時", b.page(T, left), O)
    # 設定の画面の例文
    b.ext(P2, picked("meiji")); s = lambda: b.ext(P2, "document.getElementById('sample').textContent"); wait(lambda: "\U0001B09E" in s(), 5); out.ok("設定の画面の例文", ["\U0001B09E" in s(), b.ext(P2, "['sample', 'henhint'].every((i) => document.getElementById(i).hasAttribute('data-seikana-font'))") if none else True], [True, True])
    # 書き方を替へながら、どの書き方の字も、明朝・ゴシック・太字・縦書きで出るか。W には、どの書き方の字も全部出る
    W = "お母さんが、桜の花を見に行くと言ったので、私もすぐに付いて行った。それは、もう夢のようだった。ふと足もとを見ると、つゆにぬれたすみれが、ほんの少し咲いていた。たぬきのしっぽは、りっぱなもので、やぶの中へつづく。さあ、しばらく休もう。わたしは、みかんをたっぷり取り出した。ゆっくり歩けば、まだ間に合う。やがて日がかたむき、まるい月が出た。"
    choose = lambda v: b.ext(P2, picked(v))
    def paras(looks): T = b.open(url + "signs.html"); b.page(T, f"SG = {json.dumps(SG)}; document.body.innerHTML = {json.dumps(''.join(f'<p id={i} style={chr(39)}{c}{chr(39)}>{W}</p>' for i, c in looks.items()))}"); return T
    LOOKS = {"y1": "font-family: serif", "y2": "font-family: sans-serif", "y3": "font-family: sans-serif; font-weight: bold", "y4": "font-family: sans-serif; writing-mode: vertical-rl; height: 20em"}; T = paras(LOOKS); n = len(LOOKS)
    for v in STYLES:
        shown = lambda: [sorted(set(re.findall("[\U0001B001-\U0001B11E]", text(b, T, i)))) for i in LOOKS]; want = [sorted(STYLES[v])] * n; choose(v); wait(lambda: shown() == want, 8); time.sleep(.3)
        out.ok(f"{v}: どの字も出る", shown(), want); out.ok(f"{v}: 字の悪い所(縦書きは、目印だけを見る)", b.page(T, "return [bad().filter((x) => x !== 'y4'), document.getElementById('y4').hasAttribute(M)]"), [[], True])
        if none: out.ok(f"{v}: 明朝とゴシックの使ひ分け", b.page(T, "return [marks(), wrong()]"), [n, []])
    kinds = b.page(T, "return ['y1', 'y2'].map((i) => gothic(document.getElementById(i)))")
    if none and kinds != [False, True]: out.say(f"  serif・sans-serif がゴシックか: {kinds}。両方が揃はないので、使ひ分けは片方だけを見た")
    choose(""); wait(lambda: not any(shown()), 5); out.ok("書き方を替へた後で「使はない」にした時", [b.page(T, "return [marks(), document.adoptedStyleSheets.length, document.fonts.size]"), shown()], [[0, 0, 0], [[]] * n])
    # パソコンのフォントで正しく出る時は、ゴシックの頁でも、こちらのフォントを使はない
    choose("meiji"); T = paras({f"o{i}": f'font-family: {x}"{f}", serif' for i, (x, f) in enumerate((x, f) for x in ("", '"Noto Sans CJK JP", ') for f in ("UniHentaiKana", "Noto Serif Hentaigana"))}); wait(lambda: b.page(T, "return all().length") == 4, 8); time.sleep(.5)
    r = b.page(T, "return all().map((e) => [fine(e), e.hasAttribute(M)])"); out.ok("字の正しいフォントの入つてゐる時の目印", [x for x in r if x == [True, True]], []); out.ok("字の悪い所", b.page(T, "return bad()"), [])
    if not none and [True, False] not in r: out.say("  字の正しいフォント(UniHentaiKana・Noto Serif Hentaigana)が入つてゐないので、それを使ふ所は見てゐない")
    # ゴシックかどうかを見るためにも、字の形を測るためにも、頁の使つてゐないウェブフォント(十 の分・ほかの太さ)を取りに行かない
    r = b.page(T, "document.body.insertAdjacentHTML('beforeend', `<style>@font-face { font-family: Web; src: url(blank.html); unicode-range: U+5341 } @font-face { font-family: Web2; src: url(blank.html?3); font-weight: 300 } @font-face { font-family: Web2; src: url(blank.html?4); font-weight: 400 }</style><p id=wf style='font-family: Web, sans-serif'>雨が降れば、行く。</p><p style='font-family: Web2, sans-serif; font-weight: 300'>雨が降れば、行く。</p>`); await zz(1500); const p = document.getElementById('wf'); return [all().includes(p) && good(p), [...document.fonts].filter((f) => /Web/.test(f.family) && f.weight !== '300').map((f) => f.status)]"); out.ok("頁の使つてゐないウェブフォント", r, [True, ["unloaded", "unloaded"]])
    if none:
        # 頁が後から太さだけを変へても(:hover のやうに、知らせの無い変はり方)、太字の字になる。線の細いゴシックには、太い方を使はない
        T = paras({"w1": "font-family: sans-serif", "w2": "font-family: serif", "w3": "font-family: sans-serif; font-weight: 100"}); wait(lambda: b.page(T, "return all().length") == 3, 8); time.sleep(.5)
        out.ok("細い字", b.page(T, "return wrong()"), []); thin = b.page(T, "return gothic(document.getElementById('w1')) && !gothic(document.getElementById('w3'))")
        if not thin: out.say("  線の細いゴシックのフォントが入つてゐないので、細い字の所は、ふつうの太さで見た")
        out.ok("太さだけを変へた時", b.page(T, "const s = new CSSStyleSheet(); s.insertRule('p { font-weight: bold !important }'); document.adoptedStyleSheets.push(s); return ['w1', 'w2'].map((i) => { const p = document.getElementById(i); return ink(p) === ink(p, 'SeikanakunHentaigana'); })"), [True, True])
        # x の高さで字の大きさを合はせる頁でも、隣の字と同じ大きさになる(x の高さは、フォントに書いてある)
        r = b.page(T, "document.body.insertAdjacentHTML('beforeend', '<p id=fa style=\"font-family: serif; font-size-adjust: .5\">雨が降れば、行く。</p>'); await zz(1200); const n = document.getElementById('fa').firstChild, w = (a, b) => { const r = document.createRange(); r.setStart(n, a); r.setEnd(n, b); return r.getBoundingClientRect().width; }; return Math.round(w(1, 4) / w(0, 1) * 10) / 10"); out.ok("font-size-adjust のある頁の、字の大きさ", r, 1)
        # 後から届いたウェブフォントがゴシックなら、見直す。届いた物は、パソコンのゴシックで代はりにする
        r = b.page(T, "document.body.innerHTML = '<p id=wg style=\"font-family: Late, serif\">雨が降れば、行く。</p>'; await zz(1200); const p = document.getElementById('wg'), a = cut(p); for (const n of ['Noto Sans CJK JP', 'Noto Sans CJK JP Regular', 'Noto Sans JP Regular', 'IPAexGothic', 'IPAGothic', 'VL Gothic Regular']) { const f = new FontFace('Late', `local(\"${n}\")`); document.fonts.add(f); if (await f.load().then(() => 1, () => document.fonts.delete(f)) === 1) { await zz(1500); return [a, gothic(p), cut(p)]; } } return null")
        if r: out.ok("後から届いたゴシックのウェブフォント", r, ["SeikanakunHentaigana", True, "SeikanakunHentaiganaGothic"])
        else: out.say("  名前の分かるゴシックのフォントが入つてゐないので、後から届いたウェブフォントは見てゐない")
    # 頁が一単位づつ別のノードに書いた絵文字。後ろの半分は 𛁏・𛃝・𛄗 の後ろの半分と同じ符号だが、頁の字なので触らない
    r = b.page(T, "document.body.insertAdjacentHTML('beforeend', '<p id=em></p>'); const p = document.getElementById('em'); for (const c of '雨が降れば👍📝🔗、行く。'.split('')) { p.append(c); await zz(30); } await zz(1200); return [p.textContent, p.childNodes.length]"); out.ok("一単位づつ書いた絵文字", r, ["雨\U0001B01A\u3099降れ\U0001B09E\u3099👍📝🔗、行く。", 15])
    choose("meiji")
    # 拡張機能の更新の前から開いてゐる頁は、変体仮名の入つたまま、字もそのまま見える
    if b.name != "firefox": return
    T = fresh(); wait(lambda: not b.page(T, "return bad()"), 4); look = "return [document.body.textContent, bad().filter((x) => x !== 'v')]"; time.sleep(2); before = b.page(T, look); b.install(ext); time.sleep(5); P = b.popup(); b.front(T); b.click(P, "enabled"); time.sleep(1.5); out.ok("入れ直した時に開いてゐた頁(切つても、そのまま)", b.page(T, look), before)


# ---- ウェブ版の画面(index.html)。拡張機能も入れてあるが、初めはこの頁で切つておく。字のあるフォントは隠す
def web(b, url, out):
    W = "雨が降れば、私は家に居た。"; V = "雨\U0001B01A\u3099降れ\U0001B09E\u3099、私\U0001B09E家\U0001B08C居た。"; P = b.popup(); b.ext(P, "browser.storage.local.set({ offSites: ['127.0.0.1'] }).then(() => 1)"); b.close_tab(P)
    state = lambda t: b.page(t, "return [(radios.find((r) => r.checked) || {}).value || '', style(), document.getElementById('presethint').textContent === hintOf((k) => document.getElementById(k).checked), document.getElementById('henhint').textContent === [HENTAI[style()]].flat().pop()]")
    # 出力欄の 𛀚 が、字の無い符号と違ふ幅・形で出るか
    seen = lambda t: b.page(t, "const c = document.createElement('canvas').getContext('2d'), w = (s) => { c.font = '100px ' + getComputedStyle(output).fontFamily; const m = c.measureText(s); return [m.width, m.actualBoundingBoxRight, m.actualBoundingBoxAscent].map(Math.round).join() }; return w('\\u{1B01A}') !== w('\\u{1B12F}')")
    pick = lambda t, n, v: b.page(t, picked(v) if n == "hentaigana" else f"document.querySelector('input[name={n}][value={v}]').click()"); put = lambda t, s: b.page(t, f"input.value = {json.dumps(s)}"); got = lambda t: b.page(t, "return output.value")
    def ready(t): wait(lambda: b.page(t, "return typeof OPTS !== 'undefined' && !button.disabled"), 40)
    def opened(): t = b.open(url + "root/index.html"); ready(t); return t
    def conv(t, want): b.page(t, "button.click()"); wait(lambda: got(t) == want, 30); return got(t)
    T = opened(); out.ok("初めの設定は「標準」", state(T), ["standard", "", True, True]); put(T, "台風の話を、もう一度聞いた。"); out.ok("標準", conv(T, "颱風の話を、もう一度聞いた。"), "颱風の話を、もう一度聞いた。")
    put(T, W); pick(T, "hentaigana", "meiji"); wait(lambda: got(T) == V, 10); time.sleep(.8); out.ok("変体仮名", [got(T), seen(T)], [V, True]); pick(T, "hentaigana", ""); wait(lambda: got(T) == W, 10); out.ok("変体仮名をやめる", got(T), W)
    # 漢字だけ・小さい仮名を使ふ
    KO = "学校へとおって行った京の人は、ちょっと笑った。"; put(T, KO); pick(T, "preset", "kanji"); w1 = "學校へとおって行った京の人は、ちょっと笑った。"; wait(lambda: got(T) == w1, 10); out.ok("漢字だけ", [got(T), state(T)], [w1, ["kanji", "", True, True]])
    pick(T, "preset", "standard"); b.page(T, "document.getElementById('small').click()"); w2 = w1.replace("とおって", "とほって"); wait(lambda: got(T) == w2, 10); out.ok("小さい仮名を使ふ", [got(T), state(T)], [w2, ["standard", "", True, True]])
    b.page(T, "document.getElementById('small').click()"); w3 = w2.replace("っ", "つ").replace("ょ", "よ"); wait(lambda: got(T) == w3, 10); out.ok("小さい仮名を使ふのをやめる", got(T), w3); put(T, W); conv(T, W)
    # もとの漢字。読み仮名を添へた文も出て、やめれば消える。変体仮名のフォントは使はない
    J = "雨加降礼波、私波家仁居太。\n\n以以天无幾。"; read = lambda t: b.page(t, "const q = (s) => document.querySelector(s); return [q('#reading').hidden, [...q('#ruby').children].map((d) => [...d.childNodes].map((n) => n.nodeType === 3 ? n.data : [...n.querySelectorAll('rt')].map((r) => r.previousSibling.data + r.textContent).join('')).join('|')).join('/')]")
    put(T, W + "\n\nいい天気。".replace("天気", "てんき")); b.page(T, "document.getElementById('odoriji').checked = true"); pick(T, "hentaigana", "jibo"); wait(lambda: got(T) == J, 10); out.ok("もとの漢字", [got(T), read(T)], [J, [False, "雨|加が|降|礼れ波ば|、私|波は|家|仁に|居|太た|。//以い以い天て无ん幾き|。"]])
    b.page(T, "document.getElementById('odoriji').checked = false"); put(T, W); pick(T, "hentaigana", ""); wait(lambda: got(T) == W, 10); out.ok("もとの漢字をやめる", [got(T), read(T)], [W, [True, ""]])
    # 「戻る」で、欄の印と説明が食ひ違はない(Chrome は、頁の仕事の後に欄を戻す)
    pick(T, "preset", "prewar"); pick(T, "hentaigana", "meiji"); time.sleep(.5); b.nav(T, url + "blank.html"); time.sleep(1); b.back(T); time.sleep(1.5); ready(T)
    out.ok("戻つた時", state(T), ["prewar", "meiji", True, True]); put(T, W); out.ok("戻つた後の変換", [conv(T, V), wait(lambda: seen(T), 5) and True], [V, True]); b.close_tab(T)
    # 初めの変換が済む前に設定を変へる
    T = opened(); put(T, "今日は良い天気だった。"); b.page(T, "button.click(); document.querySelector('input[name=preset][value=kana]').click(); " + picked("meiji")); wait(lambda: "\U0001B09E" in got(T), 20); time.sleep(.5); out.ok("変換を待つ間に変へた設定", got(T), "今日\U0001B09E良い天気だつた。"); b.close_tab(T)
    # 歴史的 → 現代: 例文は書き替へてゐない時だけ向きに合はせて替はり、書いた文は残る。戻れば前の設定のまま
    T = opened(); way = lambda v: pick(T, "way", v); shown = lambda: b.page(T, "return [document.getElementById('tohist').hidden, document.getElementById('tomodern').hidden, inputlabel.textContent, outputlabel.textContent, input.value.startsWith('けふは'), input.value === input.defaultValue]")
    way("modern"); out.ok("歴史的 → 現代 の画面", shown(), [True, False, "歴史的仮名遣ひ", "現代仮名遣い", True, False]); way("hist"); out.ok("現代 → 歴史的 に戻した画面", shown(), [False, True, "現代仮名遣い", "歴史的仮名遣ひ", False, True])
    H = "けふは學校《がくかう》で、いろ〳〵考へてゐた。\n\nニユースを聞く。"; way("modern"); put(T, H); M = "きょうは学校《がっこう》で、いろいろ考えていた。\n\nニュースを聞く。"; out.ok("歴史的 → 現代", conv(T, M), M)
    b.page(T, "newkanji.click()"); M = M.replace("学校", "學校"); wait(lambda: got(T) == M, 10); out.ok("漢字は元のまま", got(T), M); put(T, W); way("hist"); wait(lambda: got(T) == W, 10); out.ok("書いた文は向きを変へても残る", [b.page(T, "return input.value"), got(T), state(T)], [W, W, ["standard", "", True, True]]); b.close_tab(T)
    T = b.open(url + "root/index.html#modern"); ready(T); out.ok("#modern で開く", shown()[:5], [True, False, "歴史的仮名遣ひ", "現代仮名遣い", True]); way("hist"); b.page(T, "location.reload()"); time.sleep(2); ready(T); out.ok("向きを選び直して読み直した時", [b.page(T, "return location.hash"), shown()[0]], ["", False]); b.page(T, "location.hash = 'modern'"); wait(lambda: shown()[0], 5); out.ok("開いてある頁に #modern を付ける", shown()[:4], [True, False, "歴史的仮名遣ひ", "現代仮名遣い"]); b.nav(T, url + "blank.html"); time.sleep(1); b.back(T); time.sleep(1.5); ready(T); out.ok("戻つた時の向き", shown()[:5], [True, False, "歴史的仮名遣ひ", "現代仮名遣い", True]); b.close_tab(T)
    T = opened(); way = lambda v: pick(T, "way", v); b.page(T, "location.hash = 'modern'"); wait(lambda: shown()[0], 5); b.page(T, "history.back()"); wait(lambda: shown()[1], 5); out.ok("「戻る」で #modern が消えた時", [b.page(T, "return location.hash"), shown()[:4]], ["", [False, True, "現代仮名遣い", "歴史的仮名遣ひ"]]); b.close_tab(T)
    # この頁でも拡張機能が働く時。設定の画面で変へても、出力欄の目印を取らない
    P = b.popup(); b.ext(P, "browser.storage.local.set({ offSites: [] }).then(() => 1)"); T = opened(); time.sleep(1.5); put(T, W); pick(T, "hentaigana", "meiji"); conv(T, V); time.sleep(1); b.close_tab(P); P = b.popup(); b.front(T); time.sleep(.5)
    for v in ("meiji", ""): b.ext(P, picked(v)); time.sleep(1.5); out.ok(f"設定の画面で「{v or '使はない'}」にした後の出力欄", [got(T), seen(T)], [V, True])
    pick(T, "hentaigana", "jibo"); wait(lambda: not read(T)[0], 10); time.sleep(1.5); out.ok("もとの漢字の読みを、拡張機能が変へない", read(T)[1], "雨|加が|降|礼れ波ば|、私|波は|家|仁に|居|太た|。")


def no_signs(tmp):
    """変体仮名のあるフォントを全部隠す設定(fontconfig)。使へない所では None"""
    if os.name == "nt": return {}       # Windows 11 には、字のあるフォントが初めから無い(自分で入れてあれば、この試験は当てにならない)
    if not shutil.which("fc-list"): return None
    names = sorted({f.strip().replace("\\", "") for l in subprocess.run(["fc-list", ":charset=1b09e", "family"], capture_output=True, text=True).stdout.splitlines() for f in l.split(",")} - {""}); p = os.path.join(tmp, "fonts.conf")
    with open(p, "w", encoding="utf-8") as f: f.write('<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><selectfont><rejectfont>' + "".join(f'<pattern><patelt name="family"><string>{html.escape(n)}</string></patelt></pattern>' for n in names) + "</rejectfont></selectfont></fontconfig>")
    return {"FONTCONFIG_FILE": p}


# ---- 拡張機能の更新の前から開いている Chrome の頁には、top.js がいない。後から出来たよその枠も、サイトごとの切り替えに従う(top.js を空にした物で確かめる)
def mute(b, url, out):
    far = url.replace("127.0.0.1", "localhost"); FO, FC = "枠の中でも、言う通りになった。", "枠の中でも、言ふ通りになつた。"; A = b.open(url + "frames.html"); converted(b, A)
    def frame(attrs): i = b.page(A, f"return await add({json.dumps({'src': far + 'frame.html', **attrs})})"); time.sleep(2.5); return b.page(A, f"return await ask([{i}], 'return text()')")
    out.ok("top.js の無い頁の枠", frame({}), FC); P = b.popup(); b.front(A); b.ext(P, "location.reload()"); time.sleep(1.2); b.click(P, "siteoff"); time.sleep(.5)
    out.ok("切ったサイトの、top.js の無い頁の枠", ["行った。" in text(b, A), frame({}), frame({"sandbox": "allow-scripts"})], [True, FO, FO])


# ---- 枠の中のノベルゲーム(novel.html)。セリフごとに、画面の字を、同じ HTML を新しい頁で変換した字と比べる
def novel(b, url, out):
    far = url.replace("127.0.0.1", "localhost"); shots = []; A = b.open(url + "frames.html"); converted(b, A); P = b.popup(); b.front(A)
    for way in ("all", "one", "data", "read"):
        i = b.page(A, f"return await add({{ src: {json.dumps(far + 'novel.html')}, width: 660, height: 380 }})"); ask = lambda code: b.page(A, f"return await ask([{i}], {json.dumps(code)}, 40000)")
        for n in range(b.page(A, f"return await ask([{i}], 'return LINES.length')")):
            shots.append((f"{way} {n + 1}", *ask(f"return await line({n}, '{way}')")))
            if n == 1: ask("save()")
        shots.append((f"{way} ロード", *ask("return await load()")))
        now, plain = ask("return [shot(live), shot(twin)]"); b.click(P, "enabled"); off = lambda: ask("return live.textContent === twin.textContent"); out.ok(f"ゲーム {way}: 切った時", wait(off, 5), True)
        b.click(P, "enabled"); wait(lambda: ask("return shot(live)") == now, 5); out.ok(f"ゲーム {way}: 入れ直した時", ask("return shot(live)"), now)
    want = iter(reference(b, url, [h or "-" for _, _, t in shots for h in t]))
    for name, got, _ in shots:
        for part, x in zip(("名前", "セリフ", "選択肢", "履歴"), got): out.ok(f"ゲーム {name} {part}", x or "-", next(want).replace(" | ", ""))


def package(tmp, src):
    """(Firefox 用の .xpi, Chrome 用のフォルダ)。src を渡さなければ、今のファイルから作る"""
    x = os.path.join(tmp, "ext.xpi"); d = os.path.join(tmp, "ext")
    if src and os.path.isdir(src): shutil.make_archive(x, "zip", src); os.rename(x + ".zip", x)
    elif src: shutil.copy(src, x)
    else:
        r = subprocess.run([shutil.which("npx") or "npx", "web-ext", "build", "--artifacts-dir", tmp, "--filename", "ext.zip", "--overwrite-dest"], cwd=ROOT, capture_output=True, text=True)
        if r.returncode: sys.exit("web-ext build が失敗した(npm install は済んでゐるか):\n" + r.stdout[-800:] + r.stderr[-800:])
        os.rename(os.path.join(tmp, "ext.zip"), x)
    zipfile.ZipFile(x).extractall(d); return x, d


def without_top(tmp, folder):
    """top.js を空にした物(mute で使う)"""
    d = os.path.join(tmp, "mute"); shutil.copytree(folder, d); p = os.path.join(d, "src/top.js")
    if os.path.exists(p): open(p, "w").close()
    x = shutil.make_archive(d, "zip", d); os.rename(x, d + ".xpi"); return d + ".xpi", d


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--browser", choices=["firefox", "chrome"]); ap.add_argument("--only", choices=["basic", "frames", "langs", "signs", "web", "cases", "random"]); ap.add_argument("--names"); ap.add_argument("--ext"); ap.add_argument("--old"); ap.add_argument("--hentai", choices=["", *STYLES])
    ap.add_argument("--seed", type=int, default=random.randrange(1, 100000)); ap.add_argument("--sets", default=",".join(SETS)); ap.add_argument("--rounds", type=int, default=20)
    ap.add_argument("--jobs", type=int, default=max(1, min(5, (os.cpu_count() or 2) * 2 // 3))); o = ap.parse_args()
    use = [c for c in (Firefox, Chrome) if o.browser in (None, c.name)]
    for c in list(use):
        if not c.exe(): print(f"{c.name} が見つからないので飛ばす(環境変数 {c.name.upper()} で指せる)"); use.remove(c)
    if not use: sys.exit(1)
    tmp = tempfile.mkdtemp(prefix="seikana-test-"); t0 = time.time()
    class H(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
        def translate_path(self, path):
            if path.startswith("/root/"): self.directory, path = ROOT, path[5:]      # ウェブ版
            return super().translate_path(path)
        def do_GET(self):
            if self.path.startswith("/slow"): time.sleep(int(self.path.split("?")[1])); self.path = "/slow.js"      # 読み込みの遅い頁
            super().do_GET()
        def end_headers(self):
            csp = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("csp")
            if csp: self.send_header("Content-Security-Policy", csp[0])
            super().end_headers()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=os.path.join(HERE, "www"))); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/"
    try:
        xpi, folder = package(tmp, o.ext); src = open(os.path.join(HERE, "www/cases.js"), encoding="utf-8").read()
        names = o.names.split(",") if o.names else re.findall(r"^ ([a-z]\w*):\{h:", src, re.M); jobs = []
        if o.only in (None, "frames") and not o.names: without = without_top(tmp, folder)
        for c in use:
            if o.only in (None, "basic") and not o.names: jobs.append((c, "basic", lambda b, out: basic(b, url, out, xpi, o.old, bool(o.ext))))
            if o.only in (None, "basic") and not o.names: jobs.append((c, "basic 字を戻す頁", lambda b, out: undo(b, url, out)))
            if o.old and c is Firefox and o.only in (None, "basic") and not o.names: jobs += [(c, f"更新 {w}", lambda b, out, w=w, x=x: update(b, url, out, xpi, w, x), (o.old, None)) for w, x in (UPDATES14 if since14(o.old) else UPDATES).items()]
            if o.only in (None, "frames") and not o.names: jobs += [(c, "frames", lambda b, out: frames(b, url, out, xpi)), (c, "frames ゲーム", lambda b, out: novel(b, url, out)), (c, "frames top.js の無い頁", lambda b, out: mute(b, url, out), without)]
            if o.only in (None, "langs") and not o.names: jobs.append((c, "langs", lambda b, out: langs(b, url, out)))
            if o.only in (None, "signs") and not o.names:
                hide = no_signs(tmp); jobs.append((c, "signs", lambda b, out: signs(b, url, out, False, xpi)))
                if hide is not None: jobs.append((c, "signs フォントの無い時", lambda b, out: signs(b, url, out, True, xpi), (xpi, folder, hide)))
            if o.only in (None, "web") and not o.names:
                hide = no_signs(tmp); jobs.append((c, "web", lambda b, out: web(b, url, out), (xpi, folder, {**(hide or {}), "CHROME_FLAGS": "--disable-features=BackForwardCache"})))      # Chrome が頁を取つておかずに、読み直す時を見る
            if o.only in (None, "cases"):
                m = max(1, min(5, len(names) // 8))
                # 変体仮名は 2〜3 単位なので、字の位置を数へる所が別に要る。それで二度走らせる(前の版は、その書き方を知らないかもしれないので、一度だけ)
                for v in ([o.hentai] if o.hentai is not None else [""] if o.ext else ["", DENSE]):
                    for k in range(m): jobs.append((c, f"cases {v and v + ' '}{k + 1}/{m}", lambda b, out, p=names[k::m], v=v: (dress(b, url, v), cases(b, url, out, p))))
            if o.only in (None, "random") and not o.names:
                for k, s in enumerate(o.sets.split(",")): jobs.append((c, f"random {o.hentai and o.hentai + ' ' or ''}{s}", lambda b, out, s=s, k=k: (dress(b, url, o.hentai or ""), rand(b, url, out, s, o.seed + k, o.rounds))))
        print(f"{len(jobs)} 件を {o.jobs} つづつ({'・'.join(c.name for c in use)}、seed {o.seed})", flush=True); total = collections.Counter()

        def run(job):
            c, name, fn, *other = job; out = Out(); b = None; t = time.time(); x, d, *env = other[0] if other else (xpi, folder)
            try:
                b = c(x if c is Firefox else d, tmp, *env)
                if name != "basic" and not name.startswith("更新"): plain(b, bool(o.ext))
                fn(b, out)
            except Exception as e: out.bad += 1; out.say(f"✗ 途中で止まつた: {type(e).__name__} {str(e)[:300]}")
            finally:
                if b: b.close()
            total["n"] += out.n; total["bad"] += out.bad
            print(f"{'✗' if out.bad else '✓'} {c.name} {name}: {out.n} 件({time.time() - t:.0f} 秒)" + "".join("\n" + l for l in out.lines), flush=True)
        with ThreadPoolExecutor(o.jobs) as ex: list(ex.map(run, jobs))
        print(f"\n{'✗ ' + str(total['bad']) + ' 件の食ひ違ひ' if total['bad'] else 'すべて期待どおり'}({total['n']} 件、{time.time() - t0:.0f} 秒)"); sys.exit(1 if total["bad"] else 0)
    finally: srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__": main()
