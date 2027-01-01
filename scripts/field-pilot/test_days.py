# SPDX-License-Identifier: AGPL-3.0-only
import io
import unittest
from days import date, review, roster, template


class Diary(unittest.TestCase):
    def test_denominator(self):
        plan = roster(date(2027, 1, 1), 28)
        diary = io.StringIO()
        template(plan, diary)
        rows = diary.getvalue().splitlines()
        first = "A,2027-01-01,alone,active,4,2,1,0,0,"
        def read(*observations):
            return review(plan, [rows[0], *observations])
        self.assertEqual(read(*rows[1:])["missing"], 84)
        self.assertEqual(read(first)["missing"], 83)
        self.assertEqual(read(first[:-2]+"1,")["disposition"], "STOP")
        with self.assertRaises(ValueError):
            read(first, first)
        with self.assertRaises(ValueError):
            read(first.replace("4,2", "1,2"))
