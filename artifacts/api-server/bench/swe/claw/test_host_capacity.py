# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise worker admission with a virtual Linux host. Never touch Docker."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import fixed
from sealed_patch import Problem


class Resources(unittest.TestCase):
    def setUp(self):
        self.home = TemporaryDirectory()
        self.addCleanup(self.home.cleanup)
        self.root = Path(self.home.name)
        self.host = {"DockerRootDir": str(self.root), "OSType":"linux",
                     "Architecture":"x86_64", "NCPU":16, "MemTotal":64 * fixed.GIB}
        self.fs = SimpleNamespace(f_bavail=20*fixed.GIB, f_frsize=1, f_favail=40960, f_flag=0)
        self.cgroup = "/sys/fs/cgroup"
        self.worker = self.cgroup + "/bench.slice/runner"
        self.files = {
            "/proc/meminfo":"MemAvailable: 48000000 kB\n",
            "/proc/self/cgroup":"0::/bench.slice/runner\n",
            self.cgroup+"/cgroup.controllers":"cpu memory pids\n",
            self.cgroup+"/memory.max":"max", self.cgroup+"/pids.max":"max",
            self.cgroup+"/cpu.max":"max 100000",self.worker+"/cpu.max":"400000 100000",
            self.worker+"/memory.max":str(16*fixed.GIB),
            self.worker+"/memory.current":str(3*fixed.GIB),
            self.worker+"/pids.max":"1024",self.worker+"/pids.current":"128",
        }
        self.cpus = set(range(8))

    def probe(self):
        def read(p,*a,**kw):
            if str(p) not in self.files:
                raise FileNotFoundError(p)
            return self.files[str(p)]
        def docker(*cmd,**kw):
            self.assertEqual(cmd,("info","--format","{{json .}}"))
            return json.dumps(self.host).encode()
        with patch.object(fixed,"docker",side_effect=docker), \
             patch.object(os,"sched_getaffinity",return_value=self.cpus,create=True), \
             patch.object(os,"statvfs",return_value=self.fs), \
             patch.object(Path,"read_text",read), \
             patch.object(Path,"exists",lambda p:str(p) in self.files), \
             patch.object(Path,"is_file",lambda p:str(p) in self.files):
            return fixed.capacity(self.root,self.root)

    def test_report_lists_independent_blockers_in_one_pass(self):
        self.fs.f_bavail=4*fixed.GIB
        self.fs.f_favail=2
        self.files[self.worker+"/memory.max"]=str(8*fixed.GIB)
        self.files[self.worker+"/pids.max"]="300"
        self.cpus={0}
        with self.assertRaises(Problem) as seen:
            self.probe()
        for issue in ("CPUs","process slots","12 GiB","10 GiB","inodes"):
            self.assertEqual(str(seen.exception).count(issue),1)

    def test_idle_child_and_warm_file_cache_are_not_memory_pressure(self):
        self.probe()
        self.files[self.worker+"/memory.current"]=str(12*fixed.GIB)
        self.files[self.worker+"/memory.stat"]="inactive_file "+str(9*fixed.GIB)+"\n"
        self.probe()

    def test_child_memory_smaller_than_host(self):
        self.files[self.worker+"/memory.max"]=str(8*fixed.GIB)
        with self.assertRaises(Problem):
            self.probe()

    def test_consumed_ancestor_allowance_limits_a_roomy_child(self):
        self.files[self.cgroup+"/bench.slice/memory.max"]=str(48*fixed.GIB)
        self.files[self.cgroup+"/bench.slice/memory.current"]=str(40*fixed.GIB)
        with self.assertRaises(Problem):
            self.probe()

    def test_process_headroom_counts_other_users_of_the_parent(self):
        self.files[self.cgroup+"/bench.slice/pids.max"]="1024"
        self.files[self.cgroup+"/bench.slice/pids.current"]="710"
        with self.assertRaises(Problem):
            self.probe()

    def test_cpu_quotas_and_affinity_are_independent(self):
        for item,cpus in (("100000 100000",set(range(8))),("max 100000",{0})):
            with self.subTest(item=item), self.assertRaises(Problem):
                self.files[self.worker+"/cpu.max"]=item
                self.cpus=cpus
                self.probe()

    def test_invalid_quota_and_missing_counter_are_blocking(self):
        for item in ("garbage", "", "18446744073709551615"):
            with self.subTest(item=item), self.assertRaises(Problem):
                self.files[self.worker+"/memory.max"]=item
                self.files.pop(self.worker+"/memory.current",None)
                self.probe()

    def test_cgroup_names_cannot_escape_the_visible_tree(self):
        self.files["/proc/self/cgroup"]="0::/../foreign\n"
        with self.assertRaises(Problem):
            self.probe()

    def test_pressure_can_change_after_collecting_a_patch(self):
        self.probe()
        self.fs.f_flag=os.ST_RDONLY
        with self.assertRaises(Problem):
            self.probe()

    def test_namespace_with_separate_controllers(self):
        for key in list(self.files):
            if key.startswith(self.cgroup+"/"):
                del self.files[key]
        self.files.update({
            "/proc/self/cgroup":"3:memory:/task\n2:cpu,cpuacct:/task\n1:pids:/task\n",
            self.cgroup+"/memory/task/memory.limit_in_bytes":str(16*fixed.GIB),
            self.cgroup+"/memory/task/memory.usage_in_bytes":str(5*fixed.GIB),
            self.cgroup+"/cpu/task/cpu.cfs_quota_us":"-1",
            self.cgroup+"/cpu/task/cpu.cfs_period_us":"100000",
            self.cgroup+"/pids/task/pids.max":"1024",
            self.cgroup+"/pids/task/pids.current":"128",
        })
        self.probe()
        for key,lower in [("memory/task/memory.usage_in_bytes",str(9*fixed.GIB)),
                          ("cpu/task/cpu.cfs_quota_us","100000"),("pids/task/pids.current","1000")]:
            p=self.cgroup+"/"+key
            with self.subTest(key=key),patch.dict(self.files,{p:lower}),self.assertRaises(Problem):
                self.probe()

    def test_sealed_prediction_is_still_available_after_resource_loss(self):
        task=self.root/"one"
        task.mkdir()
        for name in ("dispatch.json","worker.json","capture.json"):
            (task/name).write_text("{}")
        def forbidden(*items,**kwargs):
            self.fail("No agent, collector or grader may run under pressure")
        with patch.object(fixed,"checkpoint",return_value={"empty":False}), \
             patch.object(fixed,"confirmed_prediction",return_value=({"model_patch":"preserved"},False)), \
             patch.object(fixed,"capacity",side_effect=Problem("low disk")), \
             patch.object(fixed,"check_image",side_effect=forbidden):
            with self.assertRaisesRegex(Problem,"low disk"):
                fixed.execute_task(action="recover",root=self.root,work=self.root/"work",python="python",
                    run="probe",specdir=self.root,selection=["one"],instance={"base_commit":"a"*40},
                    task={"instance_id":"one","image_id":"image"},key=None,invoke=forbidden,
                    collector=forbidden,call_grader=forbidden)
        self.assertFalse((task/"grading.json").exists())
        self.assertEqual(fixed.choose(task,self.root/"logs"),"grade_only")

    def test_no_docker_defaults_for_an_unresolved_named_context(self):
        with self.assertRaises(Problem):
            fixed.allowed_env({"DOCKER_CONTEXT":"production"})
        self.assertEqual(fixed.allowed_env({})["DOCKER_HOST"],"unix:///var/run/docker.sock")

    def test_cli_and_evaluator_must_share_a_local_daemon(self):
        for item in ("tcp://host.invalid:2376","ssh://host.invalid","unix://not-local","unix:///tmp/x?context=y"):
            with self.subTest(item=item),self.assertRaises(Problem):
                fixed.allowed_env({"DOCKER_HOST":item})
        for item in ("unix:///run/docker.sock","unix:///run/user/1000/docker.sock"):
            self.assertEqual(fixed.allowed_env({"DOCKER_HOST":item})["DOCKER_HOST"],item)


