# test_selfbuild.py — selfbuild.py を LunaTranslator なしで試す。 python3 luna/test_selfbuild.py
#
#   translator.basetranslator の代わりを用意し、本物のサーバーを起動して呼ぶ。LunaTranslator と同じく、
#   返事を待つ時間が指定されていなければ無制限に待つ。
import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))


class Response:
    def __init__(self, r):
        self.status_code, self.body = r.status, r.read()

    def raise_for_status(self):
        if self.status_code >= 400:
            raise Exception(self.status_code)

    def json(self):
        return json.loads(self.body.decode("utf-8"))


class Session:
    def get(self, url, timeout=None):
        assert isinstance(timeout, tuple)
        return Response(self.opener.open(url, timeout=timeout[1]) if hasattr(self, "opener") else urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url, timeout=timeout[1]))

    def post(self, url, json=None, timeout=10):
        receive = timeout[1] if isinstance(timeout, tuple) else None
        data = globals()["json"].dumps(json).encode("utf-8")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            return Response(opener.open(urllib.request.Request(url, data=data), timeout=receive))
        except urllib.error.HTTPError as e:  # requests は、413 などでも返事として返す
            return Response(e)


class basetrans:
    """LunaTranslator の basetranslator.py から、使う所だけ。作るたびに _fythread のスレッドを 1 つ立てる。"""

    srclang_1, tgtlang_1 = "auto", "ja"

    def __init__(self, typename):
        self.proxysession = Session()
        self.init()
        threading.Thread(target=self._fythread, daemon=True).start()

    def init(self):
        pass

    def _fythread(self):
        threading.Event().wait()


class Luna:
    """LunaTranslator の中の、selfbuild.py が読む所の代わり。"""

    def __init__(self):
        self.globalconfig = {"toppest_translator": "selfbuild", "autorun": True, "fanyi": {"selfbuild": {"type": "other"}, "google": {}, "rengong": {"type": "pre"}, "sakura": {"type": "offline"}}}
        self.post = {"fulltohalf": {"use": True, "isExUse": True}}
        self.games = {"g1": {"title": "試しのゲーム", "embedablehook": [["EHQ@1", 1, 2, 1]], "namemap2": [{"key": "かおり", "value": "かおり"}, {"value": "x"}]}}
        games = self.games

        class Source:
            engine = "KiriKiri"
            embedconfig = {"changefont": True, "changefont_font": "MS Gothic"}

            @property
            def hconfig(self):
                return games["g1"]

        class Base:
            gameuid = "g1"
            translators = {"selfbuild": 1, "google": 2, "rengong": 3, "sakura": 4}
            textsource = Source()

        self.base = Base()
        modules = {
            "gobject": {"base": self.base},
            "myutils": {},
            "myutils.config": {"globalconfig": self.globalconfig, "postprocessconfig": self.post, "savehook_new_data": self.games},
            "NativeUtils": {"getcurrexe": lambda: "x.exe", "QueryVersion": lambda exe: (12, 1, 4, 11)},
        }
        for name, attrs in modules.items():
            sys.modules[name] = types.ModuleType(name)
            for k, v in attrs.items():
                setattr(sys.modules[name], k, v)

    @staticmethod
    def remove():
        for name in ("gobject", "myutils", "myutils.config", "NativeUtils"):
            sys.modules.pop(name, None)


