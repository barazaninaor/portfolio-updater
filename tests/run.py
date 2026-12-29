"""Runs the tests in a hidden Chrome: py tests/run.py [text in the test's name]. Python and Chrome are enough.
They can also be seen in a browser: py -m http.server, and then http://localhost:8000/tests/"""
import base64, functools, http.server, json, os, socket, struct, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")
CHROME = next(p for p in (Path(os.environ.get(v, "")) / "Google/Chrome/Application/chrome.exe" for v in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData")) if p.exists())

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
query = urllib.parse.urlencode({k: v for k, v in (("only", sys.argv[1] if len(sys.argv) > 1 else ""), ("ext", os.environ.get("EXT", ""))) if v})
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
    chrome = subprocess.Popen([str(CHROME), "--headless=new", "--remote-debugging-port=0", "--remote-allow-origins=*", f"--user-data-dir={profile}", "--no-first-run", "--window-size=1500,900", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        note = Path(profile) / "DevToolsActivePort"
        while not (note.exists() and note.read_text().strip()): time.sleep(.1)
        port = int(note.read_text().split()[0])
        page = next(t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page")
        link = socket.create_connection(("127.0.0.1", port)); stream = link.makefile("rb")
        link.sendall(f"GET /devtools/page/{page['id']} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        while stream.readline().strip(): pass
        count = 0
        def call(method, **params):
            global count
            count += 1
            data, mask = json.dumps({"id": count, "method": method, "params": params}).encode(), os.urandom(4)
            size = bytes([128 | len(data)]) if len(data) < 126 else b"\xfe" + struct.pack(">H", len(data))
            link.sendall(b"\x81" + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
            while True:
                size = stream.read(2)[1] & 127
                size = struct.unpack(">H", stream.read(2))[0] if size == 126 else struct.unpack(">Q", stream.read(8))[0] if size == 127 else size
                answer = json.loads(stream.read(size))
                if answer.get("id") == count: return answer["result"]
        call("Page.navigate", url=f"http://127.0.0.1:{server.server_port}/tests/index.html?{query}")
        while not call("Runtime.evaluate", expression="Boolean(window.done)")["result"].get("value"): time.sleep(.2)
        results = call("Runtime.evaluate", expression="done", awaitPromise=True, returnByValue=True)["result"]["value"]
    finally:
        chrome.kill()
        chrome.wait()
for test in results: print("FAIL" if test["error"] else "ok  ", f"{test['seconds']:6}s", test["name"], "\n" + test["error"] if test["error"] else "")
sys.exit(any(test["error"] for test in results))
