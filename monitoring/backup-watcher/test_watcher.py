import http.server, json, os, threading, time, unittest
os.environ.update(B2_KEY_ID="k", B2_APPLICATION_KEY="s", B2_API="http://127.0.0.1:8799")
import watcher
NOW = int(time.time() * 1000)
def f(name, age, size=5, action="upload"): return dict(fileName=name, uploadTimestamp=NOW - age * 1000, contentLength=size, action=action)
FILES = [f("hourly/%04d" % i, 9000 - i, i) for i in range(1500)] + [f("hourly/zz", 0, 9, "hide"), f("daily/a", 50), f("many/one_backup/v-1", 10), f("many/two_backup/v-1", 90000),
    f("pair/db.dump", 7200, 5000), f("pair/db.dump.sha256", 60, 64), f("pair/db.dump.sha256.bin", 50, 32), f("sums/x.sha256", 10),
    f("files/202611/full.tar", 90000, 9000), f("files/202612/changes.tar", 3600, 3)]
class B(http.server.BaseHTTPRequestHandler):
    def out(s, o):
        s.send_response(200); s.end_headers(); s.wfile.write(json.dumps(o).encode())
    def do_GET(s): s.out(dict(accountId="a", apiUrl=os.environ["B2_API"], authorizationToken="t"))
    def do_POST(s):
        b = json.loads(s.rfile.read(int(s.headers["Content-Length"])))
        if s.path.endswith("b2_list_buckets"): return s.out(dict(buckets=[dict(bucketName="one", bucketId="1")]))
        m = sorted((x for x in FILES if x["fileName"].startswith(b["prefix"]) and x["fileName"] >= (b["startFileName"] or "")), key=lambda x: x["fileName"])
        n = b["maxFileCount"]
        s.out(dict(files=m[:n], nextFileName=m[n]["fileName"] if len(m) > n else None))
    def log_message(s, *a): pass
threading.Thread(target=http.server.HTTPServer(("127.0.0.1", 8799), B).serve_forever, daemon=True).start()
class T(unittest.TestCase):
    def test(s):
        t = "\n".join(watcher.look(watcher.parse("A|one|hourly/|3; B|one|empty/|26\nC|gone|x/|3")))
        s.assertIn('backup_newest_timestamp_seconds{backup="A"} %.0f' % ((NOW - 7501000) / 1000), t)  # page 2, hidden file ignored
        s.assertIn('backup_newest_size_bytes{backup="A"} 1499', t)
        s.assertIn('backup_newest_timestamp_seconds{backup="B"} 0', t)
        s.assertIn('backup_newest_timestamp_seconds{backup="C"} 0', t)
        t2 = watcher.look(watcher.parse("S1|one|many/one_backup/|3; S2|one|many/two_backup/|3"))
        s.assertIn('backup_newest_timestamp_seconds{backup="S2"} %.0f' % ((NOW - 90000000) / 1000), t2)  # a good server hides no other
        s.assertIn('backup_limit_seconds{backup="B"} 93600', t)
    def test_checksums_and_subfolders(s):
        t = watcher.look(watcher.parse("P|one|pair/|3; O|one|sums/|3; F|one|files/|26|any-size"))
        s.assertIn('backup_newest_timestamp_seconds{backup="P"} %.0f' % ((NOW - 7200000) / 1000), t)  # the copy, not its checksum
        s.assertIn('backup_newest_size_bytes{backup="P"} 5000', t)
        s.assertIn('backup_newest_timestamp_seconds{backup="O"} 0', t)  # a checksum alone is no backup
        s.assertIn('backup_newest_timestamp_seconds{backup="F"} %.0f' % ((NOW - 3600000) / 1000), t)  # newest of all subfolders
        s.assertFalse([x for x in t if x.startswith('backup_newest_size_bytes{backup="F"}')])
    def test_settings(s):
        for wrong in ("", "A|one|x/", "A|one|x/|soon", "A|one|x|3", "A|one|x/|0", "|one|x/|3", "A|one|x/|3; A|one|y/|3", "A|one|x/|3|any", "A|one|x/|3|any-size|x"):
            with s.assertRaises(SystemExit): watcher.parse(wrong)
unittest.main()
