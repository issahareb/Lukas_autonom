# Local and Open Models

Lukas was hanging on an account: everything went to OpenAI. He can now use any model that speaks the OpenAI interface — and virtually everyone does: Ollama, llama.cpp, vLLM, LM Studio, and the providers that host open models.

The code doesn't know a single model name for that. It knows an address.

There are two ways, and they can be combined:

| You want | Use |
|---|---|
| short questions and lookups on one or more own servers, everything else as before | **Own servers for quick answers** (next section) |
| a fixed task or everything on one open model | `LUKAS_LOCAL_BASE_URL` (from "One endpoint for chosen tasks") |

## Own servers for quick answers

Lukas calculates for every message how much model it needs ([Model routing](model-routing.md)). What a small model can do goes to your servers: "How much revenue did we make this month?", "Which appointments do I have on Friday?", a quick web lookup, small talk. If a server is down or too slow, the next one takes over, then the small model of your provider.

**1. Prepare the server.** With Ollama on a machine with a graphics card:

```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen3:8b
```

Set these two for the Ollama service and restart it:

```
OLLAMA_CONTEXT_LENGTH=32768   # the preset window can be too small for instructions, tools and conversation
OLLAMA_KEEP_ALIVE=-1          # keep the model in memory, otherwise the first answer waits for loading
```

The model must be able to call tools. Lukas skips models that cannot and models with a window under 16,000 tokens. As a rough guide with this window: `qwen3:8b` for a graphics card with 12 GB, `qwen3:14b` for 16 GB, `mistral-small` for 24 GB. We have tested the connection with simulated servers, not yet the answers of each model. Try your usual questions before you rely on it.

**2. Make it reachable, but not for everybody.** An open port on the internet gives strangers your computing power and lets others read along. Use a private network such as Tailscale or WireGuard, or a reverse proxy with https and a key. The settings page warns about an address without encryption.

**3. Add it.** Open **Settings → Own servers for quick answers**, enter the address and, if needed, the key. Lukas asks the server for its models first and stores the key encrypted. Private addresses are fine. Link-local addresses and the metadata services of cloud providers are refused, and redirects are not followed. The host can set the same without the dashboard:

```
LUKAS_FAST_SERVERS=https://gpu1.example.com,http://100.101.1.2:11434
LUKAS_FAST_SERVER_KEYS=key-of-the-first-server,
LUKAS_FAST_SERVER_WAIT_MS=15000
```

The keys are in the same order as the addresses. Leave a place empty for a server without a key.

## One endpoint for chosen tasks

Two variables, nothing more:

```
LUKAS_LOCAL_BASE_URL=http://127.0.0.1:11434/v1     # Ollama on the same host
LUKAS_LOCAL_API_KEY=                                # Usually empty for local endpoints
```

And then you decide who will take it on each role. The `local:` prefix sends the role to this address:

```
LUKAS_MODEL_FAST=local:qwen2.5:7b          # Short requests use the local model
LUKAS_MODEL_GENERAL=openai:gpt-6.1-terra   # General conversation uses the configured provider
LUKAS_MODEL_CODE=openai:gpt-6.2-sol        # Coding uses the stronger model
```

It's just like this: **not all or nothing.** The cheap roles local, the difficult ones continue with the strong model. What he takes for what, he decides for each message anyway.

## What happens when the local server is off

In the main app, switching provider requires `LUKAS_CROSS_PROVIDER=true`. Leave this unset for local operation. A missing model can result in a failed request. The Enterprise chat disables model fallback. A `local:` prefix also supports remote compatible endpoints. Verify the actual URL and independently check each role and any enabled integrations.

For a PC or Mac mini, open [Ollama](https://ollama.com/download), run `ollama pull qwen3:4b`, then rescan in the Local tab. With [LM Studio](https://lmstudio.ai/download), download a model and start its server under Developer. Select the model in Settings. Local inference avoids per-request API fees. Check the license of the specific model before commercial use. Docker Desktop may reach the host at `host.docker.internal` if the server accepts the connection. Keep the port private. A remote Railway instance cannot discover a service on a laptop by scanning its own loopback address.

## What is realistic on the droplet

Here's the unpleasant number: **Kimi K2 has around a trillion parameters** (MoE, ~32B of which is active per token). Even heavily quantized, this requires several hundred GB of memory. On a normal DigitalOcean droplet, this does not run — not slowly, but not at all.

What really works on a CPU machine:

| Model | Need (Q4) | What is useful for |
|---|---|---|
| `qwen2.5:7b` | ~5 GB of RAM | Summary, classification, short answers |
| `qwen2.5-coder:7b` | ~5 GB of RAM | Simple code questions |
| `llama3.1:8b` | ~6 GB of RAM | General discussion |
| `qwen2.5:14b` | ~10 GB of RAM | noticeably better, noticeably slower |

Without a GPU, that means seconds to minutes per response. For Lukas' chat too slow, for background work (moltbook decisions, summaries, sorting) completely sufficient — and that's where the lion's share of views comes in.

**Tool calls are the sticking point.** Small models can, but much less reliable. For roles that work a lot with tools, a local 7B model is the wrong choice.

## Kimi K2 is still used

Through a provider hosting it — same interface, just another address:

```
LUKAS_LOCAL_BASE_URL=https://api.moonshot.ai/v1
LUKAS_LOCAL_API_KEY=<schluessel>
LUKAS_MODEL_GENERAL=local:kimi-k2-0905-preview
```

This is not free and not local, but open and usually much cheaper.

## Setting up Ollama on the droplet

```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:7b
```

By default, Ollama only listens to `127.0.0.1`. Lukas runs on Railway, so **somewhere else** — in order for him to reach the server, he must be accessible from the outside. But please do not put this openly on the net: an open Ollama is a free calculator for anyone who finds it, either via a tunnel, or behind a reverse proxy with password (then set `LUKAS_LOCAL_API_KEY`).
