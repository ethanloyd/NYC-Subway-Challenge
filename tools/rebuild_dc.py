"""Turn a day of recorded Washington Metro positions into the trains that ran.

usage: python3 tools/rebuild_dc.py OUTFILE.json.gz RECORDING.jsonl.gz [more recordings]
Prints a short report in Markdown.
"""
import collections, datetime, gzip, json, sys
from zoneinfo import ZoneInfo

WASHINGTON = ZoneInfo("America/New_York")
HOLE = 90         # snapshots further apart than this are a hole in the recording
JUMP = 2          # a stop number that falls this far means the train has turned round

# Metro Center, Gallery Place, Fort Totten and L'Enfant Plaza have a second code for their other level.
UPSTAIRS = {"C01": "A01", "F01": "B01", "E06": "B06", "F03": "D03"}


def snapshots(files):
    """Every snapshot in time order, without repeats."""
    found = {}
    for name in files:
        with gzip.open(name, "rt") as f:
            for text in f:
                snap = json.loads(text)
                found[snap["t"]] = snap
    return [found[t] for t in sorted(found)]


def station(platform):
    """PF_C05_1 and PF_C05_2 are two platforms at C05."""
    code = platform.split("_")[1]
    return UPSTAIRS.get(code, code)


def follow(snaps):
    """Each train's own story, one journey at a time: (time, stop number, stopped or not, platform)."""
    now, done = {}, []
    for snap in snaps:
        for line, trip, train, cars, number, stopped, platform in snap["rows"]:
            # Don't go by trip ID: waiting trains can share one, and a late train is often handed
            # another train's trip halfway along the line. The cars stay the same throughout.
            key = (train, cars)
            if key in now:
                old_line, old_trip, seen = now[key]
                last = seen[-1][1]
                turned = number <= last - JUMP
                if turned or line != old_line or (trip != old_trip and number > last + JUMP):
                    # A train pulling in at the end of the line already has its next trip, so this is its arrival.
                    if stopped and not seen[-1][2] and station(platform) == station(seen[-1][3]):
                        seen.append((snap["t"], last, 1, platform))
                    done.append((old_line, train, seen))
                    del now[key]
            seen = now[key][2] if key in now else []
            seen.append((snap["t"], number, stopped, platform))
            now[key] = (line, trip, seen)
    return done + [(line, train, seen) for (train, _), (line, _, seen) in now.items()]


def stops(seen):
    """[platform, arrived, left] for each stop, in Unix seconds.

    Arrived is when it was first seen stopped. Left is just after it was last seen stopped: a waiting
    train often claims for a moment to be on its way, so the first time it says so can't be trusted.
    A stop passed without being seen there has no times."""
    at, out = collections.defaultdict(list), []
    for i, (_, number, stopped, platform) in enumerate(seen):
        if stopped:
            at[number].append(i)
    if len(at) < 2:
        return []
    for number in range(min(at), max(at) + 1):
        if number in at:
            first, last = at[number][0], at[number][-1]
            out.append([seen[first][3], seen[first][0], seen[min(last + 1, len(seen) - 1)][0]])
        else:
            platform = next((s[3] for s in seen if s[1] == number), None)
            if platform:
                out.append([platform, None, None])
    return out


def trips(snaps):
    found = []
    for line, train, seen in follow(snaps):
        made = stops(seen)
        if made:
            found.append({"line": line, "train": train, "stops": made})
    return sorted(found, key=lambda t: (t["stops"][0][1], t["line"], t["train"]))


def report(found, times):
    clock = lambda t: datetime.datetime.fromtimestamp(t, WASHINGTON).strftime("%a %H:%M")
    holes = [(a, b) for a, b in zip(times, times[1:]) if b - a > HOLE]
    made, missed, lines = collections.Counter(), collections.Counter(), collections.Counter()
    for trip in found:
        lines[trip["line"]] += 1
        for _, arrived, _ in trip["stops"]:
            (missed if arrived is None else made)[trip["line"]] += 1
    total = sum(made.values())
    places = {station(s[0]) for t in found for s in t["stops"]}
    text = ["## Washington recording", "",
            f"- Recorded {clock(times[0])} to {clock(times[-1])}, {len(times)} snapshots",
            f"- Rebuilt {len(found)} trips and {total} stops, on {len(places)} of 98 stations",
            f"- Stops passed without seeing the train stand there: {sum(missed.values())}",
            f"- Holes over {HOLE} seconds: {len(holes)}"]
    text += [f"  - {clock(a)} to {clock(b)} ({(b - a) / 60:.0f} min)" for a, b in holes]
    text += ["", "| Line | Trips | Stops |", "|---|---|---|"]
    text += [f"| {k.title()} | {n} | {made[k]} |" for k, n in sorted(lines.items())]
    return "\n".join(text), holes


def main(out, *files):
    snaps = snapshots(files)
    if not snaps:
        sys.exit("The recordings are empty.")
    found, times = trips(snaps), [s["t"] for s in snaps]
    text, holes = report(found, times)
    with gzip.open(out, "wt") as f:
        json.dump({"from": times[0], "to": times[-1], "holes": holes, "trips": found}, f, separators=(",", ":"))
    print(text)


if __name__ == "__main__":
    main(*sys.argv[1:])
