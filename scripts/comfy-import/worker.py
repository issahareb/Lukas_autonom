# SPDX-License-Identifier: AGPL-3.0-only
"""Run only on the prepared GPU Pod. Python 3.11+, standard library only."""
import hashlib
import hmac
import http.client
import json
import math
import os
from pathlib import Path
import re
import secrets
import struct
import time
from urllib.parse import urlsplit, urljoin, quote
import stat

GiB = 1 << 30
MAX = 32 * GiB
FOLDERS = {"loras", "checkpoints", "diffusion_models", "text_encoders", "vae"}
HF = {"huggingface.co", "cdn-lfs.huggingface.co", "cdn-lfs-us-1.hf.co", "cdn-lfs-eu-1.hf.co",
      "cas-bridge.xethub.hf.co", "cas-bridge.xethub-eu.hf.co", "us.aws.cdn.hf.co", "us.gcp.cdn.hf.co"}
CIV = {"civitai.com", "download.civitai.com"}
WIDTHS = dict(BOOL=1, U8=1, I8=1, F8_E4M3=1, F8_E5M2=1, F16=2, BF16=2, U16=2, I16=2,
              F32=4, I32=4, U32=4, I64=8, U64=8, F64=8)


class Stop(Exception):
    pass


def check(ok, reason="invalid"):
    if not ok:
        raise Stop(reason)


def unique(pairs):
    check(len(dict(pairs)) == len(pairs), "integrity")
    return dict(pairs)


def validate_file(f, size):
    f.seek(0)
    n, = struct.unpack("<Q", f.read(8))
    check(2 <= n <= min(size-9, 16 << 20), "integrity")
    data = f.read(n)
    check(data.startswith(b"{"), "integrity")
    obj = json.loads(data.decode("utf8"), object_pairs_hook=unique)
    check(isinstance(obj, dict), "integrity")
    meta = obj.pop("__metadata__", {})
    check(isinstance(meta, dict) and all(isinstance(v, str) for v in meta.values()), "integrity")
    check(0 < len(obj) <= 150000, "integrity")
    offset = 0
    for tensor in sorted(obj.values(), key=lambda t: t["data_offsets"]):
        shape, dtype = tensor["shape"], tensor["dtype"]
        lo, hi = tensor["data_offsets"]
        check(type(lo) is int and type(hi) is int and offset == lo and lo <= hi <= size, "integrity")
        check(isinstance(shape, list) and len(shape) <= 16 and
              all(type(d) is int and 0 <= d < 2**40 for d in shape), "integrity")
        check(dtype in WIDTHS and hi-lo == math.prod(shape)*WIDTHS[dtype], "integrity")
        offset = hi
    check(offset == size-n-8, "integrity")


def opened(url, hosts):
    # No cookies, credentials, proxy environment, arbitrary ports, or HTML-based redirects.
    for _ in range(5):
        u = urlsplit(url)
        check(u.scheme == "https" and u.netloc in hosts and not u.fragment and
              not re.search(r"[\s\\]", url) and len(url) <= 16384, "source")
        conn = http.client.HTTPSConnection(u.netloc, timeout=30)
        conn.request("GET", u.path + ("?" + u.query if u.query else ""),
                     headers={"User-Agent": "Lukas-Comfy-Import/1", "Accept-Encoding": "identity"})
        r = conn.getresponse()
        if r.status in (301, 302, 303, 307, 308):
            loc = r.getheader("Location")
            r.close()
            check(loc, "source")
            url = urljoin(url, loc)
            continue
        if r.status != 200 or r.getheader("Content-Encoding", "identity") != "identity":
            r.close()
            raise Stop("source")
        return r
    raise Stop("source")


def metadata(url):
    with opened(url, {urlsplit(url).netloc}) as r:
        raw = r.read(4*1024*1024+1)
        check(len(raw) <= 4*1024*1024, "source")
        return json.loads(raw, object_pairs_hook=unique)