class Inventory(unittest.TestCase):
    def test_operator_inventory_checks_the_graders_view_without_running_an_image(self):
        import sys
        from unittest.mock import Mock
        import host_check as check
        from sealed_patch import encode, sha

        iid = "repo__fix-1"
        image = "sha256:" + "a" * 64
        aliases = check.image_names(iid)
        info = dict(ID="one", ServerVersion="example", OSType="linux",
                    Architecture="x86_64", DockerRootDir="/private/root")
        sdk = Mock()
        sdk.ping.return_value = True
        sdk.info.return_value = info
        sdk.containers.list.return_value = []
        sdk.images.get.return_value.id = image
        def cli(*cmd):
            if cmd == ("info", "--format", "{{json .}}"):
                return encode(info)
            self.assertEqual(cmd[:2], ("image", "ls"))
            return "".join(tag + " " + image + "\n" for tag in aliases).encode()
        def report():
            return check.inspect(Path("a"), Path("b"), ["verified"], cli,
                                 lambda *_: {"cpus": 4}, verify_grader=True)
        lock = {**check.LOCK, "sha256": {"claw_swebench/config.py": sha(b"config")}}
        with patch.object(check, "selected", return_value=([iid], None)), \
             patch.object(check, "read_bytes", return_value=b"config"), patch.object(check, "LOCK", lock), \
             patch("grader_probe.importlib.metadata.version", return_value="1.0"), \
             patch("host_check.grader_digest", return_value=lock["graderHarnessTree"]), \
             patch.dict(sys.modules, {"docker": SimpleNamespace(from_env=lambda: sdk)}):
            original = report()
            self.assertEqual(original["status"], "PREPARE_ONLY")
            self.assertEqual(original["grader"]["bindings"]["verified"],
                             original["images"]["verified"]["bindings_sha256"])
            self.assertNotIn("/private/", str(original))
            self.assertNotIn(iid, str(original))
            sdk.images.get.assert_called_once_with(aliases[1])
            sdk.images.get.return_value.id = "sha256:" + "f" * 64
            self.assertEqual(report()["status"], "HOLD")
            sdk.images.get.return_value.id = image
            sdk.info.return_value = dict(info, ID="foreign")
            self.assertEqual(report()["status"], "HOLD")
            sdk.ping.side_effect = RuntimeError("sensitive details")
            held = report()
            self.assertEqual(held["status"], "HOLD")
            self.assertNotIn("sensitive", str(held))
            self.assertEqual(sdk.close.call_count, 4)
            sdk.images.pull.assert_not_called()
            sdk.containers.run.assert_not_called()

    def test_partial_and_complete_identities_redact_unrelated_names(self):
        from host_check import image_names, inventory
        a,b = "sha256:"+"a"*64,"sha256:"+"b"*64
        ids=["repo__work-"+str(n) for n in range(5)]
        pairs=[image_names(iid) for iid in ids]
        rows = [("other-private-workload:tag",b),(pairs[1][0],a),(pairs[2][1],a),
                (pairs[3][0],a),(pairs[3][1],b),(pairs[4][0],b),(pairs[4][1],b)]
        raw = "".join(tag+" "+digest+"\n" for tag,digest in rows).encode()
        info = inventory(raw,{"probe":ids})
        for item in ("missing_both","local_only","official_only","conflicts","paired"):
            self.assertEqual(info["probe"][item],1)
        self.assertNotIn("other-private-workload",str(info))
        self.assertNotIn("repo__work",str(info))
        self.assertNotIn("sha256:",str(info))
        for bad in (b" "+pairs[4][0].encode()+b" bad id\n",
                    (pairs[4][0]+" "+a+"\n").encode()):
            with self.assertRaises(Problem):
                inventory(raw+bad,{"probe":ids})
        with self.assertRaises(Problem):
            inventory(raw,{"one":ids,"two":ids})

    def test_dry_read_does_not_authorize_or_start_a_task(self):
        import host_check as check
        def docker(*cmd):
            self.assertEqual(cmd,("image","ls","--no-trunc","--format","{{.Repository}}:{{.Tag}} {{.ID}}"))
            return "".join(tag+" sha256:"+"b"*64+"\n" for tag in check.image_names("repo__fix-1")).encode()
        def pressure(*unused):
            raise Problem("Insufficient process slots")
        for config in (check.LOCK["sha256"],check.LOCK["installed"]):
            with patch.object(check,"selected",return_value=(["repo__fix-1"],None)), \
                 patch.object(check,"read_bytes",return_value=b"config"), \
                 patch.object(check,"sha",return_value=config["claw_swebench/config.py"]):
                report=check.inspect(Path("a"),Path("b"),["verified"],docker,lambda *_:{"cpus":4})
                self.assertEqual(report["status"],"PREPARE_ONLY")
                self.assertFalse(report["model_authorized"])
                self.assertEqual(report["model_calls"]+report["containers_started"],0)
                self.assertEqual(check.inspect(Path("a"),Path("b"),["verified"],docker,pressure)["status"],"HOLD")

if __name__=="__main__":
    unittest.main()
