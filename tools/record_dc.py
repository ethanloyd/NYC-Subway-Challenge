"""Save where every Washington Metro train is, every 20 seconds, until a set time.

WMATA only says where trains are now, so a day we don't record is gone.
usage: python3 tools/record_dc.py OUTFILE.jsonl.gz UNTIL
UNTIL is a Washington clock time such as 14:50, or a number of minutes such as 5m.
Needs: pip install gtfs-realtime-bindings==3.0.0, and a free WMATA key in the WMATA_KEY
environment variable. Never write the key in a file here, because the code is public.
"""
import datetime, gzip, json, os, sys, time, urllib.error, urllib.request
from zoneinfo import ZoneInfo

from google.transit import gtfs_realtime_pb2 as gtfs

URL = "https://api.wmata.com/gtfs/rail-gtfsrt-vehiclepositions.pb"
WASHINGTON = ZoneInfo("America/New_York")
ROUTES = {"RED", "ORANGE", "SILVER", "BLUE", "YELLOW", "GREEN"}  # anything else isn't carrying passengers
EVERY = 20                    # seconds. Trains stop for about 40, so a slower recorder misses some
LONGEST = 5 * 3600 + 50 * 60  # GitHub stops a job after 6 hours; leave time to upload


def fetch():
    request = urllib.request.Request(URL, headers={"User-Agent": "train-recorder/1.0"})
    if os.environ.get("WMATA_KEY"):
        request.add_unredirected_header("api_key", os.environ["WMATA_KEY"].strip())
    with urllib.request.urlopen(request, timeout=15) as reply:
        return gtfs.FeedMessage.FromString(reply.read())


def stop_time(until, now):
    """When to stop, in Unix seconds."""
    if until.endswith("m"):
        return now + float(until[:-1]) * 60
    hour, minute = map(int, until.split(":"))
    here = datetime.datetime.fromtimestamp(now, WASHINGTON)
    stop = here.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if stop <= here:
        stop += datetime.timedelta(days=1)
    return stop.timestamp()


def shrink(feed):
    """Keep [line, trip, train, cars, stop number, stopped or not, platform] for each train."""
    rows = []
    for entity in feed.entity:
        v = entity.vehicle
        # Now and then a train loses its stop number for one snapshot.
        if v.trip.route_id in ROUTES and v.trip.trip_id and v.current_stop_sequence:
            rows.append([v.trip.route_id, v.trip.trip_id, v.vehicle.id, v.vehicle.license_plate,
                         v.current_stop_sequence, int(v.current_status == v.STOPPED_AT), v.stop_id])
    return {"t": feed.header.timestamp, "rows": rows}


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
            snap = shrink(fetch())
            with gzip.open(out, "at") as f:  # reopened each time, so a crash loses nothing saved
                f.write(json.dumps(snap, separators=(",", ":")) + "\n")
            saved += 1
        except Exception as problem:  # one bad moment must not end the recording
            if isinstance(problem, urllib.error.HTTPError) and problem.code in (401, 403) and not saved:
                sys.exit(f"WMATA refused the key ({problem.code}). Check the WMATA_KEY secret on GitHub.")
            failed += 1
            print("missed a snapshot:", type(problem).__name__, problem, flush=True)
        time.sleep(max(0, min(EVERY - (time.time() - began), end - time.time())))
    print(f"saved {saved} snapshots, missed {failed}")


if __name__ == "__main__":
    main(*sys.argv[1:])