def inspect(link, fetch=metadata):
    check(isinstance(link, str) and len(link) <= 600 and ".." not in link and "/./" not in link)
    link = link.rstrip("/")
    items = {}

    def add(name, size, digest, folder, rev, url):
        if not (isinstance(name, str) and re.fullmatch(r"[a-zA-Z0-9_ .()+-]{1,140}\.safetensors", name)
                and not re.search(r"-\d+-of-\d+\.safetensors$", name)
                and isinstance(digest, str) and re.fullmatch("[a-fA-F0-9]{64}", digest)
                and type(size) is int and 8 < size <= MAX and folder in FOLDERS):
            return
        digest = digest.lower()
        info = dict(name=name, bytes=size, sha256=digest, folder=folder, revision=rev)
        items[digest] = (info, url)
        check(len(items) <= 50, "unsupported")

    hf = re.fullmatch(r"https://huggingface\.co/([\w.-]+/[\w.-]+)(?:/(?:resolve|blob)/([\w.-]+)/([\w./-]+\.safetensors)(?:\?download=true)?)?", link, re.ASCII)
    if hf:
        repo, ref, wanted = hf.groups()
        root = "https://huggingface.co/"
        data = fetch(root+"api/models/"+repo+"/revision/"+(ref or "main")+"?blobs=true")
        rev = data["sha"]
        check(re.fullmatch("[a-f0-9]{40}", rev) and data.get("id","").lower() == repo.lower())
        for s in data["siblings"]:
            path = s["rfilename"]
            if wanted and wanted != path:
                continue
            if (not re.fullmatch(r"[a-zA-Z0-9_ .()+/-]+", path) or
                    any(p in (".","..","") for p in path.split("/"))):
                continue
            lfs = s.get("lfs") or {}
            name = path.split("/")[-1]
            folder = next((p for p in path.split("/")[:-1] if p in FOLDERS), None)
            if not folder:
                folder = "loras" if "lora" in path.lower() else "checkpoints"
            add(name, lfs.get("size"), lfs.get("sha256"), folder, rev,
                root+repo+"/resolve/"+rev+"/"+quote(path, safe="/"))
    else:
        page = re.fullmatch(r"https://civitai\.com/models/(\d{1,15})(?:/[\w-]+)?(?:\?modelVersionId=(\d{1,15}))?", link, re.ASCII)
        direct = re.fullmatch(r"https://civitai\.com/api/download/models/(\d{1,15})", link, re.ASCII)
        check(page or direct)
        api = "https://civitai.com/api/v1/"
        if page:
            model = fetch(api+"models/"+page[1])
            check(str(model["id"]) == page[1])
            versions = model["modelVersions"]
            category = model["type"]
            vid = page[2]
        else:
            vid = direct[1]
            version = fetch(api+"model-versions/"+vid)
            category = version["model"]["type"]
            versions = [version]
        folder = {"Checkpoint":"checkpoints", "LORA":"loras", "LoCon":"loras", "VAE":"vae"}.get(category)
        check(folder, "unsupported")
        for version in versions:
            rev = str(version["id"])
            if not re.fullmatch(r"\d{1,15}",rev) or (vid and rev != vid):
                continue
            for f in version["files"]:
                if f.get("type") != "Model" or f.get("pickleScanResult") == "Danger" or f.get("virusScanResult") == "Danger":
                    continue
                addr = f.get("downloadUrl","")
                # Only canonical, public version downloads. No auth tokens or arbitrary query strings.
                if not re.fullmatch(r"https://civitai\.com/api/download/models/"+rev+
                        r"(?:\?(?:type|format|size|fp)=[\w.-]+(?:&(?:type|format|size|fp)=[\w.-]+){0,3})?",addr,re.ASCII):
                    continue
                add(f["name"],round(f["sizeKB"]*1024), f.get("hashes",{}).get("SHA256"),folder,rev,addr)
    check(items, "unsupported")
    return items


def verify_existing(directory, name, size, digest, beat):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(fd)
        check(stat.S_ISREG(st.st_mode) and st.st_size == size, "conflict")
        h = hashlib.sha256()
        for block in iter(lambda: f.read(1024*1024), b""):
            beat()
            h.update(block)
        check(h.hexdigest() == digest, "conflict")
        validate_file(f, size)


