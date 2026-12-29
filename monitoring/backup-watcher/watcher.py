"""Tells Prometheus how old the newest backup in each Backblaze folder is. Standard library only.

B2_KEY_ID, B2_APPLICATION_KEY  the "backup-watcher" key: listBuckets and listFiles, nothing else
WATCH                          name|bucket|folder/|hours, one per line or separated by ";"
                               name|bucket|folder/|hours|any-size for copies whose size varies by nature
"""
import base64
import http.server
import json
import os
import sys
import threading
import time
import urllib.request

API = os.environ.get("B2_API", "https://api.backblazeb2.com")
CHECKSUMS = (".sha256", ".sha256.bin")  # tiny files beside a copy; they are not the copy
EVERY = int(os.environ.get("EVERY_SECONDS", "900"))


def parse(text):
    watches = []
    for number, line in enumerate((x for x in text.replace(";", "\n").splitlines() if x.strip()), 1):
        parts = [part.strip() for part in line.split("|")]
        try:
            name, bucket, folder, hours = parts[:4]
            hours = float(hours)
        except ValueError:
            raise SystemExit(f"config: entry {number} of WATCH must be name|bucket|folder/|hours")
        if parts[4:] not in ([], ["any-size"]):
            raise SystemExit(f"config: entry {number} of WATCH may only add |any-size after the hours")
        if not name or not bucket or not folder.endswith("/") or not 0 < hours < float("inf"):
            raise SystemExit(f"config: entry {number} of WATCH needs a name, a bucket, a folder ending in / and hours above 0")
        if name in (w[0] for w in watches):
            raise SystemExit(f"config: entry {number} of WATCH repeats a name; each name must be different")
        watches.append((name, bucket, folder, hours, not parts[4:]))
    if not watches:
        raise SystemExit("config: WATCH is empty; see .env.example next to compose.yaml")
    return watches


def call(url, headers, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(url, data, headers), timeout=60) as answer:
        return json.load(answer)


def newest(login, bucket_id, folder):
    """Time in seconds and size of the newest file, (0, 0) when there is none. Hidden files and checksums don't count, subfolders do."""
    best, start = (0, 0), None
    while True:
        page = call(login["apiUrl"] + "/b2api/v2/b2_list_file_names", {"Authorization": login["authorizationToken"]},
                    {"bucketId": bucket_id, "prefix": folder, "maxFileCount": 1000, "startFileName": start})
        for f in page["files"]:
            if f.get("action") == "upload" and not f["fileName"].endswith(CHECKSUMS):
                best = max(best, (f["uploadTimestamp"] / 1000, f["contentLength"]))
        start = page["nextFileName"]
        if not start:
            return best


def look(watches):
    pair = os.environ["B2_KEY_ID"] + ":" + os.environ["B2_APPLICATION_KEY"]
    login = call(API + "/b2api/v2/b2_authorize_account",
                 {"Authorization": "Basic " + base64.b64encode(pair.encode()).decode()})
    buckets = {b["bucketName"]: b["bucketId"] for b in call(
        login["apiUrl"] + "/b2api/v2/b2_list_buckets", {"Authorization": login["authorizationToken"]},
        {"accountId": login["accountId"]})["buckets"]}
    lines = []
    for name, bucket, folder, hours, compare_size in watches:
        # A bucket that is gone counts as "no backup", so that it raises the alarm instead of stopping the others.
        when, size = newest(login, buckets[bucket], folder) if bucket in buckets else (0, 0)
        label = '{backup="%s"}' % name.replace("\\", "").replace('"', "")
        lines += [f"backup_newest_timestamp_seconds{label} {when:.0f}", f"backup_limit_seconds{label} {hours * 3600:.0f}"]
        if compare_size:  # without this figure BackupMuchSmaller has nothing to compare
            lines.append(f"backup_newest_size_bytes{label} {size}")
    return lines + [f"backup_watcher_last_success_timestamp_seconds {time.time():.0f}"]


state = {"text": ""}


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if state["text"] else 503)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(state["text"].encode())

    def log_message(self, *_):
        pass


def main():
    watches = parse(os.environ.get("WATCH", ""))
    for setting in ("B2_KEY_ID", "B2_APPLICATION_KEY"):
        if not os.environ.get(setting):
            raise SystemExit(f"config: {setting} is not set; see .env.example next to compose.yaml")
    if sys.argv[1:] == ["check-config"]:  # used by scripts/validate.sh
        print("settings ok:", len(watches), "backups")
        return
    server = http.server.ThreadingHTTPServer(("", int(os.environ.get("PORT", "9100"))), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    while True:
        try:
            state["text"] = "\n".join(look(watches)) + "\n"
            print("looked at", len(watches), "backups", flush=True)
        except Exception as error:  # Keep the last answer; BackupWatcherBlind reports a longer silence.
            print("could not look:", type(error).__name__, getattr(error, "code", ""), flush=True)
        time.sleep(EVERY)


if __name__ == "__main__":
    main()
