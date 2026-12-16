// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Referenzloesungen — NUR zur Pruefung der versteckten Tests (sie muessen
 * mit dem Originalcode scheitern und hiermit bestehen). Lukas sieht sie nie.
 */
export const LOESUNGEN = {
  "paginate-off-by-one": {
    "pager/core.py": `def paginate(items, page, per_page):
    """Return the items of a 1-based page."""
    if page < 1 or per_page < 1:
        raise ValueError("page and per_page must be >= 1")
    start = (page - 1) * per_page
    return items[start:start + per_page]


def page_count(total, per_page):
    return -(-total // per_page)
`,
  },
  "iso-zulu": {
    "timeparse.py": `from datetime import datetime, timezone


def parse_timestamp(value: str) -> datetime:
    """Parse an ISO-8601 timestamp from our API into an aware datetime."""
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    d = datetime.fromisoformat(value)
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def seconds_between(a: str, b: str) -> float:
    return (parse_timestamp(b) - parse_timestamp(a)).total_seconds()
`,
  },
  "flatten-strings": {
    "flat.py": `from collections.abc import Iterable


def flatten(value):
    """Flatten arbitrarily nested iterables into a flat list."""
    out = []
    for item in value:
        if isinstance(item, Iterable) and not isinstance(item, (str, bytes, bytearray)):
            out.extend(flatten(item))
        else:
            out.append(item)
    return out
`,
  },
  "lru-recency": {
    "cache/lru.py": `from collections import OrderedDict


class LRUCache:
    def __init__(self, capacity: int):
        if capacity <= 0:
            raise ValueError("capacity must be positive")
        self.capacity = capacity
        self._data = OrderedDict()

    def get(self, key, default=None):
        if key not in self._data:
            return default
        self._data.move_to_end(key)
        return self._data[key]

    def put(self, key, value):
        self._data[key] = value
        self._data.move_to_end(key)
        if len(self._data) > self.capacity:
            self._data.popitem(last=False)

    def __len__(self):
        return len(self._data)

    def __contains__(self, key):
        return key in self._data
`,
  },
  "csv-quoting-multifile": {
    "report/fmt.py": `def cell(value) -> str:
    """Render one CSV cell."""
    if value is None:
        return ""
    s = str(value)
    if any(c in s for c in ',"\\r\\n'):
        return '"' + s.replace('"', '""') + '"'
    return s
`,
    "report/export.py": `from .fmt import cell


def to_csv(rows, header):
    lines = [",".join(cell(h) for h in header)]
    for row in rows:
        lines.append(",".join(cell(row.get(h)) for h in header))
    return "\\n".join(lines) + "\\n"
`,
  },
  "deep-merge-config": {
    "conf/merge.py": `import copy


def merge(base: dict, override: dict) -> dict:
    """Merge override into base and return the result."""
    result = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = merge(result[k], v)
        else:
            result[k] = copy.deepcopy(v)
    return result
`,
  },
  "retry-last-error": {
    "retry.py": `import functools
import time


def retry(times=3, delay=0.0, exceptions=(Exception,)):
    """Retry the decorated function up to \`times\` attempts in total."""
    def deco(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            for attempt in range(times):
                try:
                    return fn(*args, **kwargs)
                except exceptions:
                    if attempt == times - 1:
                        raise
                    time.sleep(delay)
        return wrapper
    return deco
`,
  },
};