def install(base, selected, item, signal, stream=opened, nested=False):
    original, url = item
    folder = selected["folder"]
    check(folder in FOLDERS and selected == {**original, "folder":folder})
    digest, size = selected["sha256"], selected["bytes"]
    check(re.fullmatch("[0-9a-f]{64}",digest) and type(size) is int and 8 < size <= MAX)
    name = digest+".safetensors"
    flags = os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW
    root = os.open(base, flags)
    try:
        directory = os.open(folder, flags, dir_fd=root)
    finally:
        os.close(root)
    if nested:
        parent=directory
        try:
            directory=os.open("lukas",flags,dir_fd=parent)
        finally:
            os.close(parent)
    tmp = ".incoming-"+secrets.token_hex(16)+".part"
    made = False
    start = last = time.monotonic()

    def beat():
        nonlocal last
        now = time.monotonic()
        check(now-start < 3600, "connection")
        if now-last >= 10:
            signal("heartbeat")
            last = now

    try:
        try:
            verify_existing(directory, name, size, digest, beat)
        except FileNotFoundError:
            pass
        else:
            signal("publish")
            return "present", name
        space = os.fstatvfs(directory)
        check(space.f_bavail*space.f_frsize >= size+2*GiB, "storage")
        fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_RDWR, 0o640, dir_fd=directory)
        made = True
        with os.fdopen(fd,"w+b") as f:
            h, count = hashlib.sha256(), 0
            with stream(url, HF if url.startswith("https://huggingface.co/") else CIV) as src:
                length = src.getheader("Content-Length")
                check(length is None or int(length)==size,"integrity")
                while True:
                    beat()
                    block = src.read(min((1<<20),size-count+1))
                    if not block:
                        break
                    count += len(block)
                    check(count<=size,"integrity")
                    f.write(block)
                    h.update(block)
            check(count == size and h.hexdigest() == digest,"integrity")
            f.flush()
            os.fsync(f.fileno())
            validate_file(f, size)
            check(os.path.samestat(os.fstat(f.fileno()), os.stat(tmp,dir_fd=directory,follow_symlinks=False)),"conflict")
            signal("publish")
            # Atomic publication without replacing any pre-existing weight or symlink.
            os.link(tmp, name, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
        return "installed", name
    finally:
        try:
            if made:
                os.unlink(tmp,dir_fd=directory)
        finally:
            os.close(directory)


# Files from the public publishers' immutable repository revisions.
CATALOG = {
  "moss": [
    {
      "url": "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/2929efe3cdd506c0a430bcfca70a9a8d805cc095/diffusion_models/moss_image_base_int8_convrot.safetensors",
      "folder": "diffusion_models",
      "bytes": 5413698958,
      "sha256": "f601c1e1161915fb3fea003da0c1782e374dd960fbb3978bc0e4e3fa1f2d8e6f"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/2929efe3cdd506c0a430bcfca70a9a8d805cc095/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors",
      "folder": "text_encoders",
      "bytes": 7343591088,
      "sha256": "4cc6a1543ad2061806da46f35f90cadb4801dcba246c44782cf42ec0feb6407c"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/2929efe3cdd506c0a430bcfca70a9a8d805cc095/vae/flux2-vae_small.safetensors",
      "folder": "vae",
      "bytes": 249521340,
      "sha256": "d8d52ba036475f5fb07c8b435e176d3d97ebfa82f0d1a1c317f9cc1e25bd013b"
    }
  ],
  "qwen": [
    {
      "url": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b/diffusion_models/qwen_image_2.1_int8_convrot.safetensors",
      "folder": "diffusion_models",
      "bytes": 7256783064,
      "sha256": "cb74113cb03faecd79611b01fd7fd642f0aa60d6f0b95086abee214d75eaa57d"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b/text_encoders/qwen3vl_8b_w4a8.safetensors",
      "folder": "text_encoders",
      "bytes": 6312105364,
      "sha256": "7754425e55e7bea2bfde4dde59a4cc236cb44e5ee9c215ea66ef8d47012824eb"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b/vae/qwen_image_2.1_vae_bf16.safetensors",
      "folder": "vae",
      "bytes": 675509688,
      "sha256": "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9"
    }
  ],
  "sdxl": [
    {
      "url": "https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/462165984030d82259a11f4367a4eed129e94a7b/sd_xl_base_1.0.safetensors",
      "folder": "checkpoints",
      "bytes": 6938078334,
      "sha256": "31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b"
    }
  ],
  "krea": [
    {
      "url": "https://huggingface.co/Comfy-Org/Krea-2/resolve/588feaf955b08b9ac4723eeb751752ab045dba71/diffusion_models/krea2_turbo_int8_convrot.safetensors",
      "folder": "diffusion_models",
      "bytes": 13492686496,
      "sha256": "8e4eeda70dd5037ab1ba2bef6b417f9f901e26093117cf397f741fc1fdaaf3f1"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Krea-2/resolve/588feaf955b08b9ac4723eeb751752ab045dba71/text_encoders/qwen3vl_4b_fp8_scaled.safetensors",
      "folder": "text_encoders",
      "bytes": 5242467968,
      "sha256": "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Krea-2/resolve/588feaf955b08b9ac4723eeb751752ab045dba71/vae/qwen_image_vae.safetensors",
      "folder": "vae",
      "bytes": 253806246,
      "sha256": "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f"
    }
  ],
  "kroma": [
    {
      "url": "https://huggingface.co/lodestones/Kroma/resolve/94bfb29d748c0cd9319e7d9b489b7f9f3a6f6d92/kroma-v0.3.1-turbo-opd.safetensors",
      "folder": "diffusion_models",
      "bytes": 26283332880,
      "sha256": "3cfb5bc847c804ea8e8f894677f7e16ebe4c9ff0f978896cc5e7eb1e64fc7d82"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Krea-2/resolve/588feaf955b08b9ac4723eeb751752ab045dba71/text_encoders/qwen3vl_4b_fp8_scaled.safetensors",
      "folder": "text_encoders",
      "bytes": 5242467968,
      "sha256": "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094"
    },
    {
      "url": "https://huggingface.co/Comfy-Org/Krea-2/resolve/588feaf955b08b9ac4723eeb751752ab045dba71/vae/qwen_image_vae.safetensors",
      "folder": "vae",
      "bytes": 253806246,
      "sha256": "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f"
    }
  ]
}


def base_folder():
    import pwd
    import grp
    check(os.path.ismount("/workspace"),"storage")
    root = os.getenv("COMFY_MODEL_ROOT")
    if root:
        base=Path(root)
    else:
        matches = {p.parent.resolve() for pattern in ("models","*/models","*/*/models","*/*/*/models")
                   for p in Path("/workspace").glob(pattern+"/checkpoints")
                   if p.is_dir() and (p.parent/"loras").is_dir()}
        check(len(matches)==1,"storage")
        base=matches.pop()
    check(base.is_absolute() and base.resolve(strict=True)==base and base.name=="models" and
          Path("/workspace") in base.parents,"storage")
    admin=os.geteuid()==0
    uid=59431 if admin else os.geteuid()
    if admin:
        check(all(p.pw_uid!=uid for p in pwd.getpwall()) and all(g.gr_gid!=uid for g in grp.getgrall()),"blocked")
    for folder in sorted(FOLDERS):
        path=base/folder
        if not path.is_dir():
            continue
        check(not path.is_symlink() and path.resolve()==path,"storage")
        d=path/"lukas"
        if not d.exists():
            d.mkdir(mode=0o755)
            if admin:
                os.chown(d,uid,uid,follow_symlinks=False)
        st=d.lstat()
        check(stat.S_ISDIR(st.st_mode) and st.st_uid==uid and not st.st_mode & 0o022,"storage")
    if admin:
        os.setgroups([])
        os.setgid(uid)
        os.setuid(uid)
    check(os.geteuid()!=0,"blocked")
    # Prove the mount supports atomic, no-overwrite publication before any download.
    path=base/"checkpoints"/"lukas"
    sample=path/(".check-"+secrets.token_hex(16))
    target=sample.with_suffix(".linked")
    with sample.open("xb") as f:
        try:
            f.write(b"test")
            f.flush()
            os.fsync(f.fileno())
            os.link(sample,target)
            target.unlink()
        finally:
            sample.unlink()
    return base


def bundle(base, key, report):
    check(key in CATALOG or key=="all")
    required=CATALOG[key] if key!="all" else list({f["sha256"]:f for group in CATALOG.values() for f in group}.values())
    check(all((base/f["folder"]/"lukas").is_dir() for f in required), "storage")
    space=os.statvfs(base)
    missing=sum(x["bytes"] for x in required if not (base/x["folder"]/"lukas"/(x["sha256"]+".safetensors")).exists())
    check(space.f_bavail*space.f_frsize>=missing+2*GiB,"storage")
    for index,f in enumerate(required):
        report(index)
        install(base,f,(f,f["url"]),lambda _:report(index),nested=True)
    report(len(required))


def graph(key):
    # Only local core nodes. No user-provided graph, filesystem name, tool or remote API.
    check(key in CATALOG)
    prompt=""
    files=["lukas/"+f["sha256"]+".safetensors" for f in CATALOG[key]]
    def node(t,**args):
        return {"class_type":t,"inputs":args}
    sd=key=="sdxl"
    krea=key in ("krea","kroma")
    qwen=key=="qwen"
    moss=key=="moss"
    out={}
    if sd:
        out["1"]=node("CheckpointLoaderSimple",ckpt_name=files[0])
        clip,vae=["1",1],["1",2]
    else:
        out["1"]=node("UNETLoader",unet_name=files[0],weight_dtype="default")
        out["2"]=node("CLIPLoader",clip_name=files[1],type="krea2" if krea else "qwen_image" if qwen else "moss_image")
        out["3"]=node("VAELoader",vae_name=files[2])
        clip,vae=["2",0],["3",0]
    if qwen:
        out["4"]=node("TextEncodeQwenImage21",clip=clip,prompt=prompt,negative_prompt="",resolution=1024)
        negative=["4",1]
    else:
        out["4"]=node("CLIPTextEncode",clip=clip,text=prompt)
        out["5"]=node("ConditioningZeroOut",conditioning=["4",0]) if krea else node("CLIPTextEncode",clip=clip,text="")
        negative=["5",0]
    out["6"]=node("EmptyFlux2LatentImage" if moss else "EmptyLatentImage",width=1024,height=1024,batch_size=1)
    out["7"]=node("KSampler",model=["1",0],positive=["4",0],negative=negative,latent_image=["6",0],
                  seed=secrets.randbits(48),steps=8 if krea else 25,cfg=6.0 if sd else 2.5 if moss else 1.0,
                  sampler_name="er_sde" if moss else "euler",scheduler="normal" if sd else "simple",denoise=1.0)
    out["8"]=node("VAEDecode",samples=["7",0],vae=vae)
    out["9"]=node("SaveImage",images=["8",0],filename_prefix="LUKAS_"+key)
    return out


def comfy(path, body=None):
    conn=http.client.HTTPConnection("127.0.0.1",8188,timeout=12)
    try:
        conn.request("GET" if body is None else "POST",path,None if body is None else json.dumps(body),
                     {"Content-Type":"application/json"})
        r=conn.getresponse()
        check(r.status==200,"unsupported")
        if body is not None:
            return None
        return json.loads(r.read(4*1024*1024))
    finally:
        conn.close()


def save_template(key,ready):
    check(key in ready,"unsupported")
    workflow=graph(key)
    for cls in {n["class_type"] for n in workflow.values()}:
        spec=comfy("/object_info/"+cls)
        check(cls in spec,"unsupported")
        required=spec[cls]["input"]["required"]
        for n in workflow.values():
            if n["class_type"]!=cls:
                continue
            for field,info in required.items():
                if field not in n["inputs"]:
                    check(isinstance(info,list) and len(info)>1 and "default" in info[1],"unsupported")
                    n["inputs"][field]=info[1]["default"]
                if isinstance(info[0],list):
                    check(n["inputs"][field] in info[0],"unsupported")
    # Only a new, empty template. Never enqueue, read history or retrieve an output.
    path="/api/userdata/workflows%2FLUKAS-"+key+"-"+secrets.token_hex(4)+".json?overwrite=false"
    comfy(path,workflow)


def pairing_fingerprint(token):
    """Public pairing identifier, derived from a random 256-bit machine key."""
    return hmac.new(bytes.fromhex(token),b"lukas/comfy/pairing/v1","sha256").hexdigest()


def main():
    import sys
    import signal
    import resource
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    interactive=len(sys.argv)==3 and sys.argv[1]=="--pair"
    check(sys.version_info >= (3,11), "python")
    os.umask(0o022)
    if interactive:
        host=sys.argv[2]
        base=base_folder()
        os.environ.clear()
        token=secrets.token_hex(32)
    else:
        host=os.environ["LUKAS_IMPORT_HOST"]
        token=os.environ.pop("COMFY_IMPORT_TOKEN")
        check(os.geteuid()!=0,"blocked")
        base=base_folder()
    check(os.geteuid()!=0,"blocked")
    check(re.fullmatch(r"[a-z0-9][a-z0-9.-]+\.[a-z]{2,}",host) and re.fullmatch("[0-9a-f]{64}",token),"blocked")
    worker = secrets.token_hex(16)
    ready=set()
    if interactive:
        print("Studio > Pod verbinden. Public fingerprint:",flush=True)
        print(pairing_fingerprint(token),flush=True)
        signal.signal(signal.SIGHUP,signal.SIG_IGN)
        if os.fork():
            return
        os.setsid()
        os.chdir("/")
        with open(os.devnull,"r+b") as null:
            for fd in (0,1,2):
                os.dup2(null.fileno(),fd)
        os.closerange(3,65536)

    def send(op,**data):
        try:
            conn = http.client.HTTPSConnection(host,timeout=15)
            try:
                conn.request("POST","/api/model-import/worker",json.dumps(dict(worker=worker,op=op,**data)),
                             {"Authorization":"Bearer "+token,"Content-Type":"application/json"})
                r=conn.getresponse()
                if r.status==204:
                    return None
                check(r.status==200,"blocked")
                return json.loads(r.read(16384))
            finally:
                conn.close()
        except Stop:
            raise
        except Exception:
            raise Stop("connection") from None

    cache = {}
    last_ok=time.monotonic()
    while time.monotonic()-last_ok < 900:
        try:
            job = send("poll",ready=sorted(ready))
            last_ok=time.monotonic()
        except Stop:
            # Only poll again. No automatic re-dispatch of a claimed download.
            time.sleep(8)
            continue
        if not job:
            time.sleep(5)
            continue
        jid = job["id"]
        try:
            if job["action"] in ("bundle","template"):
                key=job["key"]
                check(key in CATALOG or (key=="all" and job["action"]=="bundle"))
                if job["action"]=="bundle":
                    if key=="all":
                        ready.clear()
                    else:
                        ready.discard(key)
                    bundle(base,key,lambda n: send("progress",id=jid,files=n))
                    ready.update(CATALOG if key=='all' else [key])
                    phase="verified"
                else:
                    send("progress",id=jid,files=0)
                    save_template(key,ready)
                    phase="saved"
                try:
                    send("finish",id=jid,phase=phase)
                except Stop:
                    pass
                last_ok=time.monotonic()
            elif job["action"]=="inspect":
                items = inspect(job["link"])
                cache = {jid:items}
                send("offer",id=jid,choices=[info for info,_ in items.values()])
            else:
                check(job["action"]=="install" and jid in cache,"blocked")
                picked = job["selected"]
                sha = picked["sha256"]
                phase, filename = install(base,picked,cache.pop(jid)[sha],
                                          lambda op:send(op,id=jid,sha256=sha),nested=True)
                try:
                    send("finish",id=jid,phase=phase,filename=filename)
                except Stop:
                    # File is published. A lost acknowledgement must not report a failed install.
                    pass
        except Exception as error:
            if job["action"]=="template" and not isinstance(error,Stop):
                continue  # Transport outcome uncertain. Do not write a second file.
            reason = str(error) if isinstance(error,Stop) else "storage" if isinstance(error,OSError) else "invalid"
            try:
                send("finish",id=jid,phase="failed",reason=reason)
            except Stop:
                pass
        last_ok=time.monotonic()


if __name__=="__main__":
    try:
        main()
    except Stop as exc:
        raise SystemExit("Importer stopped: "+str(exc)) from None
    except OSError as exc:
        raise SystemExit("Importer stopped. Local filesystem or process error: "+str(exc.errno)) from None
    except Exception:
        raise SystemExit("Importer stopped. Check storage, service identity and connection locally.") from None
