# Run 2 source excerpts

Read-only excerpts for an independent implementation. Names refer to the private orchestration modules. The worker excerpt ends after constructing its environment. All tokens in these signatures refer to ephemeral local capabilities. No account credentials or private operational state are included.

## runner.py / harbor

```python
def harbor(name, job, folder, port, mcp, token, judgekey, output=TRIALS):
    env = dict(
        PATH=str(cfg.HARBOR.parent)+":/usr/local/bin:/usr/bin:/bin",
        PYTHONDONTWRITEBYTECODE="1",
        HOME=str(folder),
        LANG="C.UTF-8",
        PYTHONPATH=str(ROOT),
        LUKAS_TOKEN=token,
        LUKAS_POOL=f"{port}:{mcp}",
        WCB_PHASE=str(folder / "judging"),
        WCB_PATCH_SHA=PATCH_SHA,
        WCB_PROFILE=routing.PROFILE,
        OPENROUTER_BASE_URL=URL,
        OPENROUTER_API_KEY="disabled",
        WCB_VERIFIER=judgekey,
        JUDGE_MODEL=JUDGE,
        LITELLM_LOCAL_MODEL_COST_MAP="True",
        DO_NOT_TRACK="1",
        HARBOR_DISABLE_TELEMETRY="1",
    )
    args = [
        str(cfg.HARBOR),
        "run",
        "-a",
        "lukas_harbor:LukasAgent",
        "-m",
        "lukas",
        "-o",
        str(output),
        "--job-name",
        job,
        "-n",
        "1",
        "-y",
        "--max-retries",
        "0",
        "-p",
        str(DATA),
        "--include-task-name",
        name,
        "--ve",
        "OPENROUTER_API_KEY=${WCB_VERIFIER}",
        "--ve",
        "OPENROUTER_BASE_URL=" + URL,
        "--ve",
        "JUDGE_MODEL=" + JUDGE,
        "--extra-docker-compose", str(folder / "private-compose.json"),
    ]
    with (folder / "harbor.log").open("ab") as log:
        return subprocess.Popen(
            args, cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True
        )
```

## runner.py / order

```python
def order(name):
    old = OLD[name]
    duration = (datetime.fromisoformat(old[3]) - datetime.fromisoformat(old[2])).total_seconds()
    deadline = tomllib.loads((DATA / name / "task.toml").read_text())["agent"]["timeout_sec"]
    return -(PRIORITY.get(name,0)//1_000_000), -duration, -deadline, name
```

## runner.py / validate

```python
def validate(path, name):
    r = json.loads(path.read_bytes())
    exc = (r.get("exception_info") or {}).get("exception_type")
    if exc not in (None, "AgentTimeoutError"):
        raise ValueError("infrastructure")
    if r["task_name"] != name or r["task_checksum"] != OLD[name][0]:
        raise ValueError("identity")
    lk = json.loads((path.parent / "agent/lukas.json").read_bytes())
    if (
        lk.get("commit") != SHA
        or lk.get("slug") != "workspace"
        or lk.get("patch") != PATCH_SHA
        or lk.get("profile") != routing.PROFILE
    ):
        raise ValueError("version")
    if not lk["answer"].strip() or lk["answer"].startswith("[Lukas adapter error]"):
        raise ValueError("adapter")
    transcript = json.loads((path.parent / "agent/trajectory.json").read_bytes())
    if (
        not transcript
        or transcript[-1]["message"]["role"] != "assistant"
        or transcript[-1]["message"]["content"][0]["text"] != lk["answer"]
    ):
        raise ValueError("trajectory")
    score = r["verifier_result"]["rewards"]["overall_score"]
    if type(score) not in (int, float) or not math.isfinite(score) or not 0 <= score <= 1:
        raise ValueError("score")
    for f in ("reward.json", "wildclaw_score.json"):
        if json.loads((path.parent / "verifier" / f).read_bytes())["overall_score"] != score:
            raise ValueError("mismatch")
    return dict(
        task=name,
        score=score,
        previous=OLD[name][1],
        timeout=bool(exc),
        trial=str(path.relative_to(ROOT)),
        checksum=r["task_checksum"],
        commit=SHA,
        patch=PATCH_SHA,
        profile=routing.PROFILE,
    )
```