def load_plugin():
    base = types.ModuleType("translator.basetranslator")
    base.basetrans = basetrans
    sys.modules["translator"] = types.ModuleType("translator")
    sys.modules["translator.basetranslator"] = base
    spec = importlib.util.spec_from_file_location("selfbuild", os.path.join(HERE, "selfbuild.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def other_addresses():
    """127.0.0.1 以外の、この機器の IPv4 の番地。"""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # 経路を選ぶだけで、何も送らない
            found = s.getsockname()[0]
        except OSError:
            return []
    return [] if found.startswith("127.") else [found]


def fails(ts, text="そうだ"):
    try:
        ts.translate(text)
    except Exception:
        return True
    return False


def answers(url):
    port = int(url.rsplit(":", 1)[1].strip("/"))
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) == 0


def wait(what, name):
    end = time.time() + 40  # ほかの仕事で忙しいと、サーバーの用意に 10 秒を超えることもある
    while time.time() < end:
        if what():
            return
        time.sleep(0.05)
    raise AssertionError(name)


def view(url):
    """頁と同じやり方で、サーバーが知っていることを読む。"""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    html = opener.open(urllib.request.Request(url, headers={"Accept": "text/html"})).read().decode("utf-8")
    token = re.search(r'"token":"([^"]+)"', html).group(1)
    return json.loads(opener.open(urllib.request.Request(url + "state", headers={"X-Token": token})).read())


def main():
    plugin = load_plugin()
    with open(os.path.join(HERE, "server.cjs"), encoding="utf-8") as f:
        port = re.search(r"const PORT = (\d+);", f.read()).group(1)
    assert plugin.URL == "http://127.0.0.1:%s/" % port, "selfbuild.py と server.cjs のポートが違う"
    assert sum(plugin.TIMEOUT) < 1.5, "advice.cjs が勧める待ち時間(1.5 秒)より短くする"

    server = subprocess.Popen(["node", os.path.join(HERE, "server.cjs"), "--port", "0", "--no-save", "--sense", "--kyuji"], stdout=subprocess.PIPE, encoding="utf-8")
    try:
        url = re.search(r"http://127\.0\.0\.1:(\d+)/", server.stdout.readline())
        plugin.URL = url.group(0)

        # LunaTranslator の中の名前が 1 つも読めなくても、変換はできる
        ts = plugin.TS("selfbuild")
        ts.init()  # LunaTranslator は init を 2 回呼ぶ
        assert ts.translate("「そうだろう？」\n") == "「さうだらう？」\n"
        assert ts.translate("国がかじになった。") == "國がくわじになつた。", "--sense と --kyuji が効いていない"
        assert ts.translate("花。") == "花。", "優先かどうか分からない時は、変わらない文も返す"

        luna = Luna()
        plugin.STATE["luna"] = None
        assert ts.translate("そうだ") == "さうだ"
        info = view(plugin.URL)["info"]
        want = {"plugin": plugin.VERSION, "luna": "12.1.4.11", "game": "g1", "title": "試しのゲーム", "engine": "KiriKiri", "hooks": [["EHQ@1", 1]], "names": ["かおり"]}
        assert {k: info[k] for k in want} == want, info
        settings = {"preferred": True, "online": 1, "autorun": True, "samelang": False, "normalize": True, "displaymode": 0, "cleartext": False, "kanji": False, "limit": False, "font": "MS Gothic", "wait": 2}
        assert info["settings"] == settings, info["settings"]
        luna.games["g1"].update({"textproc_follow_default": False, "save_text_process_info": {"postprocessconfig": {"fulltohalf": {"use": False}}}})
        ts.translate("そうだ")
        assert view(plugin.URL)["info"]["settings"]["normalize"] is False, "ゲームごとの設定が変わったら知らせ直す"

        # 変わらない文は "" にして、フックに覚えさせない
        assert ts.translate("花。") == ""
        assert [ts.translate("鳥。") for _ in range(4)] == ["", "", "鳥。", "鳥。"], "毎こまきかれる文は覚えさせる"
        luna.globalconfig["toppest_translator"] = None
        assert ts.translate("花。") == "花。", "ほかの翻訳の訳が出ないように、優先でなければ元の文を返す"
        for k in ("google", "rengong", "sakura"):
            luna.base.translators.pop(k)
        assert ts.translate("月。") == "", "カスタム翻訳だけなら優先と同じ"
        hooks = luna.games["g1"].pop("embedablehook")
        assert ts.translate("雪。") == "雪。", "LunaTranslator の窓に出すだけなら、変わらない文も返す"
        luna.games["g1"]["embedablehook"] = hooks

        # サーバーが受け取らない文の後も、次の文は待たせない
        assert ts.translate("思い出" * 667) == "" and ts.translate("そうだろう。") == "さうだらう。", "長すぎる文"
        # はじめからオンの「JSON翻訳ファイル」は、ほかの翻訳に数えない
        top, others = luna.globalconfig["toppest_translator"], dict(luna.base.translators)
        luna.globalconfig["toppest_translator"] = ""
        luna.base.translators.clear()
        luna.base.translators.update(selfbuild=1, rengong=1)
        assert plugin.sole() and plugin.rivals("pre", "offline", "other") == 0
        luna.base.translators["sakura"] = 1
        assert not plugin.sole() and plugin.rivals("pre", "offline", "other") == 0, "手元で動く翻訳は、外へは送らないが、訳はゲームに出うる"
        luna.base.translators.clear()
        luna.base.translators.update(others)
        luna.globalconfig["toppest_translator"] = top
        # 毎こま描き直すフック: 文が多くて 1 こまに 1 秒かかっても、3 こま目から覚えさせる
        texts, now = ["花%d。" % i for i in range(300)], time.time()
        for frame in range(3):
            got = [ts.repeated(t, now + frame * 1.2) for t in texts]
            assert all(got) if frame == 2 else not any(got), frame
        assert not ts.repeated(texts[0], now + 60), "時々出るだけの文は覚えさせない"

        for host in other_addresses():
            with socket.socket() as s:
                s.settimeout(1)
                assert s.connect_ex((host, int(url.group(1)))) != 0, "ほかの機器からつながる: " + host
    finally:
        server.terminate()
        server.wait()
        server.stdout.close()

    # サーバーが止まった: 1 度だけ知らせ、後は待たせずに元の文を出させる。スレッドは残さない
    assert fails(ts), "初めの 1 度は例外にして、LunaTranslator の窓に出す"
    threads = threading.active_count()
    start = time.time()
    for i in range(200):
        assert ts.translate("そうだ") == ""
        if i % 10 == 0:
            ts = plugin.TS("selfbuild")  # 例外の後は作り直される
    assert time.time() - start < 0.5, "止まっている間は 1 行ごとに待たせない"
    time.sleep(0.1)
    assert threading.active_count() <= threads, "スレッドが残る"
    luna.base.translators["google"] = 1
    assert fails(ts) and fails(ts), "優先でなければ、いつも例外にする(元の文を返さない)"
    luna.base.translators.pop("google")

    with socket.socket() as hang:  # つながるが返事をしない
        hang.bind(("127.0.0.1", 0))
        hang.listen(1)
        plugin.URL = "http://127.0.0.1:%d/" % hang.getsockname()[1]
        plugin.STATE["until"] = 0
        start = time.time()
        assert ts.translate("そうだ") == "" and time.time() - start < 1.5, "返事が無い時は 1.5 秒より早くあきらめる"
        assert plugin.STATE["wait"] <= 8, "待つ時間は 8 秒まで"

    # また動き出したら、続きから変換する
    server = subprocess.Popen(["node", os.path.join(HERE, "server.cjs"), "--port", "0", "--no-save"], stdout=subprocess.PIPE, encoding="utf-8")
    try:
        plugin.URL = re.search(r"http://127\.0\.0\.1:\d+/", server.stdout.readline()).group(0)
        plugin.STATE["until"] = 0
        assert ts.translate("そうだ") == "さうだ" and plugin.STATE["wait"] == 0
        assert view(plugin.URL)["info"]["title"] == "試しのゲーム", "サーバーが起動し直されたら、知らせ直す"
    finally:
        server.terminate()
        server.wait()
        server.stdout.close()

    # サーバーの場所が書いてあれば、プラグインが始める。1 度だけで、長く休んだ後はまた始められる
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with tempfile.TemporaryDirectory() as tmp:
        plugin.SERVER = os.path.join(tmp, "server.cjs")
        with open(plugin.SERVER, "w", encoding="utf-8") as f:  # 本物を、空いているポートで始める
            f.write("require('fs').appendFileSync(%r, 'x'); process.argv.push('--port', '%d', '--no-save', '--idle', '0.05'); process.argv[1] = %r; require('module').runMain();" % (tmp + "/count", port, os.path.join(HERE, "server.cjs")))
        plugin.URL, plugin.NODE = "http://127.0.0.1:%d/" % port, shutil.which("node")
        url, node, server = plugin.URL, plugin.NODE, plugin.SERVER
        plugin = load_plugin()  # LunaTranslator を起動した時と同じ、初めの状態から
        assert (plugin.NODE, plugin.SERVER) == ("", ""), "配る selfbuild.py には場所を書かない"
        plugin.URL, plugin.NODE, plugin.SERVER = url, node, server
        ts = plugin.TS("selfbuild")
        ts.init()
        count = lambda: os.path.getsize(tmp + "/count") if os.path.exists(tmp + "/count") else 0
        wait(lambda: answers(plugin.URL), "プラグインがサーバーを始める")
        plugin.STATE.update(wait=0, until=0)
        assert ts.translate("そうだ") == "さうだ" and count() == 1
        wait(lambda: not answers(plugin.URL), "--idle で自分で終わる")
        plugin.STATE.update(wait=0, until=0)
        fails(ts)
        assert count() == 1, "続けて遊んでいる間に止まったサーバーは、また始めない"
        plugin.STATE.update(wait=0, until=0, seen=time.time() - 31 * 60)
        fails(ts)
        wait(lambda: count() == 2, "長く休んだ後は、また始める")
        wait(lambda: answers(plugin.URL), "2 度目も答える")
        wait(lambda: not answers(plugin.URL), "2 度目も自分で終わる")
    Luna.remove()
    print("✓ selfbuild.py は期待どおり")


if __name__ == "__main__":
    main()
