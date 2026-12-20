# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read the runner's effective Linux limits without touching any workloads."""
from pathlib import Path
import os
import re

from sealed_patch import Problem, require

GIB = 1024**3


def local_daemon(source):
    # The Docker CLI understands named contexts. The Python SDK reads
    # DOCKER_HOST instead. Pin both to the same explicit local endpoint.
    endpoint = source.get("DOCKER_HOST") or "unix:///var/run/docker.sock"
    require(source.get("DOCKER_CONTEXT","") in ("","default") and
            re.fullmatch(r"unix:///(?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+", endpoint) and
            all(p not in (".","..") for p in endpoint[len("unix:///"):].split("/")),
            "Use a dedicated local Docker socket shared by the CLI and the Python SDK")
    return endpoint


def _number(text):
    require(re.fullmatch(r"[0-9]{1,20}", text), "Invalid Linux resource counter")
    return int(text)


def _paths():
    root = Path("/sys/fs/cgroup")
    lines = Path("/proc/self/cgroup").read_text().splitlines()
    found = False
    for line in lines:
        fields = line.split(":",2)
        require(len(fields)==3, "Malformed process control group")
        number, controllers, group = fields
        require(group.startswith("/") and not group.startswith("//") and ".." not in group.split("/"),
                "Cannot verify cgroup ancestry")
        if number=="0" and not controllers:
            if not (root/"cgroup.controllers").is_file():
                continue
            trees = [(root, None)]
        else:
            # Standard Linux v1 and hybrid mounts. Check each controller
            # independently because they need not share the same hierarchy.
            names = controllers.split(",")
            trees = []
            for name in sorted(set(names) & {"cpu","memory","pids"}):
                require(all(re.fullmatch(r"[a-z0-9_]+",s) for s in names), "Unexpected controller name")
                marker = {"memory":"memory.limit_in_bytes","cpu":"cpu.cfs_quota_us","pids":"pids.max"}[name]
                candidates = (controllers, ",".join(sorted(names)),name)
                mount = next((root/sub for sub in candidates
                              if (root/sub/group.lstrip("/")/marker).is_file()),None)
                require(mount is not None, "A legacy resource controller is not visible")
                trees.append((mount,name))
        for mount,legacy in trees:
            found = True
            folder = mount/group.lstrip("/")
            while True:
                yield folder,legacy
                if folder == mount:
                    break
                folder = folder.parent
    require(found, "No visible Linux cgroup hierarchy")


def _headroom(folder, resource, legacy):
    old_memory = legacy=="memory"
    fence = folder / ("memory.limit_in_bytes" if old_memory else resource+".max")
    if not fence.is_file():
        return None
    value = fence.read_text().strip()
    if value == "max":
        return None
    maximum = _number(value)
    current = folder / ("memory.usage_in_bytes" if old_memory else resource+".current")
    require(current.is_file(), "Missing cgroup usage counter")
    used = _number(current.read_text().strip())
    # Match the Linux Docker working-set convention. Cold file cache can
    # be reclaimed. Do not silently count all file pages as free memory.
    stats = folder / "memory.stat"
    if resource == "memory" and stats.is_file():
        key = "total_inactive_file" if old_memory else "inactive_file"
        match = re.search("^"+key+r" ([0-9]+)$", stats.read_text(), re.M)
        if match:
            used -= min(used, _number(match[1]))
    return max(0, maximum-used)


def effective_limits(*, host_memory, host_cpus):
    memory = host_memory
    slots = None
    cpus = min(host_cpus, len(os.sched_getaffinity(0)))
    for folder,legacy in _paths():
        if legacy in (None,"memory"):
            limit = _headroom(folder, "memory",legacy)
            if limit is not None:
                memory = min(memory, limit)
        if legacy in (None,"pids"):
            count = _headroom(folder, "pids",legacy)
            if count is not None:
                slots = count if slots is None else min(count,slots)
        if legacy=="cpu" and (folder/"cpu.cfs_quota_us").is_file():
            spec = [(folder/"cpu.cfs_quota_us").read_text().strip(),
                    (folder/"cpu.cfs_period_us").read_text().strip()]
            if spec[0]=="-1":
                continue
        elif legacy is None and (folder/"cpu.max").is_file():
            spec = (folder/"cpu.max").read_text().split()
        else:
            continue
        require(len(spec)==2 and _number(spec[1])>0, "Invalid CPU window")
        if spec[0] != "max":
            cpus = min(cpus, _number(spec[0]) / _number(spec[1]))
    return {"memory_bytes":memory, "pids_free":slots, "cpus":cpus}


def thresholds(disk, memory, inodes):
    failures=[]
    if disk < 12*GIB:
        failures.append("Less than 12 GiB free after staging images")
    if memory < 10*GIB:
        failures.append("Less than 10 GiB available for the 8 GiB worker and host")
    if inodes < 4096:
        failures.append("Not enough free inodes")
    return failures


def available(disk, memory, inodes):
    reasons = thresholds(disk, memory, inodes)
    require(not reasons, ". ".join(reasons))


def capacity_report(bench, work, info):
    root = Path(info["DockerRootDir"])
    failures = []
    if not (root.is_absolute() and ".." not in root.parts and info["OSType"] == "linux" and
            info["Architecture"] in ("x86_64", "amd64")):
        raise Problem("Use a local x86-64 Linux runner")
    match = re.search(r"^MemAvailable:\s+([0-9]+)", Path("/proc/meminfo").read_text(), re.M)
    require(match, "Available host memory unknown")
    facts = effective_limits(host_memory=min(_number(match[1])*1024, int(info["MemTotal"])),
                             host_cpus=int(info["NCPU"]))
    if facts["cpus"]<2:
        failures.append("Less than two effective CPUs")
    if facts["pids_free"] is not None and facts["pids_free"]<512:
        failures.append("Insufficient process slots")
    for volume,path in (("adapter",bench),("grader",work),("docker",root)):
        try:
            if not path.is_dir():
                failures.append("Cannot find the local " + volume + " filesystem")
                continue
            stats = os.statvfs(path)
        except OSError:
            failures.append("Cannot verify free space on the " + volume + " filesystem as the current user")
            continue
        if stats.f_flag & os.ST_RDONLY:
            failures.append("Read-only " + volume + " filesystem")
        disk = stats.f_bavail * stats.f_frsize
        failures.extend(thresholds(disk, facts["memory_bytes"],stats.f_favail))
        facts[volume] = {"free_bytes":disk,"free_inodes":stats.f_favail}
    facts["blockers"] = list(dict.fromkeys(failures))
    return facts


def inspect_capacity(bench, work, info):
    facts = capacity_report(bench,work,info)
    require(not facts["blockers"], ". ".join(facts["blockers"]))
    return facts
