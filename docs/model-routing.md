# Model routing and costs

Lukas calculates what a task needs before he sends the first request. The calculation runs in the code and costs no model call.

## What a task needs

Every message gets points. The points decide the size of the model.

| Points | Size | Typical tasks | Model |
|---|---|---|---|
| 0–1 | small | "Hello", "How much revenue did we make this month?", "Which appointments do I have on Friday?", "What will the weather be like?" | your own servers, otherwise the newest small model |
| 2–3 | medium | mails, calls, quotes, translations, longer conversations | the newest medium model |
| 4–6 | large | programming, analysis, plans, contracts, very long texts | the newest large model |
| 7 and more | top | a complete app with architecture and tests, or when you ask for the strongest model | a frontier model, if you allow it (see below) |

The kind of task sets the base: 0 for a short conversation, 1 for a question or a lookup in your data or on the web, 2 for writing and actions, 4 for programming, analysis and very long texts. On top come points for "thorough" and similar words, for building a whole product, for three or more listed steps and for long messages. A lookup that still runs after six rounds counts as more than a lookup, and a model that gets stuck is replaced by the large normal model before Lukas asks for a frontier model. "Continue" keeps the points of the task it continues.

The menu beside the chat input shows the result under "Last used", for example "Question about your data: a small model is enough". The rules are in `lib/lukas-core/src/model/task-demand.ts`, the 67 example sentences they are checked with in `artifacts/api-server/scripts/check-task-demand.mjs`. They are rules for words, not a proof of quality. A model chosen by hand in the chat always wins.

### Small models look things up, the strong one decides

Most of the words in a big task are searching, reading and sorting. Lukas gives them to helpers. On your own server
the researcher works with the "fast" model unless you choose another one for it. Lukas gets the findings with
their sources and decides himself.

