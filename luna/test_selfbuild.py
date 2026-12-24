# test_selfbuild.py — selfbuild.py を LunaTranslator なしで試す。 python3 luna/test_selfbuild.py
#
#   translator.basetranslator の代わりを用意し、本物のサーバーを起動して呼ぶ。LunaTranslator と同じく、
#   返事を待つ時間が指定されていなければ無制限に待つ。
import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
import time
import types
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
    def post(self, url, json=None, timeout=10):
        receive = timeout[1] if isinstance(timeout, tuple) else None
        data = globals()["json"].dumps(json).encode("utf-8")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        return Response(opener.open(urllib.request.Request(url, data=data), timeout=receive))


class basetrans:
    def __init__(self, typename):
        self.proxysession = Session()
        self.init()

    def init(self):
        pass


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


def raises_within(ts, seconds):
    start = time.time()
    try:
        ts.translate("そうだ")
    except Exception:
        return time.time() - start < seconds
    return False


def main():
    plugin = load_plugin()
    with open(os.path.join(HERE, "server.cjs"), encoding="utf-8") as f:
        port = re.search(r"const PORT = (\d+);", f.read()).group(1)
    assert plugin.URL == "http://127.0.0.1:%s/convert" % port, "selfbuild.py と server.cjs のポートが違う"
    assert sum(plugin.TIMEOUT) < 2, "LunaTranslator の既定の待ち時間(2 秒)より短くする"

    server = subprocess.Popen(["node", os.path.join(HERE, "server.cjs"), "--port", "0", "--sense", "--kyuji"], stdout=subprocess.PIPE, encoding="utf-8")
    try:
        url = re.search(r"http://127\.0\.0\.1:(\d+)/", server.stdout.readline())
        plugin.URL = url.group(0) + "convert"
        ts = plugin.TS("selfbuild")
        ts.init()  # LunaTranslator は init を 2 回呼ぶ
        assert ts.translate("「そうだろう？」\n") == "「さうだらう？」\n"
        assert ts.translate("国がかじになった。") == "國がくわじになつた。", "--sense と --kyuji が効いていない"
        for host in other_addresses():
            with socket.socket() as s:
                s.settimeout(1)
                assert s.connect_ex((host, int(url.group(1)))) != 0, "ほかの機器からつながる: " + host
    finally:
        server.terminate()
        server.wait()
        server.stdout.close()
    assert raises_within(ts, 2), "サーバーが止まっている時は例外にする(元の文を返さない)"

    with socket.socket() as hang:  # つながるが返事をしない
        hang.bind(("127.0.0.1", 0))
        hang.listen(1)
        plugin.URL = "http://127.0.0.1:%d/convert" % hang.getsockname()[1]
        assert raises_within(ts, 2), "返事が無い時は 2 秒より早くあきらめる"
    print("✓ selfbuild.py は期待どおり")


if __name__ == "__main__":
    main()
