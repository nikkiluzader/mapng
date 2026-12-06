#!/usr/bin/env python3
"""The nightly update of MapNG's planet tiles (decision 2026-12-04: on the developer's PC, overnight).

Started by Windows Task Scheduler (scripts/planet/windows/nightly.ps1) every night; runs until a morning deadline and
picks up the next night where it stopped. Everything lives in one folder, ~/osm-planet/live:

    planet-*.osm.pbf     OSM's planet file, kept current with OSM's daily change files (pyosmium-up-to-date)
    work/state.json      planet.py's state (every block: its box, state, sizes, times) plus this job's own fields
    work/built/          every block's built tiles and side file (roads reaching into a neighbour block), kept
    nightly.log          the log; status.json, a copy of what goes to R2 ops/planet/status.json

The phases, decided each night from the state:
  1. seed-split   no blocks yet: cut the planet into blocks (planet.py split, at most 300 MB a block)
  2. seed-build   blocks not built yet: build them, longest first; nothing is uploaded until every block is built
  3. seed-upload  every block built: merge and upload every zoom-3 group (63 archives)
  4. rotation     then, night after night: bring the planet file up to date, pick the groups that are due (big
                  archives weekly, small ones monthly, the huge empty polar ones every 90 days), cut their blocks
                  out of the planet again, build, check, merge and upload them.

Each block is built once and checked: every tile must unzip and parse, and its tile and element counts must stay
within a few percent of the block's last build; a block that fails the check is built a second time and kept only
when both builds agree (the November build built every block twice: this machine crashes now and then in long runs).

Uploads never break the app: a group's new archive goes up under a new name, then osm-all/manifest.json is switched to
it, and the old archive is deleted three days later (apps may still hold the old manifest for a while). Never
`planet.py publish` here: it rewrites the manifest on its own terms.

    python scripts/planet/nightly.py [--until 08:00] [--jobs 7] [--dry-run]
"""
import argparse
import datetime as dt
import fcntl
import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import planet as P  # noqa: E402

LIVE = os.path.expanduser(os.environ.get("PLANET_LIVE", "~/osm-planet/live"))
WD = os.path.join(LIVE, "work")
R2 = os.path.join(P.REPO, "scripts", "r2.sh")
BIN = os.path.dirname(P.PY)
UP_TO_DATE = os.path.join(BIN, "pyosmium-up-to-date")
REPLICATION = "https://planet.openstreetmap.org/replication/day/"
# (overridable for a test run against a prefix nothing reads: PLANET_R2_ARCHIVES=osm-test)
ARCHIVES = os.environ.get("PLANET_R2_ARCHIVES", "osm-all")
MANIFEST_KEY = f"{ARCHIVES}/manifest.json"
STATUS_KEY = os.environ.get("PLANET_R2_STATUS", "ops/planet/status.json")
# the public page mapng.com/planet.html reads this one (served at /api/osm-tiles/progress, worker/index.js)
PROGRESS_KEY = os.environ.get("PLANET_R2_PROGRESS", "osm/planet-progress.json")
PROGRESS_EVERY_S = 300
GZ = P.START_ZOOM
RETIRE_AFTER_DAYS = 3
UPLOAD_MB_S = 4.5                   # the developer's upload: about 40 Mbit/s
# How often a group is rebuilt, by its archive's size (GB) and build time: the huge empty polar blocks take hours
# to build and barely change; big city groups change every day.
def interval_days(g):
    if g.get("cpu_h", 0) > 3 and g.get("gb", 0) < 1:
        return 90
    return 7 if g.get("gb", 0) >= 3 else 30


STATUS = {"phase": "start", "last_run": {}}
LOG_LINES = []


def log(*a):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(x) for x in a)
    print(line, flush=True)
    LOG_LINES.append(line)
    del LOG_LINES[:-40]


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def r2(*args, check=True):
    r = subprocess.run([R2, *args], capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f"r2.sh {' '.join(args)} failed: {r.stderr[-1500:]}")
    return r


