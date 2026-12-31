"""Save every predicted Tube arrival, once a minute, until a set time.

TfL only says what is about to happen, so a day we don't record is gone.
usage: python3 tools/record_london.py OUTFILE.jsonl.gz UNTIL
UNTIL is a London clock time such as 14:50, or a number of minutes such as 5m.
"""
import datetime, gzip, json, sys, time, urllib.request
from zoneinfo import ZoneInfo

URL = "https://api.tfl.gov.uk/Mode/tube/Arrivals?count=-1"
LONDON = ZoneInfo("Europe/London")
LONGEST = 5 * 3600 + 50 * 60  # GitHub stops a job after 6 hours; leave time to upload


def fetch(url):
    """Download JSON. TfL turns away Python's default name, so say what this is."""
    request = urllib.request.Request(url, headers={"User-Agent": "train-recorder/1.0"})
    with urllib.request.urlopen(request, timeout=30) as reply:
        return json.load(reply)


def stop_time(until, now):
    """When to stop, in Unix seconds."""
    if until.endswith("m"):
        return now + float(until[:-1]) * 60
    hour, minute = map(int, until.split(":"))
    here = datetime.datetime.fromtimestamp(now, LONDON)
    stop = here.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if stop <= here:
        stop += datetime.timedelta(days=1)
    return stop.timestamp()


def seconds(text):
    return round(datetime.datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp())


def shrink(predictions):
    """Keep [line, train, station, expected arrival], and only the soonest for each."""
    soonest = {}
    for p in predictions:
        key = (p["lineId"], p.get("vehicleId") or "", p["naptanId"])
        due = seconds(p["expectedArrival"])
        soonest[key] = min(due, soonest.get(key, due))
    return [[*key, due] for key, due in soonest.items()]


def main(out, until):
    start = time.time()
    end = stop_time(until, start)
    if end - start > LONGEST:
        # A late or repeated start: the slot this belongs to has already passed.
        print(f"{until} is more than 5h50m away, so this slot is over. Nothing to record.")
        gzip.open(out, "at").close()
        return
    saved = failed = 0
    while time.time() < end:
        began = time.time()
        try:
            rows = shrink(fetch(URL))
            with gzip.open(out, "at") as f:  # reopened each time, so a crash loses nothing saved
                f.write(json.dumps({"t": round(began), "rows": rows}, separators=(",", ":")) + "\n")
            saved += 1
        except Exception as problem:  # one bad minute must not end the recording
            failed += 1
            print("missed a snapshot:", type(problem).__name__, problem, flush=True)
        time.sleep(max(0, min(60 - (time.time() - began), end - time.time())))
    print(f"saved {saved} snapshots, missed {failed}")


if __name__ == "__main__":
    main(*sys.argv[1:])
