"""python3 -m unittest discover -s test"""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent / "tools"))
import rebuild_dc as rebuild


def ride(*seen, cars="1-2"):
    """One train's snapshots, 20 seconds apart: (trip, stop number, stopped or not, station)."""
    return [{"t": 20 * i, "rows": [["RED", trip, "7", cars, number, stopped, f"PF_{place}_C"]]}
            for i, (trip, number, stopped, place) in enumerate(seen)]


def stops(snaps):
    return [t["stops"] for t in rebuild.trips(snaps)]


class Rebuild(unittest.TestCase):
    def test_arrival_is_the_first_time_it_was_seen_stopped(self):
        self.assertEqual(stops(ride(("x", 1, 1, "A"), ("x", 2, 0, "B"), ("x", 2, 1, "B"), ("x", 2, 1, "B"), ("x", 3, 0, "C"))),
                         [[["PF_A_C", 0, 20], ["PF_B_C", 40, 80]]])

    def test_a_train_that_only_says_it_is_leaving_has_not_left(self):
        self.assertEqual(stops(ride(("x", 1, 1, "A"), ("x", 2, 0, "B"), ("x", 1, 1, "A"), ("x", 2, 0, "B"), ("x", 2, 1, "B"))),
                         [[["PF_A_C", 0, 60], ["PF_B_C", 80, 80]]])

    def test_a_new_trip_halfway_along_is_still_the_same_train(self):
        self.assertEqual(len(stops(ride(("x", 4, 1, "A"), ("y", 5, 1, "B"), ("y", 6, 1, "C")))[0]), 3)

    def test_turning_round_ends_one_journey_and_starts_the_next(self):
        self.assertEqual(stops(ride(("x", 8, 1, "B"), ("x", 9, 0, "C"), ("y", 1, 1, "C"), ("y", 2, 0, "B"), ("y", 2, 1, "B"))),
                         [[["PF_B_C", 0, 20], ["PF_C_C", 40, 40]], [["PF_C_C", 40, 60], ["PF_B_C", 80, 80]]])

    def test_two_trains_can_share_a_trip(self):
        one, two = ride(("x", 1, 1, "A"), ("x", 2, 1, "B")), ride(("x", 1, 1, "A"), ("x", 1, 1, "A"), cars="3-4")
        both = [{"t": a["t"], "rows": a["rows"] + b["rows"]} for a, b in zip(one, two)]
        self.assertEqual(len(stops(both)), 1)  # the second never moved

    def test_a_stop_it_was_never_seen_at_has_no_times(self):
        self.assertEqual(stops(ride(("x", 1, 1, "A"), ("x", 2, 0, "B"), ("x", 3, 1, "C")))[0][1], ["PF_B_C", None, None])


if __name__ == "__main__":
    unittest.main()