In [Lukas with an account](../services/cloud/README.md) this is a fixed order for every demanding task: the small
model reads the conversation and looks up what is needed, the strong model starts with that material, and what is
still missing it gives to at most three helpers side by side. The strong model has no web search of its own there, so
it never pays for reading pages. The preparation contains findings and no solution. The rules are in
`services/cloud/src/helpers.ts`, the calculated savings in [Plans and prices](cloud-plans.md#who-does-what).

### Own servers for the small tasks

Under **Settings → Own servers for quick answers** you add the address of a server with Ollama, vLLM, llama.cpp or LM Studio, and a key if it needs one. The host can do the same with `LUKAS_FAST_SERVERS`. See [Local and open models](local-models.md) for the setup.

- Small tasks in the dashboard chat, WhatsApp and other direct conversations go there first. A lookup takes the largest model of all servers, small talk the lightest one. Several servers with the same model share the conversations, and a conversation stays on its server.
- If there is no first word within 15 seconds (`LUKAS_FAST_SERVER_WAIT_MS`), or the answer is empty or an error, the next own server gets the task, then the small model of your provider. A server that failed rests for one minute, then two, four and up to 30.
- A model without tool support or with a context window under 16,000 tokens is not used.
- Background work with a budget, larger tasks, images and files do not go to these servers. A model you set by hand for "Quick answers" wins, and `LUKAS_MODEL_PRIVACY` and `LUKAS_ROUTE_POLICY` still decide.

## Model selection in the dashboard

The operator decides which AI Lukas uses under **Settings → Models**. The hoster (Railway, VPS) is only the API key of the respective provider; this allows Lukas to identify which providers are connected:

| Providers | Variable with the key | Indication in the dashboard |
|---|---|---|
| OpenAI | AI_INTEGRATIONS_OPENAI_API_KEY | `openai:gpt-6.2-sol` |
| Anthropic (Claude) | ANTHROPIC_API_KEY | `anthropic:claude-opus-5` |
| Google (Gemini) | GEMINI_API_KEY | `google:gemini-…` |
| OpenRouter (many providers) | OPENROUTER_API_KEY | `local:moonshotai/kimi-k3` |
| Own OpenAI-compatible endpoint | LUKAS_LOCAL_BASE_URL (+ LUKAS_LOCAL_API_KEY) | `local:<modell>` |

Lukas requests the model lists live from the provider (10 minutes cached), new models appear without an update. A **main model** and, if desired, a separate model per task (fast, general, thinking, code, images, long texts, voice) are selected. `lukas_profil.modellwahl`Keys are never in the database and never reach the surface.

Priority (highest first): `LUKAS_MODEL_<PROFIL>` for the hoster → Dashboard choice for the task → Dashboard main model → `LUKAS_CORE_MODEL` → **automatic** → Standard below. If the provider of a choice is not (any longer) connected, Lukas uses the replacement and the dashboard shows this. The selected main model is also the first replacement in the case of fading, so that no one without OpenAI lands on OpenAI.

### Automatic: the latest suitable model

Without a choice in the dashboard, Lukas does not take a permanently registered model name, but chooses from the live list of the first connected provider (OpenAI, then Anthropic, Google, OpenRouter/eigener endpoint), at launch and every six hours thereafter:

| Task | Rules | Example of OpenAI | Example Claude |
|---|---|---|---|
| fast | latest small model (mini, nano, haiku, flash, luna) | gpt-6-luna | claude-haiku-... |
| General, vision | Latest medium model | gpt-6.1-terra | claude-sonnet-... |
| reasoning, code, long_context | Latest large model (pro, sol; at Anthropic sonnet) | gpt-6.2-sol | claude-sonnet-... |

Preview and experimental models are used only when a level has nothing stable.

### Frontier models for hard tasks

Frontier models (at the time of writing GPT-6.3 Astra, Claude Fable 5.2 and Claude Opus 5.6) are never the starting choice. When a task is hard, Lukas shows a card in the dashboard chat and asks whether one of them may take over. The card names the models and says which model works without them.

| Answer | What happens |
|---|---|
| Allow | The chosen model works on this task to its end, also after "continue". The next task starts with the normal model. |
| Deny | The normal model continues. If it gets stuck later, Lukas asks once more, never a third time. |
| No answer within two minutes | The normal model starts. A later click still counts while the task is running. |

Lukas asks when the task reaches seven points, after two failed rounds in a row, after an unfinished answer, or from round 25. Only a click decides. There is no tool for it, so a model cannot allow itself anything.

**The list keeps itself current.** Lukas knows families, not versions: Astra, Fable, Mythos, Opus, Gemini Carbon, Ultra and Deep Think. The newest stable version in the live list of a connected provider counts, so a new Opus replaces the old one within six hours and without an update. A provider without a known family offers its strongest model. The rules are in `lib/lukas-core/src/model/frontier.ts`.

The setting is under **Settings → Models**:

- **Ask me** is the default.
- **Automatic** switches without a card, also for work in the background, but only when the task is stuck, unfinished or past round 25.
- **Off** always keeps the normal model.

Without a person in the chat (background work, phone, WhatsApp, other clients) nothing asks and nothing switches, unless the setting is **Automatic**. The provider of the normal model comes first, then the other connected providers, so an allowed model can bring task data to another provider. `LUKAS_MODEL_PRIVACY` and `LUKAS_ROUTE_POLICY` still apply, a model chosen by hand in the chat stays, and background work keeps to its budget.

If a model finishes without text or a tool call, Lukas asks it once more. A second empty answer is reported as an error. The dashboard and the completion of the setup assistant show which model is automatically selected (Rules: `lib/lukas-core/src/model/auto-selection.ts` ).

As long as no list is loaded (first seconds after launch, provider not available), the standards in the code apply:

| Task | Profile | Standard | Output limit incl. thinking |
|---|---|---|---:|
| Short questions, lookups and definitions | fast | gpt-6-luna | 4096 |
| General conversation | general | gpt-6.1-terra | 16384 |
| Images, video, PDF | vision | gpt-6.1-terra | 16384 |
| Analysis, planning | reasoning | gpt-6.2-sol | 32000 |
| Code, debugging | code | gpt-6.2-sol | 32000 |
| Entries over 12,000 characters | long_context | gpt-6.2-sol | 32000 |

“What is Python?” stays on Luna, “Fix the error in router.ts” goes to 6.2 Sol. For images and PDFs the ability to read them comes first.

Astra is deliberately not a standard and is not an automatic substitute for simple questions. Explicitly selectable with LUKAS_MODEL_REASONING =openai:gpt-6-astra. All profiles are configurable via LUKAS_MODEL_ <PROFIL>. Leave the old LUKAS_CORE_MODEL override empty for automatic selection. LUKAS_PUBLIC_MODEL only controls the portfolio widget.

## Replacement and availability

Unavailable IDs are skipped per provider for one hour.4.1-mini, heavy on gpt-4.1 back (there, an explicit CORE first). LUKAS_MODEL_FALLBACK_<PROFIL> Each candidate is tried at most once; OpenAI authentic, odds, rate limit, server and normal payload errors do not solve model changes; SDK transport repetitions remain separate.

The 6-/6.1-IDs are listed in the official SDK: https://github.com/openai/openai-node/blob/main/src/resources/shared.ts (2026-10-01), the unlocking in the productive account has not been proven.

## Token consumption

- Finished responses are output directly. LUKAS_VOICE_POLISH =true activates an optional second wording call with Luna.
- GPT-5/6: low reasoning for simple, medium for heavy profiles. Optional LUKAS_REASONING_EFFORT_ <PROFIL> =low|medium|high.
- Call limit before profile limit before global limit. Output limits also limit thinking; too small limits can prevent responses. Limits are not pre-calculated costs.
- Old tool results are condensed in all central paths, including in the dashboard.
- Old dialog turns are removed, current user questions and tool pairs remain together. Systemprompt/aktueller turns may exceed the context goal of 60000 characters.
- Reflection, Moltbook and Studio Prompts use the same client, including provider selection, replacement and consumption recording.
- **Prompt cache with GPT-5.6 and later.** Writing to the cache costs 1.25 times the input price, reading a tenth or less. Lukas therefore marks what the next request repeats: the instructions and the earlier questions. Calls without tools write nothing else. All conversations of one channel share the stored instructions; Enterprise customers keep their own cache. A gateway that refuses the two fields (`prompt_cache_options`, `prompt_cache_breakpoint`) gets the plain request from then on. `check-cache-boundaries.mjs` recalculates the effect without paid calls.
- **Long tasks keep their beginning.** Everything in front of the new part has to stay as it was sent, or the provider reads it anew at the full price. Two things follow for OpenAI and Claude models. Old tool results are shortened together once 40,000 characters are waiting (`LUKAS_VERDICHTEN_BUENDEL`, 0 shortens in every round), and waiting results never push an earlier exchange out of the conversation. With GPT-5.6 and later, a tool found on the way is appended behind the result it was found with (`additional_tools`) instead of joining the list at the front; a gateway that refuses this gets the plain request. In the simulated task of `check-cache-boundaries.mjs`, 14 rounds with results of 6,000 characters read 83 instead of 65 percent from the cache and the input costs 30 instead of 51 percent of the list price. This follows the documented rules of the provider and is not a measurement of a real bill. Another model still starts from the beginning. Since GPT-6 another thinking depth does not: the change is appended (`configuration_update`) and the level at the top stays.
- **New conversations share the beginning.** Only the tools every conversation has stand in front (`SHARED_TOOLS`); the tools of the task follow directly behind the instructions. Before, every new selection of tools paid for the long instructions again.
- **The first word does not wait for the search by meaning.** The question is sent to the embedding provider beside the database queries, and the answer waits for it 1.2 seconds at most. Without it, memories are found by words, full text and graph.
- **Why a request read little.** Within a turn, the log line `Little read from the cache` names the cause: `model`, `effort`, `tools`, `instructions`, `history` or `none` (nothing changed, the provider did not find it). It never contains text.
- The day counter records fresh input, Cache-Lesen/-Schreiben and spend once each. For paid compatible hosting LUKAS_LOCAL_BILLABLE=set true.

The daily budget measures tokens, not euros. The default warning is 1,500,000 tokens per UTC day. The default stop is 2,000,000 tokens for unattended starts. Direct operator turns are exempt. An explicit zero disables the stop. Ongoing turns can cross the threshold. Real-time language and the public portfolio widget have their own model paths. Concrete savings in euros require productive consumption data and current provider prices.

## Verification

npm run typecheck -w @ workspace/api-server checks profile selection, request limits, reasoning, replacement models, lockdown, optional polish, context and accounting. CI uses mock-ups of providers, no paid live calls.

npm run models:check -w @ workspace/api-server reads only the OpenAI model catalog with the deployment key and shows configured Primaer-/Ersatzmodelle. to execute in deployment or with project env. No generation and no keys in the output. Other providers remain to be checked separately. A listed ID does not replace a live function test with tools.
