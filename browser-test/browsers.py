"""browsers.py — 使い捨てのプロファイルの Firefox と Chrome(どちらもヘッドレス)を、同じ書き方で動かす。標準ライブラリだけを使う。

  どちらのクラスも: open(url, front) → タブ / nav / back / front / close_tab / page(タブ, 頁の中で動かす async の本体) /
  popup() → 設定の画面のタブ / ext(タブ, 拡張機能の画面の中で評価する式) / click(タブ, id) / stop_background() / close()
  実行ファイルは PATH から探す。別の物は環境変数 FIREFOX・CHROME で指す。
"""
import json, os, queue, shutil, socket, subprocess, tempfile, threading, time

ID = "seikanakun@mattshikishima.github.io"


def wait(fn, t=20, step=.05):
    end = time.time() + t
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(step)
    return fn()


def find(env, names):
    if os.environ.get(env): return os.environ[env]
    return next((p for p in map(shutil.which, names) if p), None) or next((n for n in names if os.path.isabs(n) and os.path.exists(n)), None)


class Firefox:
    """Marionette(Firefox に組み込みの遠隔操作)で話す"""
    name = "firefox"
    exe = staticmethod(lambda: find("FIREFOX", ["firefox", "firefox-esr", "firefox-bin", "/Applications/Firefox.app/Contents/MacOS/firefox", "C:\\Program Files\\Mozilla Firefox\\firefox.exe"]))

    def __init__(self, ext, tmp, env=None):
        for _ in range(3):
            self._start(tmp, env); self.install(ext); time.sleep(1)
            if wait(lambda: self.chrome('return Services.wm.getMostRecentWindow("navigator:browser").gBrowser.selectedBrowser.remoteType'), 5): break
            # Windows の Firefox 162 は、まれに、頁を動かすプロセスの無いまま起動し、どの頁もいつまでも開かない(SSH で走らせた時にだけ見た。わけは分からない)
            print("  firefox: 頁のプロセスが無いので、起動し直す", flush=True); self.close()
        else: raise RuntimeError("Firefox が頁のプロセスを起動できない")

    def _start(self, tmp, env):
        self.dir = tempfile.mkdtemp(prefix="fx", dir=tmp)
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        prefs = {"marionette.port": port, "app.update.disabledForTesting": True, "browser.shell.checkDefaultBrowser": False, "datareporting.policy.dataSubmissionEnabled": False,
                 "browser.startup.homepage_override.mstone": "ignore", "browser.startup.page": 0, "browser.aboutwelcome.enabled": False, "extensions.autoDisableScopes": 0,
                 "extensions.update.enabled": False, "xpinstall.signatures.required": False, "browser.sessionhistory.max_total_viewers": 8,
                 "dom.min_background_timeout_value": 4, "dom.timeout.enable_budget_timer_throttling": False}       # 後ろのタブの時計を遅らせない
        with open(self.dir + "/user.js", "w") as f: f.writelines(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items())
        # 拡張機能の画面を動かす許し。新しい Firefox(162 で確かめた)は、引数でなく環境変数の方を見る
        self.p = subprocess.Popen([self.exe(), "--headless", "--no-remote", "--marionette", "--remote-allow-system-access", "--profile", self.dir], env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1", **(env or {})}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def connect():
            try: return socket.create_connection(("127.0.0.1", port), 2)
            except OSError: return None
        self.s = wait(connect, 60, .2); self.s.settimeout(90); self.buf = b""; self.n = 0; self._read()
        self.cmd("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {}}}); self.cmd("WebDriver:SetTimeouts", {"script": 80000, "pageLoad": 60000})

    def _recv(self):
        d = self.s.recv(65536)
        if not d: raise RuntimeError("Firefox が閉じた")
        return d

    def _read(self):
        while b":" not in self.buf: self.buf += self._recv()
        n, rest = self.buf.split(b":", 1); n = int(n)
        while len(rest) < n: rest += self._recv()
        self.buf = rest[n:]; return json.loads(rest[:n])

    def cmd(self, name, params=None):
        self.n += 1; m = json.dumps([0, self.n, name, params or {}]).encode(); self.s.sendall(str(len(m)).encode() + b":" + m); r = self._read()
        if r[2]: raise RuntimeError(f"{name}: {r[2].get('error')} {r[2].get('message')}")
        v = r[3]; return v["value"] if isinstance(v, dict) and set(v) == {"value"} else v

    def chrome(self, script, *args):
        self.cmd("Marionette:SetContext", {"value": "chrome"})
        r = self.cmd("WebDriver:ExecuteAsyncScript", {"script": "const done = arguments[arguments.length - 1]; const args = arguments; (async () => {" + script + "})().then(done, (e) => done('ERR ' + e));", "args": list(args)})
        self.cmd("Marionette:SetContext", {"value": "content"})
        if isinstance(r, str) and r.startswith("ERR "): raise RuntimeError(r)
        return r

    def install(self, path): self.cmd("Addon:Install", {"path": os.path.abspath(path), "temporary": True})

    def addon(self, script):
        return self.chrome('const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs"); const a = await AddonManager.getAddonByID(args[0]); ' + script, ID)

    def background_running(self): return self.chrome('return WebExtensionPolicy.getByID(args[0]).extension.backgroundState;', ID) != "stopped"

    def start(self, tab, url):
        """開き始めて、読み終わるのを待たずに戻る"""
        self._go(tab); self.cmd("WebDriver:ExecuteScript", {"script": "setTimeout(() => location.href = arguments[0], 0)", "args": [url]})

    def _go(self, tab, front=False): self.cmd("WebDriver:SwitchToWindow", {"handle": tab, "focus": front})
    def front(self, tab): self._go(tab, True)
    def nav(self, tab, url): self._go(tab); self.cmd("WebDriver:Navigate", {"url": url})
    def back(self, tab): self._go(tab); self.cmd("WebDriver:Back")
    def close_tab(self, tab): self._go(tab); self.cmd("WebDriver:CloseWindow")

    def open(self, url, front=True):
        self._go(self.cmd("WebDriver:GetWindowHandles")[0])       # 今のタブが自分で閉ぢてゐることがある(設定の画面)
        tab = self.cmd("WebDriver:NewWindow", {"type": "tab", "focus": front})["handle"]; self._go(tab, front); self.cmd("WebDriver:Navigate", {"url": url}); return tab

    def page(self, tab, code):
        self._go(tab)       # 頁の側の世界で動かすために <script> を差し込み、答へも DOM で受け取る
        r = self.cmd("WebDriver:ExecuteAsyncScript", {"script": """const [code, done] = arguments, s = document.createElement("script");
            document.addEventListener("test-done", () => done(document.getElementById("test-out").textContent), { once: true });
            s.textContent = `(async () => { let r; try { r = [await (async () => {${code}})()]; } catch (e) { r = { error: String(e) }; }
              let o = document.getElementById("test-out"); if (!o) { o = document.createElement("script"); o.type = "text/plain"; o.id = "test-out"; document.head.append(o); }
              o.textContent = JSON.stringify(r); document.dispatchEvent(new Event("test-done")); })()`; document.head.append(s); s.remove();""", "args": [code]})
        r = json.loads(r)
        if isinstance(r, dict): raise RuntimeError(r["error"])
        return r[0] if r else None

    def early(self, tab, expr):
        """読み込みの途中の頁で、[document.readyState, 式の答え]"""
        return self.page(tab, f"return [document.readyState, await {expr}]")

    def popup(self, path="src/popup.html"):
        old = set(self.cmd("WebDriver:GetWindowHandles"))
        self.chrome('const w = Services.wm.getMostRecentWindow("navigator:browser"); w.gBrowser.addTrustedTab(WebExtensionPolicy.getByID(args[0]).getURL(args[1]), { inBackground: true });', ID, path)
        tab = wait(lambda: (set(self.cmd("WebDriver:GetWindowHandles")) - old or [None]).pop())
        wait(lambda: self.ext(tab, "typeof browser !== 'undefined' && document.readyState === 'complete'")); time.sleep(1); return tab

    def ext(self, tab, expr): self._go(tab); return self.cmd("WebDriver:ExecuteScript", {"script": "return " + expr, "args": []})
    def click(self, tab, i): self.ext(tab, f"document.getElementById('{i}').click()")

    def file(self, tab, i, path):
        self._go(tab); e = self.cmd("WebDriver:FindElement", {"using": "css selector", "value": "#" + i}); e = e.get("value", e)
        self.cmd("WebDriver:ElementSendKeys", {"id": list(e.values())[0], "text": os.path.abspath(path)})

    def stop_background(self):
        self.chrome('await WebExtensionPolicy.getByID(args[0]).extension.terminateBackground({ ignoreDevToolsAttached: true, disableResetIdleForTest: true });', ID)

    def close(self):
        try: self.cmd("Marionette:Quit", {"flags": ["eForceQuit"]})
        except Exception: pass
        try: self.p.wait(15)
        except Exception: self.p.kill(); self.p.wait()
        shutil.rmtree(self.dir, ignore_errors=True)


class Chrome:
    """DevTools の約束(CDP)をパイプで話す。ふつうの Chrome は --load-extension を受け付けないので、Extensions.loadUnpacked を使う"""
    name = "chrome"
    exe = staticmethod(lambda: find("CHROME", ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "/opt/google/chrome/chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]))

    def __init__(self, ext, tmp, env=None):
        self.dir = tempfile.mkdtemp(prefix="cr", dir=tmp); r1, self.w = os.pipe(); self.r, w2 = os.pipe()
        args = [self.exe(), "--headless=new", "--disable-gpu", "--disable-popup-blocking", "--no-first-run", "--no-default-browser-check", f"--user-data-dir={self.dir}",
                "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
                "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", *(env or {}).get("CHROME_FLAGS", "").split()]; how = {"env": {**os.environ, **(env or {})}, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        if os.name == "nt":       # Windows では 3・4 番の口を渡せないので、パイプのハンドルを引数で教へる
            import msvcrt
            hs = [msvcrt.get_osfhandle(r1), msvcrt.get_osfhandle(w2)]
            for h in hs: os.set_handle_inheritable(h, True)
            self.p = subprocess.Popen([*args, "--remote-debugging-io-pipes=%d,%d" % tuple(hs), "about:blank"], startupinfo=subprocess.STARTUPINFO(lpAttributeList={"handle_list": hs}), **how)
        else: self.p = subprocess.Popen(["bash", "-c", f'exec "$0" "$@" 3<&{r1} 4>&{w2}', *args, "about:blank"], pass_fds=(r1, w2), **how)
        os.close(r1); os.close(w2); self.n = 0; self.buf = b""; self.tabs = {}; self.q = queue.Queue(); threading.Thread(target=self._read, daemon=True).start()
        self.id = self.cmd("Extensions.loadUnpacked", {"path": os.path.abspath(ext)})["id"]; time.sleep(1.5)

    def _read(self):
        """届いた分を q に入れる。閉ぢたら b"" を入れて終はる(Windows の select はパイプを待てないので、別のスレッドで読む)"""
        while True:
            try: d = os.read(self.r, 1 << 20)
            except OSError: d = b""
            self.q.put(d)
            if not d: return

    def cmd(self, method, params=None, session=None, t=90):
        self.n += 1; q = {"id": self.n, "method": method, "params": params or {}}
        if session: q["sessionId"] = session
        os.write(self.w, json.dumps(q).encode() + b"\0"); end = time.time() + t
        while time.time() < end:
            while b"\0" in self.buf:
                x, self.buf = self.buf.split(b"\0", 1); x = json.loads(x)
                if x.get("id") != self.n: continue
                if "error" in x: raise RuntimeError(f"{method}: {x['error']}")
                return x["result"]
            try: d = self.q.get(timeout=1)
            except queue.Empty: continue
            if not d: raise RuntimeError("Chrome が閉じた")
            self.buf += d
        raise RuntimeError(method + ": 時間切れ")

    def _eval(self, tab, expr):
        r = self.cmd("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True}, self.tabs[tab])
        if "exceptionDetails" in r: raise RuntimeError(str(r["exceptionDetails"])[:400])
        return r["result"].get("value")

    def _loaded(self, tab): wait(lambda: self._eval(tab, "document.readyState") == "complete")

    def open(self, url, front=True):
        tab = self.cmd("Target.createTarget", {"url": url, "background": not front})["targetId"]
        self.tabs[tab] = self.cmd("Target.attachToTarget", {"targetId": tab, "flatten": True})["sessionId"]; self.cmd("Page.enable", session=self.tabs[tab])
        if url != "about:blank": wait(lambda: self._eval(tab, "location.href") != "about:blank")      # 作つたばかりのタブは、まだ空の頁のことがある
        self._loaded(tab); return tab

    def background_running(self): return any(t["type"] == "service_worker" and self.id in t["url"] for t in self.cmd("Target.getTargets")["targetInfos"])
    def start(self, tab, url): self.cmd("Page.navigate", {"url": url}, self.tabs[tab])
    def early(self, tab, expr): return self.page(tab, f"return [document.readyState, await {expr}]")
    def front(self, tab): self.cmd("Target.activateTarget", {"targetId": tab})
    def nav(self, tab, url): self.cmd("Page.navigate", {"url": url}, self.tabs[tab]); time.sleep(.1); self._loaded(tab)
    def close_tab(self, tab): self.cmd("Target.closeTarget", {"targetId": tab}); self.tabs.pop(tab)

    def back(self, tab):
        h = self.cmd("Page.getNavigationHistory", session=self.tabs[tab]); self.cmd("Page.navigateToHistoryEntry", {"entryId": h["entries"][h["currentIndex"] - 1]["id"]}, self.tabs[tab]); time.sleep(.3)

    def page(self, tab, code): return self._eval(tab, "(async () => {" + code + "})()")
    def popup(self, path="src/popup.html"): tab = self.open(f"chrome-extension://{self.id}/{path}", False); time.sleep(1); return tab
    def ext(self, tab, expr): return self._eval(tab, expr)
    def click(self, tab, i): self._eval(tab, f"document.getElementById('{i}').click()")

    def file(self, tab, i, path):
        s = self.tabs[tab]; root = self.cmd("DOM.getDocument", session=s)["root"]["nodeId"]; n = self.cmd("DOM.querySelector", {"nodeId": root, "selector": "#" + i}, s)["nodeId"]
        self.cmd("DOM.setFileInputFiles", {"nodeId": n, "files": [os.path.abspath(path)]}, s)

    def stop_background(self):
        sw = lambda: [t for t in self.cmd("Target.getTargets")["targetInfos"] if t["type"] == "service_worker" and self.id in t["url"]]
        for t in sw(): self.cmd("Target.closeTarget", {"targetId": t["targetId"]})
        wait(lambda: not sw(), 5)

    def close(self):
        try: self.cmd("Browser.close", t=5)
        except Exception: pass
        try: self.p.wait(10)
        except Exception: self.p.kill(); self.p.wait()
        shutil.rmtree(self.dir, ignore_errors=True)