def write_status(phase=None, push=True):
    if phase:
        STATUS["phase"] = phase
    STATUS["updated_at"] = now_iso()
    STATUS["disk_free_gb"] = round(P.free_gb())
    STATUS["log_tail"] = "\n".join(LOG_LINES[-15:])
    p = os.path.join(LIVE, "status.json")
    json.dump(STATUS, open(p + ".tmp", "w"), indent=1)
    os.replace(p + ".tmp", p)
    if push:
        try:
            r2("copyto", p, f"r2:mapng-osm/{STATUS_KEY}")
        except Exception as e:      # (the report is a convenience: never stop the job for it)
            log("status upload failed:", str(e)[-200:])


def planet_path(st):
    p = st.get("planet")
    if p and os.path.exists(p):
        return p
    found = sorted(f for f in os.listdir(LIVE) if f.startswith("planet-") and f.endswith(".osm.pbf"))
    if not found:
        raise SystemExit(f"no planet file in {LIVE}")
    return os.path.join(LIVE, found[-1])


def planet_timestamp(path):
    for opt in ("header.option.osmosis_replication_timestamp", "header.option.timestamp"):
        r = subprocess.run([P.OSMIUM, "fileinfo", "-g", opt, path], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.strip()
    return "?"


def update_planet(path, dry):
    """Bring the planet file up to date with OSM's daily change files (one download a day from OSM's servers)."""
    before = planet_timestamp(path)
    if dry:
        log(f"(dry run) would update {os.path.basename(path)} from {before}")
        return before
    P.check_space(os.path.getsize(path) / 2**30 * 1.1)     # (it writes the new file beside the old one)
    log(f"updating the planet file from {before}")
    t0 = time.time()
    # (the planet file names OSM's minute server in its header; this job uses the day files from the same place:
    # --ignore-osmosis-headers starts from the file's timestamp instead)
    for _ in range(10):                                     # (a run stops at its size limit when far behind)
        was = planet_timestamp(path)
        r = subprocess.run([UP_TO_DATE, "-v", "--ignore-osmosis-headers", "--server", REPLICATION, "-s", "4000", path],
                           capture_output=True, text=True)
        log("pyosmium-up-to-date:", r.returncode, (r.stderr.strip().splitlines() or [""])[-1][:200])
        if r.returncode == 0:
            break
        # 1: more to apply after this run's size limit; anything else, or 1 with no progress, is a failure
        if r.returncode != 1 or "Traceback" in r.stderr or planet_timestamp(path) == was:
            raise RuntimeError(f"pyosmium-up-to-date failed ({r.returncode}): {r.stderr[-1500:]}")
    P.drop_cache(path)
    after = planet_timestamp(path)
    log(f"planet file now at {after} ({time.time() - t0:.0f} s)")
    return after


# ── groups ─────────────────────────────────────────────────────────────────

def leaf_blocks(st):
    return {k: b for k, b in st["blocks"].items() if b["state"] not in ("split", "extracted", "empty")}


def groups_of(st):
    gs = {}
    for k, b in leaf_blocks(st).items():
        gs.setdefault(P.bkey(*P.group_of(b, GZ)), []).append(k)
    return gs


def group_stats(st, keys):
    bl = st["blocks"]
    return {"cpu_h": sum(bl[k].get("secs", 0) for k in keys) / 3600,
            "gb": sum(bl[k].get("out_mb", 0) for k in keys) / 1024}


def due_groups(st):
    """Groups whose turn has come, most overdue first: [(days overdue, group key, block keys)]."""
    ng = st["nightly"].setdefault("groups", {})
    today = dt.date.today()
    out = []
    for g, keys in groups_of(st).items():
        info = ng.setdefault(g, {})
        info.update({k: round(v, 2) for k, v in group_stats(st, keys).items()})
        last = info.get("published")
        overdue = (today - dt.date.fromisoformat(last)).days - interval_days(info) if last else 999
        if overdue >= 0:
            out.append((overdue, g, keys))
    out.sort(key=lambda t: (-t[0], t[1]))
    return out


# ── public progress ────────────────────────────────────────────────────────

def refresh_stage(st):
    """Where the refresh stands, in the public page's words, from the state alone (so a reporter run beside an
    older job gets the same answer): cutting, building, uploading (first refresh) or updating (the rotation)."""
    bl = st.get("blocks", {})
    if not bl or any(b["state"] == "extracted" for b in bl.values()):
        return "cutting"
    if st.get("nightly", {}).get("seeded"):
        return "updating"
    return "building" if any(b["state"] == "ready" for b in bl.values()) else "uploading"


def job_running():
    """True while a night run holds the lock (this process's own included: flock locks belong to each open file)."""
    with open(os.path.join(LIVE, "nightly.lock"), "a") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return True
        fcntl.flock(f, fcntl.LOCK_UN)
        return False


def uploading_from_log():
    """The group being uploaded, from the log's last "uploading planet-<g>-..." line with no "group <g> live" after
    it (a job started from code older than the status file's "uploading" field)."""
    lp = os.path.join(LIVE, "nightly.log")
    if not os.path.exists(lp):
        return None
    with open(lp, "rb") as f:
        f.seek(max(0, os.path.getsize(lp) - 200_000))
        tail = f.read().decode("utf-8", "replace").splitlines()
    current = None
    for line in tail:
        m = re.search(r" uploading planet-(\d+-\d+-\d+)-", line)
        if m:
            current = m.group(1)
        elif current and (f"group {current} live" in line or f"group {current} failed" in line
                          or " night run: " in line or " night run ends" in line or "STOPPED" in line):
            current = None
    return current


def public_progress():
    """The public progress document: planet.py's block map (progress_doc) plus the refresh's own fields. Counts,
    states and dates only: nothing about this PC (no paths, no names, no disk)."""
    doc = P.progress_doc(WD)
    st = P.load_state(WD)
    ng = st.get("nightly", {})
    target = (ng.get("data_ts") or "")[:10]
    uploading = None
    sp = os.path.join(LIVE, "status.json")
    if os.path.exists(sp):
        try:
            uploading = json.load(open(sp)).get("uploading")
        except ValueError:
            pass
    if not uploading:
        uploading = uploading_from_log()
    running = job_running()
    groups, total, sent = [], 0.0, 0.0
    for g, keys in sorted(groups_of(st).items()):
        info = ng.get("groups", {}).get(g, {})
        mb = sum(st["blocks"][k].get("out_mb", 0) for k in keys)
        state = "u" if info.get("published") and target and info.get("snapshot") == target else "w"
        if state == "w" and running and g == uploading:
            state = "r"
        total += mb
        sent += mb if state == "u" else 0
        _, x, y = (int(v) for v in g.split("-"))
        groups.append([x, y, state, round(mb)])
    doc["kind"] = "refresh"
    doc["refresh"] = {"stage": refresh_stage(st), "running": running, "snapshot": target}
    doc["upload"] = {"total_mb": round(total), "done_mb": round(sent), "groups": groups}
    return doc


def push_progress():
    """Write the public progress document and upload it. Never stops the job."""
    try:
        doc = public_progress()
        out = os.path.join(LIVE, "planet-progress.json")
        json.dump(doc, open(out + ".tmp", "w"), separators=(",", ":"))
        os.replace(out + ".tmp", out)
        r2("copyto", out, f"r2:mapng-osm/{PROGRESS_KEY}")
        return doc
    except Exception as e:          # (state file mid-write, a network blip: the next round tries again)
        log("progress upload failed:", str(e)[-200:])
        return None


def start_progress_reporter():
    def loop():
        while True:
            push_progress()
            time.sleep(PROGRESS_EVERY_S)
    threading.Thread(target=loop, daemon=True, name="progress").start()


def report_progress_beside():
    """--report-progress: report for a night run started from older code, every five minutes until it ends."""
    log("reporting public progress beside the running night job")
    while True:
        doc = push_progress()
        if not job_running():
            log("night job has ended: last progress report sent")
            return
        if doc:
            log(f"progress: {doc['refresh']['stage']}, {doc['done_mb']}/{doc['total_mb']} MB built, "
                f"{sum(1 for g in doc['upload']['groups'] if g[2] == 'u')} groups uploaded")
        time.sleep(PROGRESS_EVERY_S)


# ── building ───────────────────────────────────────────────────────────────

def archive_counts(path):
    """(tiles, elements) of an archive; raises when a tile does not unzip or parse."""
    from pmtiles.reader import MmapSource, all_tiles
    tiles = elements = 0
    with open(path, "r+b") as f:
        for _zxy, data in all_tiles(MmapSource(f)):
            elements += len(json.loads(gzip.decompress(data))["e"])
            tiles += 1
    return tiles, elements


def build_once(b, everything, out):
    """One build of block b into out (planet.py build_block, one builder run). Returns the builder's peak MB."""
    key = P.bkey(b["z"], b["x"], b["y"])
    src = os.path.join(WD, "blocks", f"{key}.osm.pbf")
    tmp = os.path.dirname(out)
    loc, opl = os.path.join(tmp, "loc.osm.pbf"), os.path.join(tmp, "in.opl")
    if not os.path.exists(opl):
        P.run([P.OSMIUM, "add-locations-to-ways", "--keep-member-nodes", "--ignore-missing-nodes", "-i", "flex_mem", src, "-o", loc, "--overwrite", "--no-progress"])
        P.run([P.OSMIUM, "cat", "-f", "opl,add_metadata=false,locations_on_ways=true", loc, "-o", opl, "--overwrite", "--no-progress"])
        os.remove(loc)
    r = P.run(["nice", "-n", "15", "/usr/bin/time", "-f", "%M", P.PY, P.BUILDER, opl, out, "--opl", "--block", f"{b['z']}/{b['x']}/{b['y']}",
               "--blocks", os.path.join(WD, "leaves.json")] + (["--all"] if everything else []))
    return int(r.stderr.strip().splitlines()[-1]) // 1024


def build_block(b, everything, data_ts):
    """Build, check and keep one block. Returns the state update."""
    key = P.bkey(b["z"], b["x"], b["y"])
    src = os.path.join(WD, "blocks", f"{key}.osm.pbf")
    tmp = os.path.join(WD, "tmp", key)
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    t0 = time.time()
    P.check_space(os.path.getsize(src) / 2**30 * 12)
    a = os.path.join(tmp, "a.pmtiles")
    peak = build_once(b, everything, a)
    if not os.path.exists(a):
        shutil.rmtree(tmp)
        os.remove(src)
        return {"state": "empty", "secs": round(time.time() - t0), "built_at": dt.date.today().isoformat()}
    attempts, why = 1, ""
    try:
        tiles, elements = archive_counts(a)
        pt, pe = b.get("tiles"), b.get("elements")
        if pt and pe and not (0.95 <= tiles / pt <= 1.10 and 0.95 <= elements / pe <= 1.10):
            why = f"counts moved: tiles {pt} -> {tiles}, elements {pe} -> {elements}"
    except Exception as e:
        why = f"unreadable: {str(e)[:200]}"
    if why:
        log(f"{key}: {why}; building again to compare")
        c = os.path.join(tmp, "b.pmtiles")
        peak = max(peak, build_once(b, everything, c))
        same, _n = P.tiles_equal(a, c)
        same = same and P.file_bytes(a + ".side") == P.file_bytes(c + ".side")
        attempts = 2
        if not same:
            shutil.rmtree(tmp)
            return {"state_note": f"mismatch ({why})", "failed_at": now_iso()}
        tiles, elements = archive_counts(a)
    os.makedirs(os.path.join(WD, "built"), exist_ok=True)
    dst = os.path.join(WD, "built", f"{key}.pmtiles")
    os.replace(a, dst)
    if os.path.exists(a + ".side"):
        os.replace(a + ".side", dst + ".side")
    elif os.path.exists(dst + ".side"):
        os.remove(dst + ".side")
    P.drop_cache(dst)
    shutil.rmtree(tmp)
    os.remove(src)
    return {"state": "built", "tiles": tiles, "elements": elements, "out_mb": round(os.path.getsize(dst) / 2**20, 1),
            "peak_mb": peak, "secs": round(time.time() - t0), "attempts": attempts,
            "built_at": dt.date.today().isoformat(), "data_ts": data_ts, "state_note": why and f"kept after a second build agreed: {why}"}


def build_many(st, keys, jobs, deadline, data_ts, dry):
    """Build these blocks (their extracts must be in work/blocks), longest first, until the deadline."""
    bl = st["blocks"]
    keys = sorted(keys, key=lambda k: -bl[k].get("secs", bl[k].get("mb", 0)))
    built, failed = [], []
    if dry:
        log(f"(dry run) would build {len(keys)} blocks")
        return keys, []
    everything = bool(st.get("all"))
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        futs, pending = {}, list(keys)

        def submit_next():
            while pending:
                k = pending[0]
                left = (deadline - dt.datetime.now()).total_seconds()
                est = bl[k].get("secs", 600)
                # (a block that can't finish tonight waits, unless it is longer than any night: those start first
                # thing and run on into the day at low priority)
                if left <= 0 or (est > left and est < 6 * 3600):
                    pending.pop(0)
                    continue
                pending.pop(0)
                futs[pool.submit(build_block, dict(bl[k]), everything, data_ts)] = k
                return True
            return False

        for _ in range(jobs):
            submit_next()
        while futs:
            for f in as_completed(list(futs)):
                k = futs.pop(f)
                try:
                    res = f.result()
                except Exception as e:
                    res = {"state_note": f"failed: {str(e)[-300:]}", "failed_at": now_iso()}
                st = P.update_state(WD, lambda s, k=k, res=res: s["blocks"][k].update(res))
                bl.update(st["blocks"])
                (built if res.get("state") in ("built", "empty") else failed).append(k)
                if res.get("state") == "built" and res.get("state_note"):
                    STATUS["last_run"].setdefault("errors", []).append(f"note, {k}: {res['state_note']}")
                log(k, json.dumps(res)[:300])
                STATUS["last_run"]["built"] = len(built)
                STATUS["last_run"]["failed"] = failed
                write_status()
                submit_next()
                break
    return built, failed


# ── merge and upload ───────────────────────────────────────────────────────

def publish_group(st, g, dry, side=None):
    """Merge group g from its built blocks and every side line reaching into it, upload it under a new name and
    switch the manifest to it. Returns the uploaded key."""
    keys = sorted(k for k in groups_of(st)[g] if st["blocks"][k]["state"] == "built")
    gt = tuple(int(x) for x in g.split("-"))
    if dry:
        log(f"(dry run) would merge and upload group {g} ({len(keys)} blocks)")
        return None
    extra = (side if side is not None else P.load_side(WD, st, GZ)).get(gt, {})
    out = P.merge_group(WD, st, gt, keys, extra, delete_built=False)
    # (a name never used before, time included: archives are cached as unchanging, so one is never overwritten)
    name = os.path.basename(out)[:-len(".pmtiles")] + time.strftime("-%H%M.pmtiles")
    os.replace(out, os.path.join(os.path.dirname(out), name))
    out = os.path.join(os.path.dirname(out), name)
    size_gb = os.path.getsize(out) / 2**30
    log(f"uploading {name} ({size_gb:.1f} GB, about {size_gb * 1024 / UPLOAD_MB_S / 60:.0f} min)")
    r2("copyto", out, f"r2:mapng-osm/{ARCHIVES}/{name}")
    os.remove(out)
    # the manifest: switch the group's entry to the new archive (read fresh, changed, written back)
    mp = os.path.join(LIVE, "manifest.json")
    r2("copyto", f"r2:mapng-osm/{MANIFEST_KEY}", mp)
    man = json.load(open(mp))
    region = f"planet-{g}"
    old = next((a for a in man["archives"] if a.get("region") == region), None)
    w, s, e, n = P.tile_bbox(*gt)
    snapshot = min((st["blocks"][k].get("data_ts") or "?") for k in keys)[:10]
    entry = {"region": region, "key": f"{ARCHIVES}/{name}",
             "bounds": old["bounds"] if old else [w - 1e-6, s - 1e-6, e + 1e-6, n + 1e-6],
             "built_at": now_iso(), "zoom": P.TILE_ZOOM, "all": True, "snapshot": snapshot}
    man["archives"] = [a for a in man["archives"] if a.get("region") != region] + [entry]
    man["archives"].sort(key=lambda a: a["region"])
    json.dump(man, open(mp + ".new", "w"), indent=1)
    r2("copyto", mp + ".new", f"r2:mapng-osm/{MANIFEST_KEY}")
    os.remove(mp + ".new")
    if old and old["key"] != entry["key"]:
        retire_on = (dt.date.today() + dt.timedelta(days=RETIRE_AFTER_DAYS)).isoformat()
        st["nightly"].setdefault("retire", []).append({"key": old["key"], "on": retire_on})
    info = st["nightly"].setdefault("groups", {}).setdefault(g, {})
    info.update({"published": dt.date.today().isoformat(), "key": entry["key"], "snapshot": snapshot})
    log(f"group {g} live: {entry['key']} (data of {snapshot})")
    return entry["key"]


def retire_old(st, dry):
    keep = []
    for r in st["nightly"].get("retire", []):
        if r["on"] <= dt.date.today().isoformat():
            if dry:
                log(f"(dry run) would delete {r['key']}")
                keep.append(r)
                continue
            res = r2("deletefile", f"r2:mapng-osm/{r['key']}", check=False)
            log(f"deleted the replaced archive {r['key']}" if res.returncode == 0 else f"could not delete {r['key']}: {res.stderr[-200:]}")
            if res.returncode != 0 and "not found" not in res.stderr:      # (already gone counts as done)
                keep.append(r)
        else:
            keep.append(r)
    st["nightly"]["retire"] = keep


# ── the night ──────────────────────────────────────────────────────────────

def deadline_from(until):
    h, m = map(int, until.split(":"))
    now = dt.datetime.now()
    d = now.replace(hour=h, minute=m, second=0, microsecond=0)
    return d if d > now + dt.timedelta(minutes=30) else d + dt.timedelta(days=1)


def refresh_handoff(st, dry):
    """Once a week: the dead man's switch's handoff page and the cleaned tracking files to R2 (scripts/dms/build.mjs),
    so the copy a successor would find is never more than a week old. Never stops the night."""
    week = dt.date.today().strftime("%G-W%V")
    if st["nightly"].get("handoff_week") == week or dry:
        return
    try:
        r = subprocess.run([P.NODE, os.path.join(P.REPO, "scripts", "dms", "build.mjs"), "--upload"],
                           capture_output=True, text=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired) as e:
        log("handoff page refresh failed, night goes on:", e)
        STATUS["last_run"]["errors"].append(f"handoff refresh: {e}")
        return
    if r.returncode == 0:
        st["nightly"]["handoff_week"] = week
        log("handoff page refreshed in R2")
    else:
        log("handoff page refresh failed:", r.stderr[-300:])


def save(st):
    P.update_state(WD, lambda s: s.update({k: v for k, v in st.items() if k != "blocks"}))


def night(args):
    os.makedirs(WD, exist_ok=True)
    deadline = deadline_from(args.until)
    st = P.load_state(WD)
    st.setdefault("nightly", {})
    plan = planet_path(st)
    STATUS["last_run"] = {"started": now_iso(), "deadline": deadline.isoformat(timespec="minutes"), "built": 0,
                          "failed": [], "uploaded": [], "errors": []}
    log(f"night run: until {deadline:%Y-%m-%d %H:%M}, {args.jobs} jobs, planet {os.path.basename(plan)}, {P.free_gb():.0f} GB free")
    P.start_cache_trimmer(plan, os.path.join(WD, "blocks"), os.path.join(WD, "tmp"))
    refresh_handoff(st, args.dry_run)
    if not args.dry_run:
        start_progress_reporter()

    # 1. seed-split
    if not st["blocks"]:
        write_status("seed-split")
        if args.dry_run:
            log("(dry run) would split the planet into blocks")
            return
        P.cmd_split(argparse.Namespace(workdir=WD, source=plan, all=True, max_mb=300.0, batch=16, keep_filtered=True))
        st = P.load_state(WD)
        st.setdefault("nightly", {})["data_ts"] = planet_timestamp(plan)
        # (build times from the November build, where the blocks match: the longest start first)
        rec = os.path.expanduser("~/osm-planet/work-all-records/state.json")
        if os.path.exists(rec):
            old = json.load(open(rec))["blocks"]
            for k, b in st["blocks"].items():
                if k in old and old[k].get("secs"):
                    b.setdefault("secs", old[k]["secs"])
        P.save_state(WD, st)
    data_ts = st["nightly"].get("data_ts") or planet_timestamp(plan)
    STATUS["planet_timestamp"] = data_ts

    leaves = sorted(k for k, b in st["blocks"].items() if b["state"] not in ("split", "extracted"))
    json.dump(leaves, open(os.path.join(WD, "leaves.json"), "w"))
    todo = [k for k, b in st["blocks"].items() if b["state"] == "ready"]

    # 2. seed-build
    if todo and not st["nightly"].get("seeded"):
        write_status("seed-build")
        STATUS["last_run"]["planned"] = len(todo)
        built, failed = build_many(st, todo, args.jobs, deadline, data_ts, args.dry_run)
        st = P.load_state(WD)
        left = [k for k, b in st["blocks"].items() if b["state"] == "ready"]
        STATUS["queue"] = len(left)
        if left:
            STATUS["last_run"]["stopped_for_morning"] = True
            finish(st, "seed-build")
            return

    # 3. seed-upload: every group once, in the order the November build went (biggest data first)
    if not st["nightly"].get("seeded"):
        write_status("seed-upload")
        groups = groups_of(st)
        done = {g for g, i in st["nightly"].get("groups", {}).items() if i.get("published")}
        side = None if args.dry_run else P.load_side(WD, st, GZ)
        for g in sorted(groups, key=lambda g: -group_stats(st, groups[g])["gb"]):
            if g in done:
                continue
            if dt.datetime.now() > deadline and not args.dry_run:
                STATUS["last_run"]["stopped_for_morning"] = True
                break
            try:
                STATUS["uploading"] = g
                write_status()
                key = publish_group(st, g, args.dry_run, side)
                if key:
                    STATUS["last_run"]["uploaded"].append(g)
                save(st)
                write_status()
            except Exception as e:
                STATUS["last_run"]["errors"].append(f"group {g}: {str(e)[-300:]}")
                log(f"group {g} failed: {e}")
        if all(i.get("published") for g, i in st["nightly"].get("groups", {}).items() if g in groups) \
                and set(groups) <= set(st["nightly"].get("groups", {})):
            st["nightly"]["seeded"] = True
        finish(st, "seed-upload")
        return

    # 4. rotation
    write_status("update-planet")
    data_ts = update_planet(plan, args.dry_run)
    st["nightly"]["data_ts"] = data_ts
    STATUS["planet_timestamp"] = data_ts
    save(st)
    due = due_groups(st)
    if args.force_group:
        due = [(0, g, k) for g, k in groups_of(st).items() if g in args.force_group.split(",")]
    hours = (deadline - dt.datetime.now()).total_seconds() / 3600
    chosen, budget = [], hours * 0.85
    for _over, g, keys in due:
        gs = group_stats(st, keys)
        cost = gs["cpu_h"] / args.jobs * 1.3 + gs["gb"] * 1024 / UPLOAD_MB_S / 3600
        if chosen and cost > budget:
            continue
        chosen.append((g, keys))
        budget -= cost
    STATUS["last_run"]["planned"] = sum(len(k) for _g, k in chosen)
    STATUS["queue"] = len(due) - len(chosen)
    log(f"{len(due)} groups due; tonight: {', '.join(g for g, _ in chosen) or 'none'}")
    for g, keys in chosen:
        if dt.datetime.now() > deadline:
            STATUS["last_run"]["stopped_for_morning"] = True
            break
        write_status(f"group {g}: extract")
        bl = st["blocks"]
        tiles = [(bl[k]["z"], bl[k]["x"], bl[k]["y"]) for k in keys]
        if args.dry_run:
            log(f"(dry run) would extract {len(tiles)} blocks of group {g}")
        else:
            P.check_space(sum(bl[k].get("mb", 50) for k in keys) / 1024 * 1.3)
            P.extract_children(plan, WD, tiles, 32)
            for k in keys:
                p = os.path.join(WD, "blocks", f"{k}.osm.pbf")
                bl[k]["mb"] = round(os.path.getsize(p) / 2**20, 1) if os.path.exists(p) else 0
        write_status(f"group {g}: build")
        built, failed = build_many(st, keys, args.jobs, deadline + dt.timedelta(hours=2), data_ts, args.dry_run)
        st = P.load_state(WD)
        for k in keys:                       # (extracts left behind by blocks that did not build)
            p = os.path.join(WD, "blocks", f"{k}.osm.pbf")
            if os.path.exists(p):
                os.remove(p)
        if failed:
            STATUS["last_run"]["errors"].append(f"group {g}: {len(failed)} blocks failed ({', '.join(failed[:5])}); its archive stays as it was")
            continue
        STATUS["uploading"] = g
        write_status(f"group {g}: upload")
        try:
            if publish_group(st, g, args.dry_run):
                STATUS["last_run"]["uploaded"].append(g)
            save(st)
        except Exception as e:
            STATUS["last_run"]["errors"].append(f"group {g}: {str(e)[-300:]}")
            log(f"group {g} failed: {e}")
    retire_old(st, args.dry_run)
    finish(st, "done")


def finish(st, phase):
    save(st)
    pub = [i.get("snapshot") for i in st["nightly"].get("groups", {}).values() if i.get("published")]
    STATUS["oldest_block"] = min(pub) if pub else "not published yet"
    STATUS["last_run"]["finished"] = now_iso()
    STATUS.pop("uploading", None)
    log(f"night run ends ({phase}); {P.free_gb():.0f} GB free")
    write_status("done" if phase == "done" else f"{phase} (continues tomorrow)" if STATUS["last_run"].get("stopped_for_morning") else phase)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--until", default="08:00", help="local time to stop starting new work")
    ap.add_argument("--jobs", type=int, default=7)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force-group", help="rebuild these groups tonight whether due or not (tests)")
    ap.add_argument("--report-progress", action="store_true",
                    help="only report public progress for a night run already going (started from older code)")
    args = ap.parse_args()
    os.makedirs(LIVE, exist_ok=True)
    if args.report_progress:
        report_progress_beside()
        return
    lock = open(os.path.join(LIVE, "nightly.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("another night run is still going: leaving it be")
        return
    try:
        night(args)
    except BaseException as e:             # (SystemExit from the space check included)
        STATUS["last_run"].setdefault("errors", []).append(f"stopped: {str(e)[-500:]}")
        log("STOPPED:", e)
        STATUS["last_run"]["finished"] = now_iso()
        write_status("stopped with an error")
        raise
    finally:
        if not args.dry_run:            # (the lock let go first, so the page shows the night as over)
            fcntl.flock(lock, fcntl.LOCK_UN)
            push_progress()


if __name__ == "__main__":
    main()
