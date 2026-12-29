# Model routing and costs

Selection is made locally, without additional model call.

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
| almost | latest small model (mini, nano, haiku, flash, luna) | gpt-6-luna | claude-haiku-... |
| General, vision | Latest medium model | gpt-6.1-terra | claude-sonnet-... |
| reasoning, code, long_context | Latest large model (pro, sol; at Anthropic sonnet) | gpt-6.2-sol | claude-sonnet-... |

Preview and experimental models are used only when a level has nothing stable.

### Frontier models for hard tasks

Frontier models (at the time of writing GPT-6.3 Astra, Claude Fable 5.2 and Claude Opus 5.6) are never the starting choice. When a task is hard, Lukas shows a card in the dashboard chat and asks whether one of them may take over. The card names the models, how much more they cost and which model works without them.

| Answer | What happens |
|---|---|
| Allow | The chosen model works on this task to its end, also after "continue". The next task starts with the normal model. |
| Deny | The normal model continues. If it gets stuck later, Lukas asks once more, never a third time. |
| No answer within two minutes | The normal model starts. A later click still counts while the task is running. |

Lukas asks when the request itself is demanding, after two failed rounds in a row, after an unfinished answer, or from round 25. Only a click decides. There is no tool for it, so a model cannot allow itself anything.

**The list keeps itself current.** Lukas knows families, not versions: Astra, Fable, Mythos, Opus, Gemini Carbon, Ultra and Deep Think. The newest stable version in the live list of a connected provider counts, so a new Opus replaces the old one within six hours and without an update. A provider without a known family offers its strongest model. The rules are in `lib/lukas-core/src/model/frontier.ts`.

The setting is under **Settings → Models**:

- **Ask me** is the default.
- **Automatic** switches without a card, also for work in the background, but only when the task is stuck, unfinished or past round 25.
- **Off** always keeps the normal model.

Without a person in the chat (background work, phone, WhatsApp, other clients) nothing asks and nothing switches, unless the setting is **Automatic**. The provider of the normal model comes first, then the other connected providers, so an allowed model can bring task data to another provider. `LUKAS_MODEL_PRIVACY` and `LUKAS_ROUTE_POLICY` still apply, a model chosen by hand in the chat stays, and background work keeps to its budget.

If a model finishes without text or a tool call, Lukas asks it once more. A second empty answer is reported as an error. The dashboard and the completion of the setup assistant show which model is automatically selected (Rules: `lib/lukas-core/src/model/auto-selection.ts` ).

As long as no list is loaded (first seconds after launch, provider not available), the standards in the code apply:

| Task | Profile | Standard | Issue incl. thinking |
|---|---|---|---:|
| Short questions and definitions | almost | gpt-6-luna | 2048 |
| General conversation | General | gpt-6.1-terra | 4096 |
| Bilder/Video/PDF | vision | gpt-6.1-terra | 4096 |
| Analyse/Planung | reasoning | gpt-6.2-sol | 16384 |
| Code/Debugging | Code code | gpt-6.2-sol | 16384 |
| Entries over 12000 characters | long_context | gpt-6.2-sol | 16384 |

“What is Python?” remains on Luna, “Fix the error in router.ts” goes to 6.1 Sol. Short sequels use the previous order; new topics do not inherit its expensive profile. This is a heuristic, not a quality proof. Bildern/PDFs gives priority to input capability.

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
- The day counter records fresh input, Cache-Lesen/-Schreiben and spend once each. For paid compatible hosting LUKAS_LOCAL_BILLABLE=set true.

The daily budget measures tokens, not euros. The default warning is 1,500,000 tokens per UTC day. The default stop is 2,000,000 tokens for unattended starts. Direct operator turns are exempt. An explicit zero disables the stop. Ongoing turns can cross the threshold. Real-time language and the public portfolio widget have their own model paths. Concrete savings in euros require productive consumption data and current provider prices.

## Verification

npm run typecheck -w @ workspace/api-server checks profile selection, request limits, reasoning, replacement models, lockdown, optional polish, context and accounting. CI uses mock-ups of providers, no paid live calls.

npm run models:check -w @ workspace/api-server reads only the OpenAI model catalog with the deployment key and shows configured Primaer-/Ersatzmodelle. to execute in deployment or with project env. No generation and no keys in the output. Other providers remain to be checked separately. A listed ID does not replace a live function test with tools.
