# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Freeze a paired schedule. This module has no participant launcher."""
from collections import Counter
import copy
from hashlib import sha256
import json
from math import ceil
import os
import re
from statistics import NormalDist

ARMS = ("candidate", "baseline", "control", "praetor", "openclaw", "dsh")
GAPS = ("no-common-adapter", "unsupported-tool", "unsupported-model", "no-isolation", "untested")
PHASES = ("development", "validation", "replication")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def fields(obj, names):
    require(type(obj) is dict and obj.keys() == set(names.split()), "missing or unexpected fields")


def integer(value, minimum=0, maximum=2**53 - 1):
    require(type(value) is int and minimum <= value <= maximum, "invalid integer")
    return value


def hash_id(value, size=64):
    require(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{%d}" % size, value), "invalid commitment")
    return value


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode()


def digest(value):
    return sha256(encode(value)).hexdigest()


def decode(raw):
    def unique(kv):
        result = dict(kv)
        require(len(kv) == len(result), "duplicate JSON key")
        return result

    def reject(_):
        raise ValueError("use exact integer units")

    return json.loads(raw, object_pairs_hook=unique, parse_constant=reject, parse_float=reject)


def participants(config):
    return [name for name in ARMS if "gap" not in config["arms"][name]]


def tests(config):
    return (len(participants(config)) - 1) * (2 if config["metric"] == "efficiency" else 1)


def minimum_clusters(config):
    """Planning approximation, not achieved power. Use conservative pilot SDs."""
    z = NormalDist()
    factor = z.inv_cdf(1 - .025 / tests(config)) + z.inv_cdf(.9)
    design = config["design"]
    effect = {"success": .05, "efficiency": .15, "wealth": .05, "official": .05}[config["metric"]]
    ratios = [design["sd_ppm"] / (1_000_000 * effect)]
    if config["metric"] == "efficiency":
        ratios.append(design["quality_sd_ppm"] / 20_000)
    return max(30, ceil((factor * max(ratios)) ** 2))


def check_config(config):
    fields(config, "version phase execution track metric runtime model clock verifier tools policy "
           "variant arms limits prices design")
    integer(config["version"], 1, 1)
    require(config["phase"] in PHASES and config["execution"] in ("scripted", "live"), "unknown phase")
    require(config["track"] in ("common", "native"), "unknown tools track")
    metric = config["metric"]
    require(metric in ("success", "efficiency", "wealth", "official"), "unknown primary metric")
    for key in ("runtime", "model", "clock", "verifier", "tools", "policy"):
        hash_id(config[key])
    if config["variant"] is not None:
        fields(config["variant"], "kensei_revision evaluator")
        hash_id(config["variant"]["kensei_revision"], 40)
        hash_id(config["variant"]["evaluator"])
    fields(config["arms"], " ".join(ARMS))
    for name, arm in config["arms"].items():
        if name in ARMS[3:] and type(arm) is dict and "gap" in arm:
            fields(arm, "revision gap")
            require(arm["gap"] in GAPS, "unsupported gap")
        else:
            fields(arm, "revision adapter tools")
            hash_id(arm["adapter"])
            hash_id(arm["tools"])
            require(config["track"] == "native" or arm["tools"] == config["tools"], "tool mismatch")
        hash_id(arm["revision"], 40)
    require(config["arms"]["candidate"]["revision"] != config["arms"]["baseline"]["revision"],
            "baseline must be a separate revision")
    fields(config["limits"], "seconds tools requests nano_usd")
    for name, limit in config["limits"].items():
        integer(limit, 0 if name == "nano_usd" else 1)
    require((config["limits"]["nano_usd"] == 0) == (config["execution"] == "scripted"),
            "only scripted fixtures can have a zero provider budget")
    fields(config["prices"], "input cached output")
    for value in config["prices"].values():
        integer(value)
    require(config["prices"]["input"] > 0 and config["prices"]["output"] > 0, "missing common price")
    design = config["design"]
    fields(design, "sd_ppm wealth_margin" + (" quality_sd_ppm" if metric == "efficiency" else ""))
    integer(design["sd_ppm"], 1)
    if metric == "efficiency":
        require(config["execution"] == "live", "scripted costs are not measured costs")
        integer(design["quality_sd_ppm"], 1)
    integer(design["wealth_margin"], 1 if metric == "wealth" else 0, 2**53 - 1 if metric == "wealth" else 0)


def build(config, worlds, parent=None):
    """Build from commitments only. World generators and raw seeds stay with the operator."""
    check_config(config)
    require(type(worlds) is list and worlds, "empty world set")
    phase = PHASES.index(config["phase"])
    require((parent is None) == (phase == 0), "wrong predecessor")
    used = set()
    if parent is not None:
        require(parent["config"]["phase"] == PHASES[phase - 1], "wrong predecessor")
        if phase == 2:
            require(dict(parent["config"], phase="replication") == config, "replication drift")
        ancestor = parent
        while ancestor:
            for world in ancestor["worlds"]:
                used.update(world[k] for k in ("scenario", "seed", "shocks"))
            ancestor = ancestor["parent"]
    for world in worlds:
        fields(world, "scenario seed initial shocks expected")
        for value in world.values():
            hash_id(value)
        require(all(world[k] not in used for k in ("scenario", "seed", "shocks")), "overlapping phases")
    counts = Counter(w["scenario"] for w in worlds)
    require(len(set(counts.values())) == 1, "uneven scenario replication")
    for name in ("seed", "shocks"):
        require(len(set(w[name] for w in worlds)) == len(worlds), "duplicate draws")
    require(phase == 0 or len(counts) >= minimum_clusters(config), "insufficient clusters")
    worlds = sorted(worlds, key=digest)
    plan = copy.deepcopy(dict(config=config, worlds=worlds, parent=parent))
    lock = digest(plan)
    arms = sorted(participants(config), key=lambda name: digest([lock, name]))
    cells = []
    for index, world in enumerate(sorted(worlds, key=lambda w: digest([lock, w]))):
        offset = index % len(arms)
        for arm in arms[offset:] + arms[:offset]:
            conditions = digest([lock, world, config["arms"][arm]["tools"]])
            cells.append(dict(arm=arm, world=digest(world), conditions=conditions,
                              cell=digest([conditions, arm])))
    return dict(plan, cells=cells)


def freeze(path, plan):
    raw = encode(plan)
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    return sha256(raw).hexdigest()


def read_lock(path, expected):
    require(path.is_file() and not path.is_symlink(), "invalid protocol path")
    raw = path.read_bytes()
    require(sha256(raw).hexdigest() == hash_id(expected), "untrusted protocol")
    plan = item = decode(raw)
    for _ in PHASES:
        fields(item, "config worlds parent cells")
        rebuilt = build(item["config"], item["worlds"], item["parent"])
        require(encode(rebuilt) == encode(item), "schedule changed")
        item = item["parent"]
        if item is None:
            return plan
    raise ValueError("too many phases")
