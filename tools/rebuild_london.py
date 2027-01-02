"""Turn a day of recorded Tube predictions into the trains that ran.

usage: python3 tools/rebuild_london.py OUTFILE.json.gz RECORDING.jsonl.gz [more recordings]
Prints a short report in Markdown.
"""
import collections, datetime, gzip, json, sys, time
from zoneinfo import ZoneInfo

from record_london import fetch

LONDON = ZoneInfo("Europe/London")
API = "https://api.tfl.gov.uk/Line/"
LINES = ["bakerloo", "central", "circle", "district", "hammersmith-city", "jubilee",
         "metropolitan", "northern", "piccadilly", "victoria", "waterloo-city"]
# These four share tracks, and one train can be listed under several of their names.
SHARED = {"circle", "district", "hammersmith-city", "metropolitan"}
CLOSE = 130        # a last prediction this near its time counts as an arrival (two snapshots)
NEW_VISIT = 420    # a prediction that leaps this much later is the train's next visit
AWAY = 200         # so is one that comes back after this long
STUCK = {"940GZZLUCSM": 300}  # Chesham's trains never show as arrived: they stay four minutes away until they
                              # leave. So take the first prediction less than this many seconds ahead.
REST = 1200        # a train unseen this long starts a new trip
HOLE = 180         # snapshots further apart than this are a hole in the recording


def group(line):
    return "sub-surface" if line in SHARED else line


def snapshots(files):
    """Every snapshot in time order. Jobs can overlap, so sort by each file's first one."""
    def read(name):
        with gzip.open(name, "rt") as f:
            for text in f:
                yield json.loads(text)
    firsts = []
    for name in files:
        first = next(read(name), None)
        if first:
            firsts.append((first["t"], name))
    last = 0
    for _, name in sorted(firsts):
        for snap in read(name):
            if snap["t"] > last:
                last = snap["t"]
                yield snap


def arrivals(snaps):
    """The last prediction before a train drops off a station's list is its arrival."""
    waiting, trains, times = {}, collections.defaultdict(list), []
    counts = collections.Counter()

    def finish(key, seen, due):
        if due - seen < CLOSE:
            trains[key[:2]].append((due, key[2]))
        else:
            counts["vanished"] += 1

    for snap in snaps:
        now = snap["t"]
        times.append(now)
        soonest = {}
        for line, train, station, due in snap["rows"]:
            counts["predictions"] += 1
            if not train.strip("0"):
                counts["no number"] += 1
                continue
            key = (group(line), train, station)
            soonest[key] = min(due, soonest.get(key, due))
        for key, due in soonest.items():
            if key[2] in STUCK:
                seen, arrived = waiting.get(key, (0, False))
                arrived = arrived and now - seen <= AWAY
                if not arrived and due - now < STUCK[key[2]]:
                    trains[key[:2]].append((due, key[2]))
                    arrived = True
                waiting[key] = (now, arrived)
                continue
            if key in waiting:
                seen, before = waiting[key]
                if due - before > NEW_VISIT or now - seen > AWAY:
                    finish(key, seen, before)
            waiting[key] = (now, due)
    for key, (seen, due) in waiting.items():
        if key[2] in STUCK:
            continue
        if times and due <= times[-1]:   # anything later had not happened yet
            finish(key, seen, due)
    return trains, times, counts


def trips(trains):
    """Split each train's day wherever it went unseen for a while."""
    out = []
    for (line, train), stops in sorted(trains.items()):
        trip = []
        for due, station in sorted(stops):
            if trip and due - trip[-1][1] > REST:
                out.append({"line": line, "train": train, "stops": trip})
                trip = []
            if not trip or trip[-1][0] != station:
                trip.append([station, due])
        out.append({"line": line, "train": train, "stops": trip})
    return [t for t in out if len(t["stops"]) > 1]


def patient(url):
    """TfL is sometimes briefly unavailable, so try a few times before giving up."""
    for wait in (5, 15, 45, 90):
        try:
            return fetch(url)
        except OSError:
            time.sleep(wait)
    return fetch(url)


def neighbours():
    """Which stations are next door to each other on each line, and every station's name."""
    near, names = collections.defaultdict(set), {}
    for line in LINES:
        for way in ("inbound", "outbound"):
            url = f"{API}{line}/Route/Sequence/{way}?serviceTypes=Regular&excludeCrowding=true"
            route = patient(url)
            for part in route["stopPointSequences"]:
                for stop in part["stopPoint"]:
                    names[stop["id"]] = stop["name"].replace(" Underground Station", "")
            for order in route["orderedLineRoutes"]:
                for a, b in zip(order["naptanIds"], order["naptanIds"][1:]):
                    near[group(line)] |= {(a, b), (b, a)}
    return near, names


def roll_call(found):
    """Which train numbers ran, and how many were out at 9 AM and 6 PM, to check against TfL's working timetables."""
    numbers, out = collections.defaultdict(set), collections.Counter()
    for trip in found:
        numbers[trip["line"]].add(trip["train"])
    for hour in (9, 18):
        days = {datetime.datetime.fromtimestamp(t["stops"][0][1], LONDON).date() for t in found}
        for when in (datetime.datetime(d.year, d.month, d.day, hour, tzinfo=LONDON).timestamp() for d in days):
            for line in numbers:
                running = {t["train"] for t in found if t["line"] == line and t["stops"][0][1] <= when <= t["stops"][-1][1]}
                out[line, hour] = max(out[line, hour], len(running))
    lines = ["", "### Trains seen", "", "| Line | Out at 9 AM | Out at 6 PM | Numbers |", "|---|---|---|---|"]
    return lines + [f"| {k} | {out[k, 9]} | {out[k, 18]} | {' '.join(sorted(v))} |" for k, v in sorted(numbers.items())]


def report(found, times, counts, near):
    clock = lambda t: datetime.datetime.fromtimestamp(t, LONDON).strftime("%a %H:%M")
    hops, good = collections.Counter(), collections.Counter()
    for trip in found:
        for (a, _), (b, _) in zip(trip["stops"], trip["stops"][1:]):
            hops[trip["line"]] += 1
            good[trip["line"]] += (a, b) in near[trip["line"]]
    holes = [(a, b) for a, b in zip(times, times[1:]) if b - a > HOLE]
    total = sum(hops.values())
    lines = ["## London recording", "",
             f"- Recorded {clock(times[0])} to {clock(times[-1])}, {len(times)} snapshots",
             f"- Rebuilt {len(found)} trips and {total} hops, "
             f"{100 * sum(good.values()) / max(total, 1):.1f}% of them to the station next door",
             f"- Predictions without a train number: {100 * counts['no number'] / max(counts['predictions'], 1):.1f}%",
             f"- Holes over {HOLE // 60} minutes: {len(holes)}"]
    lines += [f"  - {clock(a)} to {clock(b)} ({(b - a) // 60} min)" for a, b in holes]
    lines += ["", "| Line | Hops | Next door |", "|---|---|---|"]
    lines += [f"| {k} | {n} | {100 * good[k] / n:.1f}% |" for k, n in sorted(hops.items())]
    lines += roll_call(found)
    return "\n".join(lines), holes


def main(out, *files):
    trains, times, counts = arrivals(snapshots(files))
    if not times:
        sys.exit("The recordings are empty.")
    found = trips(trains)
    near, names = neighbours()
    text, holes = report(found, times, counts, near)
    with gzip.open(out, "wt") as f:
        json.dump({"from": times[0], "to": times[-1], "holes": holes,
                   "stations": names, "trips": found}, f, separators=(",", ":"))
    print(text)


if __name__ == "__main__":
    main(*sys.argv[1:])
