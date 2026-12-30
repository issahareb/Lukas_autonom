# Web search

How Lukas looks something up, what it costs, and how a person searches with Google themselves.

## The order

1. A page that is named in the question is read directly. That costs no search.
2. **Brave Search**, if `BRAVE_SEARCH_API_KEY` is set. One request, about 0.005 USD ([prices](https://brave.com/search/api/)).
3. The **search of OpenAI, then the one of Claude**, with the key Lukas thinks with anyway: about 0.01 USD per
   search plus tokens ([OpenAI](https://developers.openai.com/api/docs/pricing), [Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool)). It follows only when Brave is missing, refuses or
   brings hits about something else. `LUKAS_PROVIDER_SEARCH=off` switches it off.
4. The public pages of DuckDuckGo, and in the [browser](browser-without-vps.md) Bing, Google and DuckDuckGo. Free, but they often turn
   servers away. Captchas are never bypassed.

## What keeps it cheap

- Services are asked one after the other, never several on suspicion.
- Hits that hardly fit lead to **one** better search, not to more.
- The same search at the same moment within one turn is one request. Nothing is kept for later or for
  another conversation.
- Who refuses rests: ten minutes after 401, 402 or 403, and after 429 as long as the service asks for.
- A request that was sent and got no answer may have been billed. It is not sent again, and no second paid
  provider is asked on top.
- The same page with another tracking parameter counts as one hit.
- `LUKAS_SEARCH_HITS` (3 to 8, default 8) sets how many hits Lukas reads. Fewer are cheaper. Compare the
  answers before lowering it.

[Lukas with an account](../services/cloud/README.md) takes the fee from the account **before** a search is sent, under a lock. So the last cent
cannot be spent twice. If the service clearly refuses, the fee goes back. Without an answer it stays.

What comes from the web is foreign content. It cannot give orders, and an error is never reported as
"nothing found".

## Searching with Google by hand

**Search with Google** is in the plus menu of the dashboard and of the iPhone app. The text can be changed
first. Only after a tap does the own browser open Google, with this text and nothing else. Passwords, keys
and internal addresses are stopped before. Lukas does not learn what is found there. With
`LUKAS_MODEL_PRIVACY=local` or `restricted` it is switched off.

### Research with Google (optional, off)

On your own server the same window can also answer directly, with Gemini and Google Search:

```dotenv
LUKAS_GOOGLE_GROUNDING_ENABLED=true
GEMINI_API_KEY=…
# LUKAS_GOOGLE_GROUNDING_MODEL=gemini-3.5-flash-lite
```

Read this before you switch it on:

- [Google's terms](https://aistudio.google.com/docs/terms) allow the Gemini API only for professional or business use from 18, and in the
  EEA, Switzerland and the UK only in the paid tier. That is why Lukas with an account does not have it.
- The answer is shown with its sources and Google's search suggestions, in this window only. It is not
  saved, not logged and never given to Lukas or another model, because Google does not allow that.
  Google itself keeps question and answer for 30 days.
- Google decides how many searches one answer needs, and there is **no upper limit** to set. Beyond the
  free monthly amount it charges per search ([prices](https://aistudio.google.com/docs/pricing)). Lukas books only the tokens; the fee for the searches is
  only on Google's bill. With a hard spending account (`LUKAS_SPEND_ACCOUNT`) or a `LUKAS_ROUTE_POLICY` it therefore stays off.
- The iPhone app has only the way into the browser.

To switch it off again, remove `LUKAS_GOOGLE_GROUNDING_ENABLED` and restart.

## Checks

`check-web-search-paths.mjs`, `check-provider-search.mjs` and `check-google-research.mjs` in `artifacts/api-server/scripts`,
`services/cloud/cloud.test.mjs`, `google-search.test.tsx` and `GoogleTests.swift`. All of them use invented data and simulated
services. None of them proves how the real services answer or bill.