## worker.py / api_worker

```python
def api_worker(i, folder, modelkey, db, offline, task_seconds=None, *, profile=COMPACTION):
    port, mcp = 18300 + i, 18400 + i
    if listening(port) or listening(mcp):
        raise RuntimeError("port occupied")
    folder.mkdir(exist_ok=True, parents=True, mode=0o700)
    token = secrets.token_hex(32)
    env = dict(
        PATH=str(Path(shutil.which("node")).parent) + ":/usr/bin:/bin",
        HOME=str(folder),
        LANG="C.UTF-8",
        NODE_ENV="production",
        PORT=str(port),
        LUKAS_API_TOKEN=token,
        LUKAS_TRESOR_SCHLUESSEL=secrets.token_hex(32),
        LUKAS_DATENORDNER=str(folder / "db"),
        LUKAS_DATEN_DIR=str(folder / "data"),
        LUKAS_LOCAL_BASE_URL="http://127.0.0.1:18500/v1",
        LUKAS_LOCAL_API_KEY=modelkey,
        LUKAS_PUBLIC_URL=f"http://127.0.0.1:{port}",
        LUKAS_BACKGROUND_PAUSED="true",
        LUKAS_AUTONOMY_ENABLED="false",
        LUKAS_CROSS_PROVIDER="false",
        LUKAS_LOCAL_BILLABLE="true",
        LUKAS_MAX_OUTPUT_TOKENS="32000",
        LUKAS_TURN_TOKEN_BUDGET="50000000",
        LUKAS_TURN_MAX_MINUTEN="120",
    )
    if profile not in ("standard", "vorschau", "kompakt") or (not offline and profile != COMPACTION):
        raise RuntimeError("unexpected compaction profile")
    if profile == "kompakt":
        env["LUKAS_ISOLATED_WORKSPACE"] = "workspace"
    if profile != "standard":
        env.update(
            LUKAS_VERDICHTEN_PROFIL="kompakt",
            LUKAS_VERDICHTEN_AB="2800",
            LUKAS_VERDICHTEN_KOPF="640",
            LUKAS_VERDICHTEN_FUSS="256",
            LUKAS_VERDICHTEN_GESCHONT="2",
        )
    if task_seconds is not None:
        if not 0 < float(task_seconds) < float("inf"):
            raise ValueError("invalid task duration")
        env["LUKAS_TASK_SECONDS"] = str(task_seconds)
    for slot in ("FAST", "GENERAL", "REASONING", "VISION", "CODE", "LONG_CONTEXT", "VOICE"):
        env["LUKAS_MODEL_" + slot] = env["LUKAS_MODEL_FALLBACK_" + slot] = "local:z-ai/glm-5"
    env["LUKAS_CORE_MODEL"] = env["LUKAS_FAST_MODEL"] = "local:z-ai/glm-5"
    # In this commit the loopback bind is selected by LUKAS_DATENBANK only.
    # An explicit DATABASE_URL causes lokal-starten to use the PostgreSQL server.
    if offline:
        env["NODE_OPTIONS"] = "--require=" + str(ROOT / "analyse/loopback.cjs")
    env.update(DATABASE_URL=db, LUKAS_DATENBANK="pglite", LUKAS_HOST_APPROVAL="true")
```

## gate.py / usage_fields

```python
def usage_fields(usage):
    data = usage if isinstance(usage, dict) else {}
    details = data.get("prompt_tokens_details")
    details = details if isinstance(details, dict) else {}
    prompt = count(data.get("prompt_tokens"))
    read = count(details.get("cached_tokens"), data.get("cache_read_input_tokens"))
    write = count(
        details.get("cache_creation_tokens"),
        details.get("cache_write_tokens"),
        data.get("cache_creation_input_tokens"),
        data.get("cache_write_input_tokens"),
    )
    if prompt is not None and (read or 0) + (write or 0) > prompt:
        read = write = None
    return (prompt, count(data.get("completion_tokens")), read, write, number(data.get("cost")))
```

