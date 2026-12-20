# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic protocols only. No dataset, model calls, Docker or cloud resources."""
from collections import Counter
import copy
from pathlib import Path
import tempfile
import unittest

from protocol import build, decode, digest, freeze, minimum_clusters, read_lock


def example(clusters=4, repeats=2):
    tools = digest("tools")
    arms = {
        name: dict(revision=digest(name)[:40], adapter=digest(["bridge", name]), tools=tools)
        for name in ("candidate", "baseline", "control")
    }
    for name in ("praetor", "openclaw", "dsh"):
        arms[name] = dict(revision=digest(name)[:40], gap="no-common-adapter")
    config = dict(
        version=1, phase="development", execution="scripted", track="common", metric="success",
        runtime=digest("environment"), model=digest("route and effort"), clock=digest("clock"),
        verifier=digest("independent oracle"), tools=tools, policy=digest("scoring and exclusions"),
        variant=None, arms=arms, limits=dict(seconds=180, tools=30, requests=20, nano_usd=0),
        prices=dict(input=100, cached=50, output=300), design=dict(sd_ppm=100000, wealth_margin=0),
    )
    worlds = [dict(scenario=digest(["case", i]), seed=digest(["secret", i, j]),
                   initial=digest(["start", i, j]), shocks=digest(["shocks", i, j]),
                   expected=digest(["oracle", i, j])) for i in range(clusters) for j in range(repeats)]
    return config, worlds


class ProtocolTest(unittest.TestCase):
    def setUp(self):
        self.config, self.worlds = example()

    def test_exact_paired_roster_and_balanced_order(self):
        plan = build(self.config, self.worlds)
        self.assertEqual(plan, build(self.config, self.worlds[::-1]))
        self.assertEqual(len(plan["cells"]), 24)
        self.assertEqual(len({c["cell"] for c in plan["cells"]}), 24)
        for n in range(0, 24, 3):
            group = plan["cells"][n:n + 3]
            self.assertEqual({c["arm"] for c in group}, {"baseline", "candidate", "control"})
            self.assertEqual(len({c["world"] for c in group}), 1)
            self.assertEqual(len({c["conditions"] for c in group}), 1)
        for i in range(3):
            counts = Counter(c["arm"] for c in plan["cells"][i::3])
            self.assertLessEqual(max(counts.values()) - min(counts.values()), 1)
        self.config["clock"] = digest("new clock")
        self.assertNotEqual(build(self.config, self.worlds)["cells"][0]["cell"], plan["cells"][0]["cell"])

    def test_mandatory_compatibility_and_exact_schema(self):
        for key, value in (("execution", "bench"), ("phase", "recent"),
                           ("model", "secret"), ("metric", "best"), ("extra", False),
                           ("version", True), ("variant", "kensei")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                build({**self.config, key: value}, self.worlds)
        for key in ("arms", "prices", "limits", "design"):
            c = copy.deepcopy(self.config)
            del c[key][next(iter(c[key]))]
            with self.assertRaises(ValueError):
                build(c, self.worlds)
        self.config["arms"]["kensei"] = self.config["arms"]["control"]
        with self.assertRaises(ValueError):
            build(self.config, self.worlds)

    def test_different_tools_only_on_native_track(self):
        self.config["arms"]["baseline"]["tools"] = digest("native")
        with self.assertRaises(ValueError):
            build(self.config, self.worlds)
        self.config["track"] = "native"
        cells = build(self.config, self.worlds)["cells"][:3]
        self.assertEqual(len({c["conditions"] for c in cells}), 2)

    def test_broken_blocks_reused_seeds_and_duplicate_keys(self):
        for worlds in ([], self.worlds[1:], self.worlds * 2,
                       [dict(self.worlds[0], seed=self.worlds[1]["seed"]), *self.worlds[1:]]):
            with self.assertRaises(ValueError):
                build(self.config, worlds)
        for raw in (b'{"v":4,"v":6}', b'{"a":NaN}', b'{"p":1e401}'):
            with self.assertRaises(ValueError):
                decode(raw)

    def test_commitments_and_non_overwrite(self):
        plan = build(self.config, self.worlds)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "private.json")
            sha = freeze(path, plan)
            self.assertEqual(read_lock(path, sha), plan)
            self.assertEqual(path.stat().st_mode & 0o077, 0)
            with self.assertRaises(FileExistsError):
                freeze(path, plan)
            with self.assertRaises(ValueError):
                read_lock(path, digest("untrusted"))
            path.write_bytes(path.read_bytes().replace(b"common", b"native"))
            with self.assertRaises(ValueError):
                read_lock(path, sha)

    def test_design_floor_and_disjoint_phases(self):
        pilot = build(self.config, self.worlds)
        config = {**self.config, "phase": "validation"}
        n = minimum_clusters(config)
        self.assertGreaterEqual(n, 30)
        higher = {**config, "design": dict(sd_ppm=200000, wealth_margin=0)}
        self.assertGreater(minimum_clusters(higher), n)
        fresh = [{k: digest(["fresh", v]) for k, v in w.items()} for w in example(n, 1)[1]]
        for attempted, prior in ((fresh, None), (self.worlds, pilot), (fresh[:-1], pilot),
                                 ([self.worlds[0], *fresh[1:]], pilot)):
            with self.assertRaises(ValueError):
                build(config, attempted, prior)
        validation = build(config, fresh, pilot)
        config["phase"] = "replication"
        with self.assertRaises(ValueError):
            build(config, fresh, validation)
        second = [{k: digest(["external", v]) for k, v in w.items()} for w in fresh]
        self.assertTrue(build(config, second, validation)["cells"])
        with self.assertRaises(ValueError):
            build(config, [self.worlds[0], *second[1:]], validation)
        with self.assertRaises(ValueError):
            build(dict(config, verifier=digest("easier")), second, validation)

    def test_no_cost_primary_for_scripted_or_duplicate_binary(self):
        self.config["metric"] = "efficiency"
        self.config["design"]["quality_sd_ppm"] = 100000
        with self.assertRaises(ValueError):
            build(self.config, self.worlds)
        config, worlds = example()
        config["arms"]["baseline"]["revision"] = config["arms"]["candidate"]["revision"]
        with self.assertRaises(ValueError):
            build(config, worlds)

    def test_disabled_costs_are_enforced_and_limits_are_strict(self):
        self.config["limits"]["nano_usd"] = 1
        with self.assertRaises(ValueError):
            build(self.config, self.worlds)
        self.config["execution"] = "live"
        self.assertTrue(build(self.config, self.worlds))
        self.config["limits"]["requests"] = True
        with self.assertRaises(ValueError):
            build(self.config, self.worlds)
