# Inference modes

Set `LUKAS_MODEL_PRIVACY` on each API, Enterprise runtime and worker that calls models. Restart them together. The authenticated Models page shows the server setting. A chat request cannot change it.

| Value | Destination for shared model calls | Setup |
| --- | --- | --- |
| `global` (default alias `standard`) | Existing providers and permitted fallbacks | Keep existing model settings. |
| `europe` | `https://eu.openrouter.ai/api/v1` | Use an OpenRouter Business or Enterprise key in `OPENROUTER_API_KEY`. The endpoint ignores custom base URLs and local credentials. |
| `local` (alias `loopback`) | HTTP(S) on 127.0.0.1 or [::1] | Set `LUKAS_LOCAL_BASE_URL=http://127.0.0.1:11434/v1` or the corresponding IPv6 URL. Use a dedicated `LUKAS_LOCAL_API_KEY` only if required. |

The existing `restricted` profile still requires an explicit rule for each category. Preserve `LUKAS_ROUTE_POLICY` when switching modes. Review wildcard entries first since only restricted requires explicit categories. Invalid mode names block inference.

## Rollout

1. Save current settings. Use a separate test environment. Select a model served by the new endpoint. Both European and local models use the OpenAI-compatible adapter named `local`. Use `local:vendor/model` for the regional catalogue or e.g. `local:qwen3:14b` for an installed model. Review existing dashboard slots, environment overrides, Enterprise allowlists, voice and fallback models. Incompatible selections can fail. The catalogue can select automatically where no override exists.
2. Restart and check the mode and provider in Settings → Models. The API also returns `inferenceMode` from authenticated GET /api/lukas/modelle. A configured endpoint or model listing does not prove availability for inference. Account validation and OAuth use OpenRouter's global account API in European mode. Use a server secret to avoid interactive login.
3. For an allowlist, pin each permitted pair using the exact endpoint URL. Example for one category only, replacing the example model ID before use.

```json
{"chat":[["local:vendor/model","https://eu.openrouter.ai/api/v1"]]}
```

4. Verify offline from artifacts/api-server using `node scripts/check-model-routing.mjs`, `node scripts/check-model-selection.mjs` and `node scripts/check-ai-credentials.mjs`. Require a separate budget decision before any provider smoke test. Roll back by restoring the previous configuration and restarting every process.

## Boundaries

[OpenRouter Europe](https://openrouter.ai/docs/guides/features/in-region-routing) covers the EU/EEA, UK and Switzerland. Check provider contracts and any customer-managed deployments. Account metadata has separate rules. A loopback server must itself run offline models without upstream forwarding. On Railway, loopback means the same container.

Direct providers subject to the shared route policy (including voice, public OpenAI calls and embeddings) can become unavailable. No automatic translation to another API takes place. Tools, standalone browser demos, integrations, telephony transport, logs, backups and storage require separate controls. For a disconnected installation enforce outbound network restrictions as well.