## gate.py / cost_of

```python
def cost_of(model, usage):
    prompt, output, _, _, charge = usage_fields(usage)
    if model not in (GLM, JUDGE, AUDIO) or charge is None:
        raise ValueError("missing OpenRouter charge")
    if not prompt or output is None:
        raise ValueError("missing tokens")
    if "is_byok" in usage and usage["is_byok"] is not False:
        raise ValueError("BYOK is a different cost basis")
    if "total_tokens" in usage and count(usage["total_tokens"]) != prompt + output:
        raise ValueError("contradictory token counts")
    return micro(charge)
```

## gate.py / bounded_judge_input

```python
def bounded_judge_input(data):
    # Fixed endpoint GPT-5.4. Unknown media keeps the entire model context.
    # Images and vision guide: <=10,000 patches x 1.2 for this endpoint.
    # Accept only inline single-image JPEGs in a plain image_url object.
    import base64,copy
    if data.get("model")!=JUDGE: return 1050000
    stripped=copy.deepcopy(data)
    image_count=0
    for m in stripped['messages']:
        if isinstance(m.get("content"),str):continue
        if not isinstance(m.get("content"),list):return 1050000
        for part in m["content"]:
            if part.get("type")=="text" and isinstance(part.get('text'),str):continue
            if set(part)!={"type","image_url"} or part.get("type")!="image_url":return 1050000
            obj=part.get("image_url")
            if not isinstance(obj,dict) or set(obj)!={"url"}:return 1050000
            raw=obj["url"]
            prefix="data:image/jpeg;base64,"
            if not isinstance(raw,str) or not raw.startswith(prefix):return 1050000
            try: jpeg=base64.b64decode(raw[len(prefix):],validate=True)
            except ValueError:return 1050000
            if not jpeg.startswith(bytes.fromhex("ffd8ff")) or not jpeg.endswith(bytes.fromhex("ffd9")):return 1050000
            obj["url"]=prefix
            image_count+=1
    # Reserve 16,384 tokens per image, text at escaped byte count and overhead.
    return min(1050000,65536+1024*len(data['messages'])+len(json.dumps(stripped,ensure_ascii=True).encode())+16384*image_count)
```

## gate.py / prepare

```python
def prepare(data, judge):
    """Build a bounded payload. No client-supplied routes, plugins or server tools."""
    model = data.get("model")
    allowed = {"model", "messages", "max_tokens", "stream", "stream_options"}
    if judge:
        allowed.update(
            ("temperature", "top_p", "response_format", "max_completion_tokens", "seed", "reasoning_effort")
        )
        if data.get("thinking")=={"type":"disabled"}:
            allowed.add("thinking")
        if model != JUDGE or data.get("stream"):
            raise ValueError("judge route")
    else:
        allowed.add("tools")
        if model != GLM:
            raise ValueError("agent route")
        for tool in data.get("tools", []):
            if (
                not isinstance(tool, dict)
                or tool.get("type") != "function"
                or not isinstance(tool.get("function"), dict)
            ):
                raise ValueError("non-local tool")
    if set(data) - allowed or type(data.get("stream", False)) is not bool:
        raise ValueError("unsupported option")
    if not isinstance(data.get("messages"), list) or not data["messages"]:
        raise ValueError("messages")
    for msg in data["messages"]:
        if not isinstance(msg, dict) or msg.get("role") not in (
            "system",
            "user",
            "assistant",
            "tool",
            "developer",
        ):
            raise ValueError("invalid message")
        content = msg.get("content")
        if content is not None and not isinstance(content, (str, list)):
            raise ValueError("invalid content")
        types = {"text", "image_url"} if judge else {"text"}
        if isinstance(content, list) and any(
            not isinstance(p, dict) or p.get("type") not in types for p in content
        ):
            raise ValueError("unsupported modality")
    maximum = data.get("max_tokens", data.get("max_completion_tokens"))
    if "max_tokens" in data and "max_completion_tokens" in data:
        raise ValueError("ambiguous limit")
    if judge and maximum is not None and (type(maximum) is not int or not 0 < maximum <= 128000):
        raise ValueError("judge limit")
    cap = reservation(model, maximum)
    if judge:
        # Keep the published price tiers. For text only, UTF-8 bytes overbound
        # input tokens, with extra space for protocol formatting and wrappers.
        max_out = maximum or 128000
        max_in = bounded_judge_input(data)
        cap=min(cap, micro(price_bound(JUDGE,max_in,max_out)))
    payload = {k: v for k, v in data.items() if k != "stream_options"}
    payload["provider"] = provider_policy(model)
    return payload, cap
```

