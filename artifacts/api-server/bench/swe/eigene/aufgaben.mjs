// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Eigene SWE-Aufgaben fuer Lukas: kleine, echte Repositories mit einem
 * Bug-Report im Stil eines GitHub-Issues und VERSTECKTEN Tests.
 *
 * Lukas sieht nur das Repository (inkl. der vorhandenen, gruenen Tests) und
 * das Issue. Bewertet wird danach mit Tests, die erst nach seinem Lauf in den
 * Container kommen — wie bei SWE-bench (FAIL_TO_PASS + PASS_TO_PASS).
 *
 * Bewusst gemischt: ein-Datei-Fehler, Fehler ueber mehrere Dateien, Faelle,
 * bei denen das Symptom woanders sitzt als die Ursache, und Faelle mit
 * Randbedingungen, die das Issue nur andeutet.
 */
export const AUFGABEN = [
  {
    id: "paginate-off-by-one",
    schwierigkeit: "leicht",
    dateien: {
      "pager/__init__.py": "",
      "pager/core.py": `def paginate(items, page, per_page):
    """Return the items of a 1-based page."""
    if page < 1 or per_page < 1:
        raise ValueError("page and per_page must be >= 1")
    start = page * per_page
    return items[start:start + per_page]


def page_count(total, per_page):
    return total // per_page
`,
      "tests/test_core.py": `from pager.core import paginate
import pytest

def test_rejects_zero_page():
    with pytest.raises(ValueError):
        paginate([1, 2], 0, 1)
`,
    },
    issue: `paginate() skips the first page

\`paginate(list(range(10)), 1, 3)\` returns \`[3, 4, 5]\` but page 1 should be \`[0, 1, 2]\`. Pages are documented as 1-based.
Also \`page_count(10, 3)\` returns 3, so the UI never shows the last partial page.`,
    versteckt: {
      "tests/test_hidden.py": `from pager.core import paginate, page_count

def test_first_page():
    assert paginate(list(range(10)), 1, 3) == [0, 1, 2]

def test_last_partial_page():
    assert paginate(list(range(10)), 4, 3) == [9]

def test_beyond_end_is_empty():
    assert paginate(list(range(10)), 5, 3) == []

def test_page_count_rounds_up():
    assert page_count(10, 3) == 4
    assert page_count(9, 3) == 3
    assert page_count(0, 3) == 0
`,
    },
  },
  {
    id: "iso-zulu",
    schwierigkeit: "mittel",
    dateien: {
      "timeparse.py": `from datetime import datetime


def parse_timestamp(value: str) -> datetime:
    """Parse an ISO-8601 timestamp from our API into an aware datetime."""
    return datetime.fromisoformat(value)


def seconds_between(a: str, b: str) -> float:
    return (parse_timestamp(b) - parse_timestamp(a)).total_seconds()
`,
      "tests/test_timeparse.py": `from timeparse import parse_timestamp

def test_offset():
    assert parse_timestamp("2024-01-01T10:00:00+02:00").utcoffset().total_seconds() == 7200
`,
    },
    issue: `seconds_between() crashes on mixed timestamps

Our API returns some timestamps with offsets ("+02:00") and some naive ones without any zone (those are UTC by contract).
\`seconds_between("2024-01-01T08:00:00", "2024-01-01T10:00:00+02:00")\` raises "can't subtract offset-naive and offset-aware datetimes".
parse_timestamp is documented to return an aware datetime.`,
    versteckt: {
      "tests/test_hidden.py": `from timeparse import parse_timestamp, seconds_between
from datetime import timezone

def test_naive_is_utc():
    d = parse_timestamp("2024-01-01T08:00:00")
    assert d.tzinfo is not None and d.utcoffset().total_seconds() == 0

def test_mixed():
    assert seconds_between("2024-01-01T08:00:00", "2024-01-01T10:00:00+02:00") == 0

def test_z_suffix():
    assert parse_timestamp("2024-01-01T08:00:00Z") == parse_timestamp("2024-01-01T08:00:00+00:00")

def test_offset_kept():
    assert parse_timestamp("2024-01-01T10:00:00+02:00").utcoffset().total_seconds() == 7200
`,
    },
  },
  {
    id: "flatten-strings",
    schwierigkeit: "mittel",
    dateien: {
      "flat.py": `from collections.abc import Iterable


def flatten(value):
    """Flatten arbitrarily nested iterables into a flat list."""
    out = []
    for item in value:
        if isinstance(item, Iterable):
            out.extend(flatten(item))
        else:
            out.append(item)
    return out
`,
      "tests/test_flat.py": `from flat import flatten

def test_nested_lists():
    assert flatten([1, [2, [3, 4]], 5]) == [1, 2, 3, 4, 5]
`,
    },
    issue: `flatten() hangs / blows the stack on strings

\`flatten(["ab", ["cd"]])\` ends in RecursionError instead of returning \`["ab", "cd"]\`. A string is a single value for us, not a collection of characters. Same for bytes.
Tuples and generators should still be flattened.`,
    versteckt: {
      "tests/test_hidden.py": `from flat import flatten

def test_strings_are_atoms():
    assert flatten(["ab", ["cd", ["ef"]]]) == ["ab", "cd", "ef"]

def test_bytes_are_atoms():
    assert flatten([b"x", [b"yz"]]) == [b"x", b"yz"]

def test_tuples_and_generators():
    assert flatten([(1, 2), (x for x in [3, [4]])]) == [1, 2, 3, 4]

def test_dict_keys_iterate():
    assert flatten([{"a": 1}]) == ["a"]

def test_still_nested():
    assert flatten([1, [2, [3, 4]], 5]) == [1, 2, 3, 4, 5]
`,
    },
  },
  {
    id: "lru-recency",
    schwierigkeit: "mittel",
    dateien: {
      "cache/__init__.py": "from .lru import LRUCache\n",
      "cache/lru.py": `from collections import OrderedDict


class LRUCache:
    def __init__(self, capacity: int):
        if capacity <= 0:
            raise ValueError("capacity must be positive")
        self.capacity = capacity
        self._data = OrderedDict()

    def get(self, key, default=None):
        return self._data.get(key, default)

    def put(self, key, value):
        self._data[key] = value
        if len(self._data) > self.capacity:
            self._data.popitem(last=False)

    def __len__(self):
        return len(self._data)

    def __contains__(self, key):
        return key in self._data
`,
      "tests/test_lru.py": `from cache import LRUCache

def test_capacity():
    c = LRUCache(2)
    c.put("a", 1); c.put("b", 2); c.put("c", 3)
    assert len(c) == 2 and "a" not in c
`,
    },
    issue: `LRUCache evicts recently used entries

With capacity 2: put a, put b, get a, put c — then "a" is gone although it was just used; "b" should have been evicted.
Also updating an existing key with put() does not count as a use.
Note: \`key in cache\` must NOT count as a use (we call it from monitoring).`,
    versteckt: {
      "tests/test_hidden.py": `from cache import LRUCache

def test_get_refreshes():
    c = LRUCache(2)
    c.put("a", 1); c.put("b", 2); c.get("a"); c.put("c", 3)
    assert "a" in c and "b" not in c and "c" in c

def test_put_existing_refreshes():
    c = LRUCache(2)
    c.put("a", 1); c.put("b", 2); c.put("a", 10); c.put("c", 3)
    assert c.get("a") == 10 and "b" not in c

def test_contains_does_not_refresh():
    c = LRUCache(2)
    c.put("a", 1); c.put("b", 2)
    assert "a" in c
    c.put("c", 3)
    assert "a" not in c and "b" in c

def test_get_missing_default():
    c = LRUCache(1)
    assert c.get("x", 5) == 5
    c.put("a", 1); c.get("x"); c.put("b", 2)
    assert "a" not in c
`,
    },
  },
  {
    id: "csv-quoting-multifile",
    schwierigkeit: "schwer",
    dateien: {
      "report/__init__.py": "",
      "report/fmt.py": `def cell(value) -> str:
    """Render one CSV cell."""
    if value is None:
        return ""
    return str(value)
`,
      "report/export.py": `from .fmt import cell


def to_csv(rows, header):
    lines = [",".join(header)]
    for row in rows:
        lines.append(",".join(cell(row.get(h)) for h in header))
    return "\\n".join(lines) + "\\n"
`,
      "report/summary.py": `from .fmt import cell


def summary_line(name, total, note=None):
    return ",".join([cell(name), cell(total), cell(note)])
`,
      "tests/test_export.py": `from report.export import to_csv

def test_simple():
    assert to_csv([{"a": 1, "b": None}], ["a", "b"]) == "a,b\\n1,\\n"
`,
    },
    issue: `CSV export breaks on commas and quotes

Customer names like \`Muster, Anna\` or \`The "Best" Shop\` produce broken CSV files (extra columns). Both the export and the summary line are affected.
Expected RFC 4180 behaviour: fields containing comma, double quote, CR or LF are wrapped in double quotes, and embedded double quotes are doubled. Header names need the same treatment. Plain fields stay unquoted. Please don't switch everything to the csv module — other code imports report.fmt.cell directly.`,
    versteckt: {
      "tests/test_hidden.py": `import csv, io
from report.export import to_csv
from report.summary import summary_line
from report.fmt import cell

def test_cell_rules():
    assert cell("plain") == "plain"
    assert cell("a,b") == '"a,b"'
    assert cell('say "hi"') == '"say ""hi"""'
    assert cell("line\\nbreak") == '"line\\nbreak"'
    assert cell(None) == ""
    assert cell(3) == "3"

def test_export_roundtrip():
    rows = [{"name": "Muster, Anna", "note": 'The "Best" Shop'}]
    text = to_csv(rows, ["name", "note"])
    assert list(csv.reader(io.StringIO(text))) == [["name", "note"], ["Muster, Anna", 'The "Best" Shop']]

def test_header_quoted():
    text = to_csv([], ["a,b"])
    assert text.splitlines()[0] == '"a,b"'

def test_summary():
    assert summary_line("x,y", 2) == '"x,y",2,'

def test_simple_unchanged():
    assert to_csv([{"a": 1, "b": None}], ["a", "b"]) == "a,b\\n1,\\n"
`,
    },
  },
  {
    id: "deep-merge-config",
    schwierigkeit: "schwer",
    dateien: {
      "conf/__init__.py": "from .load import load_config\n",
      "conf/merge.py": `def merge(base: dict, override: dict) -> dict:
    """Merge override into base and return the result."""
    result = base
    result.update(override)
    return result
`,
      "conf/load.py": `from .merge import merge

DEFAULTS = {
    "server": {"host": "127.0.0.1", "port": 8080, "tls": {"enabled": False, "cert": None}},
    "features": ["search"],
}


def load_config(user: dict) -> dict:
    return merge(DEFAULTS, user)
`,
      "tests/test_load.py": `from conf import load_config

def test_top_level_override():
    assert load_config({"features": ["x"]})["features"] == ["x"]
`,
    },
    issue: `User config wipes nested defaults and leaks between calls

1. \`load_config({"server": {"port": 9000}})\` returns a server section with only "port" — host and tls are gone. Nested dicts must be merged recursively.
2. After that call, DEFAULTS itself is changed, so the next load_config({}) returns port 9000. Inputs must never be mutated.
Lists are replaced, not concatenated. An explicit None in the user config overrides the default.`,
    versteckt: {
      "tests/test_hidden.py": `import copy
from conf import load_config
from conf.load import DEFAULTS
from conf.merge import merge

SNAP = copy.deepcopy(DEFAULTS)

def test_nested_merge():
    c = load_config({"server": {"port": 9000, "tls": {"enabled": True}}})
    assert c["server"] == {"host": "127.0.0.1", "port": 9000, "tls": {"enabled": True, "cert": None}}

def test_defaults_not_mutated():
    load_config({"server": {"port": 1}, "features": ["y"]})
    assert DEFAULTS == SNAP
    assert load_config({})["server"]["port"] == 8080

def test_result_not_aliased():
    a = load_config({})
    a["server"]["host"] = "evil"
    assert load_config({})["server"]["host"] == "127.0.0.1"

def test_lists_replaced_and_none_overrides():
    c = load_config({"features": ["a"], "server": {"tls": {"cert": None}, "host": None}})
    assert c["features"] == ["a"] and c["server"]["host"] is None

def test_override_not_mutated():
    o = {"server": {"tls": {"enabled": True}}}
    snap = copy.deepcopy(o)
    merge({"server": {"tls": {"enabled": False, "x": 1}}}, o)
    assert o == snap
`,
    },
  },
  {
    id: "retry-last-error",
    schwierigkeit: "mittel",
    dateien: {
      "retry.py": `import time


def retry(times=3, delay=0.0, exceptions=(Exception,)):
    """Retry the decorated function up to \`times\` attempts in total."""
    def deco(fn):
        def wrapper(*args, **kwargs):
            for attempt in range(times):
                try:
                    return fn(*args, **kwargs)
                except exceptions:
                    time.sleep(delay)
            return None
        return wrapper
    return deco
`,
      "tests/test_retry.py": `from retry import retry

def test_success_first_try():
    @retry()
    def f():
        return 1
    assert f() == 1
`,
    },
    issue: `@retry silently returns None after the last failure

When all attempts fail, the decorated function returns None and the caller never sees the error. It should re-raise the last exception (with its original type and message).
Also: it sleeps after the final attempt for nothing, exceptions not listed in \`exceptions\` must propagate immediately without retry, and the wrapper hides the function's name and docstring.`,
    versteckt: {
      "tests/test_hidden.py": `import pytest, time
from retry import retry

def test_reraises_last():
    calls = []
    @retry(times=3)
    def f():
        calls.append(1)
        raise KeyError(f"k{len(calls)}")
    with pytest.raises(KeyError) as e:
        f()
    assert len(calls) == 3 and "k3" in str(e.value)

def test_no_sleep_after_last(monkeypatch):
    sleeps = []
    monkeypatch.setattr(time, "sleep", lambda s: sleeps.append(s))
    @retry(times=2, delay=1.5)
    def f():
        raise ValueError()
    with pytest.raises(ValueError):
        f()
    assert sleeps == [1.5]

def test_unlisted_propagates_immediately():
    calls = []
    @retry(times=5, exceptions=(ValueError,))
    def f():
        calls.append(1)
        raise TypeError("t")
    with pytest.raises(TypeError):
        f()
    assert calls == [1]

def test_recovers():
    state = {"n": 0}
    @retry(times=3)
    def f():
        state["n"] += 1
        if state["n"] < 3:
            raise OSError()
        return "ok"
    assert f() == "ok"

def test_metadata():
    @retry()
    def named():
        """doc"""
    assert named.__name__ == "named" and named.__doc__ == "doc"
`,
    },
  },
];
