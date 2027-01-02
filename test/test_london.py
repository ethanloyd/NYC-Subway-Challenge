"""python3 -m unittest discover -s test"""
import datetime, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent / "tools"))
import rebuild_london as rebuild, record_london as record


def snap(t, *rows):
    return {"t": t, "rows": [list(r) for r in rows]}


class Rebuild(unittest.TestCase):
    def test_last_prediction_is_the_arrival(self):
        trains, _, _ = rebuild.arrivals([
            snap(0, ("victoria", "201", "A", 50), ("victoria", "201", "B", 130)),
            snap(60, ("victoria", "201", "B", 125)),
            snap(120, ("victoria", "201", "B", 140)),
            snap(180), snap(240)])
        self.assertEqual(sorted(trains["victoria", "201"]), [(50, "A"), (140, "B")])

    def test_far_off_prediction_that_vanishes_is_not_an_arrival(self):
        trains, _, counts = rebuild.arrivals(
            [snap(0, ("central", "7", "A", 900))] + [snap(60 * i) for i in range(1, 20)])
        self.assertEqual((dict(trains), counts["vanished"]), ({}, 1))

    def test_unfinished_and_unnumbered_trains_are_left_out(self):
        trains, _, counts = rebuild.arrivals(
            [snap(0, ("central", "7", "A", 60), ("metropolitan", "000", "A", 10))])
        self.assertEqual((dict(trains), counts["no number"]), ({}, 1))

    def test_a_train_stuck_near_chesham_has_arrived_once(self):
        end = "940GZZLUCSM"   # its prediction stays four minutes ahead until the train leaves
        trains, _, _ = rebuild.arrivals(
            [snap(60 * i, ("metropolitan", "424", end, max(600, 60 * i + 240))) for i in range(30)]
            + [snap(1800 + 60 * i) for i in range(20)]
            + [snap(3600, ("metropolitan", "424", end, 3700)), snap(3660)])
        self.assertEqual(trains["sub-surface", "424"], [(600, end), (3700, end)])

    def test_second_visit_is_kept_apart(self):
        trains, _, _ = rebuild.arrivals([
            snap(0, ("circle", "9", "A", 30)), snap(60, ("district", "9", "A", 3600)),
            snap(3600, ("circle", "9", "A", 3610)), snap(3660)])
        self.assertEqual(trains["sub-surface", "9"], [(30, "A"), (3610, "A")])

    def test_a_long_rest_starts_a_new_trip(self):
        found = rebuild.trips({("central", "7"): [(0, "A"), (100, "B"), (5000, "B"), (5100, "A")]})
        self.assertEqual([t["stops"] for t in found], [[["A", 0], ["B", 100]], [["B", 5000], ["A", 5100]]])

    def test_roll_call_counts_trains_out_at_nine(self):
        nine = datetime.datetime(2027, 1, 4, 9, tzinfo=rebuild.LONDON).timestamp()
        trip = lambda train, a, b: {"line": "central", "train": train, "stops": [["A", nine + a], ["B", nine + b]]}
        table = rebuild.roll_call([trip("017", -60, 60), trip("020", 60, 120)])
        self.assertEqual(table[-1], "| central | 1 | 0 | 017 020 |")


class Record(unittest.TestCase):
    def test_stop_time_rolls_past_midnight(self):
        at = lambda *a: datetime.datetime(*a, tzinfo=record.LONDON).timestamp()
        self.assertEqual(record.stop_time("02:30", at(2027, 1, 4, 20, 41)), at(2027, 1, 5, 2, 30))
        self.assertEqual(record.stop_time("14:50", at(2027, 7, 4, 9, 0)), at(2027, 7, 4, 14, 50))


if __name__ == "__main__":
    unittest.main()