## routing.py / provider_policy

```python
def provider_policy(model):
    if model == GLM:
        return {
            "order": [GLM_TAG],
            "only": [GLM_TAG],
            "allow_fallbacks": False,
            "require_parameters": True,
            "max_price": {"prompt": float(PROMPT), "completion": float(COMPLETION), "request": 0},
        }
    if model == JUDGE:
        return {
            "order": ["openai"],
            "only": ["openai"],
            "allow_fallbacks": False,
            "max_price": {"prompt": 2.5, "completion": 15, "request": 0},
        }
    if model == AUDIO:
        return {"order":["openai"],"only":["openai"],"allow_fallbacks":False,"max_price":{"prompt":0.60,"completion":2.40,"request":0}}
    raise ValueError("model not allowed")
```

## routing.py / glm_estimate

```python
def glm_estimate(prompt, completion, cached=0):
    if not 0 <= cached <= prompt or completion < 0:
        raise ValueError("invalid token counts")
    return ((prompt - cached) * PROMPT + cached * CACHE_READ + completion * COMPLETION) / 1_000_000
```

## routing.py / reservation

```python
def reservation(model, maximum):
    # Microdollars. No cache discount is assumed. The judge may enter
    # OpenAI's long-context tier. Catalog changes must be reviewed first.
    if model == GLM and type(maximum) is int and 0 < maximum <= MAX_OUTPUT:
        return int((PROMPT * CONTEXT + COMPLETION * maximum).to_integral_value(rounding="ROUND_CEILING"))
    if model == JUDGE:
        return 8_200_000
    if model==AUDIO and maximum==512:
        return 1_300_000
    raise ValueError("unapproved endpoint or maximum")
```

## audio_route.py / prepare_audio

```python
def prepare_audio(d):
    if set(d)-{'model','messages','temperature','max_tokens','stream'} or d['model']!=ORIGINAL or d.get('stream',False) is not False or d.get('max_tokens')!=512 or d.get('temperature')!=0:raise ValueError("audio protocol")
    if len(d['messages'])!=1 or d['messages'][0].get('role')!='user':raise ValueError("audio message")
    parts=d['messages'][0]['content']
    if not isinstance(parts,list) or not all(isinstance(p,dict) and p.get('type') in ('input_audio','text') for p in parts):raise ValueError("parts")
    texts=' '.join(p['text'] for p in parts if p['type']=='text')
    if not all(k in texts for k in KEYS):raise ValueError("missing rubric")
    clips=[p['input_audio'] for p in parts if p['type']=='input_audio']
    if not 1<=len(clips)<=2:raise ValueError("clips")
    for clip in clips:
        if clip.get('format')!='wav' or len(clip['data'])>4_000_000:raise ValueError("unsupported audio")
        try:
            with wave.open(io.BytesIO(base64.b64decode(clip['data'],validate=True))) as w:
                if (w.getframerate(),w.getnchannels(),w.getsampwidth())!=(16000,1,2) or not 1600<=w.getnframes()<=16000*90:raise ValueError()
        except Exception:raise ValueError("invalid wave") from None
    return dict(d,model=AUDIO,provider=provider_policy(AUDIO)),reservation(AUDIO,512)
```
