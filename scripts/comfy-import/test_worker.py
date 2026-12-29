# SPDX-License-Identifier: AGPL-3.0-only
import os
import unittest
from unittest.mock import patch
import tempfile
from pathlib import Path
import struct
import io
import hashlib
import json
import worker as w

def file_bytes(shape=2):
    header = json.dumps({"weight":{"dtype":"F32","shape":[shape],"data_offsets":[0,8]}}).encode()
    return struct.pack("<Q",len(header))+header+b"12345678"


class Fake(io.BytesIO):
    def getheader(self,k):
        return str(len(self.getvalue()))


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.dest=self.root/"checkpoints"
        self.dest.mkdir()
        self.data=file_bytes()
        self.h=hashlib.sha256(self.data).hexdigest()
        self.fixture={"id":"user/model","sha":"d"*40,"siblings":[
            {"rfilename":"m.safetensors","lfs":{"sha256":self.h,"size":len(self.data)}}]}
        self.url="https://huggingface.co/user/model"
        self.item=w.inspect(self.url,lambda _:self.fixture)[self.h]
        self.name=self.dest/(self.h+".safetensors")
        self.events=[]

    def install(self):
        return w.install(self.root,self.item[0],self.item,self.events.append,lambda *_:Fake(self.data))
    def test_pinned(self):
        self.assertIn("/resolve/"+"d"*40+"/",self.item[1])
    def test_source_links(self):
        for url in ["http://localhost",self.url+"/../a","https://user@huggingface.co/user/model",
                    self.url+"?token=fake","https://other.invalid/example","https://civitai.com/models/3?token=fake"]:
            with self.assertRaises(w.Stop):
                w.inspect(url,lambda _:self.fail())
    def test_redirect(self):
        with patch("worker.http.client.HTTPSConnection") as conn:
            response=conn.return_value.getresponse.return_value
            response.status=302
            response.getheader.return_value="https://127.0.0.1/a"
            with self.assertRaises(w.Stop):w.opened(self.url,w.HF)
            self.assertEqual(conn.call_count,1)
    def test_civitai_version(self):
        f={"name":"example.safetensors","sizeKB":len(self.data)/1024,"hashes":{"SHA256":self.h.upper()},
           "type":"Model","downloadUrl":"https://civitai.com/api/download/models/811?type=Model&format=SafeTensor"}
        doc={"id":22,"type":"LORA","modelVersions":[{"id":811,"files":[f]}]}
        result=w.inspect("https://civitai.com/models/22/demo?modelVersionId=811",lambda _:doc)
        self.assertEqual(result[self.h][0]["folder"],"loras")
        f["downloadUrl"]="https://example.invalid"
        with self.assertRaises(w.Stop):w.inspect("https://civitai.com/models/22",lambda _:doc)
    def test_bad_formats(self):
        for name in ["x.ckpt","x.pkl","x.py","x.zip","x-001-of-002.safetensors","../file.safetensors"]:
            self.fixture["siblings"][0]["rfilename"]=name
            with self.assertRaises(w.Stop):w.inspect(self.url,lambda _:self.fixture)
    def test_no_digest(self):
        self.fixture["siblings"][0]["lfs"].pop("sha256")
        with self.assertRaises(w.Stop):w.inspect(self.url,lambda _:self.fixture)
    def test_repeated(self):
        self.assertEqual(self.install()[0],"installed")
        self.assertEqual(self.name.read_bytes(),self.data)
        self.assertEqual(self.install()[0],"present")
        self.assertEqual(self.events,["publish","publish"])
        self.assertEqual(len(list(self.dest.iterdir())),1)
    def test_cancel_before_link(self):
        def cancel(_):raise w.Stop("blocked")
        with self.assertRaises(w.Stop):w.install(self.root,self.item[0],self.item,cancel,lambda *_:Fake(self.data))
        self.assertFalse(list(self.dest.iterdir()))
    def test_low_disk(self):
        with patch("worker.os.fstatvfs") as v:
            v.return_value.f_bavail=v.return_value.f_frsize=1
            with self.assertRaisesRegex(w.Stop,"storage"):self.install()
        self.assertFalse(list(self.dest.iterdir()))
    def test_short(self):
        self.data=self.data[:-2]
        with self.assertRaises(w.Stop):self.install()
        self.assertFalse(list(self.dest.iterdir()))
    def test_bad_hash(self):
        self.data=self.data[:-1]+b"z"
        with self.assertRaisesRegex(w.Stop,"integrity"):self.install()
        self.assertFalse(list(self.dest.iterdir()))
    def test_invalid_safetensors_even_with_matching_hash(self):
        self.data=file_bytes(3)
        info=self.item[0]
        info.update(sha256=hashlib.sha256(self.data).hexdigest(),bytes=len(self.data))
        with self.assertRaisesRegex(w.Stop,"integrity"):self.install()
        self.assertFalse(list(self.dest.iterdir()))
    def test_no_replace(self):
        self.name.write_bytes(b"existing")
        with self.assertRaisesRegex(w.Stop,"conflict"):self.install()
        self.assertEqual(self.name.read_bytes(),b"existing")
    def test_no_symlink(self):
        self.dest.rmdir()
        self.dest.symlink_to(self.root)
        with self.assertRaises(OSError):self.install()
    def test_target_escape(self):
        with self.assertRaises(w.Stop):w.install(self.root,{**self.item[0],"folder":"../escape"},self.item,lambda _:None)
    def test_interruption(self):
        class Broken(Fake):
            def read(self,n):raise ConnectionError()
        with self.assertRaises(ConnectionError):w.install(self.root,self.item[0],self.item,lambda _:None,lambda *_:Broken(self.data))
        self.assertFalse(list(self.dest.iterdir()))

    def test_graph(self):
        for key in w.CATALOG:
            g=w.graph(key)
            self.assertEqual(g["9"]["class_type"],"SaveImage")
            for n in g.values():
                for v in n["inputs"].values():
                    if isinstance(v,list):self.assertIn(v[0],g)
            self.assertTrue(all(f["sha256"] in str(g) for f in w.CATALOG[key]))
        with self.assertRaises(w.Stop):w.graph("other")
    def test_all(self):
        for folder in w.FOLDERS: (self.root/folder/"lukas").mkdir(parents=True,exist_ok=True)
        work=[]
        class Disk:
            f_bavail=150000000000
            f_frsize=1
        with patch("worker.os.statvfs",return_value=Disk()), patch("worker.install") as fn:
            w.bundle(self.root,"all",work.append)
            self.assertEqual(fn.call_count,11)
            self.assertEqual(work[-1],11)
            self.assertEqual(sum(call.args[1]["bytes"] for call in fn.call_args_list),79461581426)
    def test_no_space_for_all(self):
        for folder in w.FOLDERS: (self.root/folder/"lukas").mkdir(parents=True,exist_ok=True)
        with patch("worker.install") as fn, patch("worker.os.statvfs") as v:
            v.return_value.f_bavail=50000000000
            v.return_value.f_frsize=1
            with self.assertRaisesRegex(w.Stop,"storage"):w.bundle(self.root,"all",lambda _:None)
            fn.assert_not_called()
    def test_template_blocked_by_missing_node(self):
        with patch("worker.comfy",return_value={}) as local:
            with self.assertRaises(w.Stop):w.save_template("qwen",{"qwen"})
            self.assertEqual(local.call_count,1)
            self.assertTrue(local.call_args.args[0].startswith("/object_info/"))

    def test_only_empty_templates_never_inference(self):
        for key in w.CATALOG:
            paths=[]
            def fake(path,body=None):
                if body is None:
                    return {path.split("/")[-1]:{"input":{"required":{}}}}
                self.assertTrue(path.startswith("/api/userdata/workflows%2FLUKAS-"))
                self.assertTrue(path.endswith("?overwrite=false"))
                for node in body.values():
                    for field in ("prompt","text","negative_prompt"):
                        self.assertEqual(node["inputs"].get(field,""),"")
                paths.append(path)
            with patch("worker.comfy",side_effect=fake):
                w.save_template(key,{key})
            self.assertEqual(len(paths),1)

if __name__=="__main__":unittest.main()
