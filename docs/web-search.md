# Web search

How Lukas looks something up, what it costs, and how a person searches with Google themselves.

## Nimble for all accounts

With `LUKAS_NIMBLE=on`, [sponsored research](nimble.md) takes priority for every web-enabled
account. Simple lookups use Search Lite. A simple cross-check can escalate automatically
to one Agent run if the completed search has weak evidence. Disputed or explicitly deep
questions go straight to an Agent. Only stable public references from approved paths can
be reused briefly across tasks. Live requests and explicit rechecks bypass that store.
Known pages go to Extract or a server-approved URL template. After a denial or service failure
the automatic fallbacks are public DuckDuckGo results and direct page reads. Paid search
providers remain out of the rotation while this mode is selected.

## Who searches when Nimble is off

A page that is named in the question is read directly. That costs no search. Otherwise Lukas picks the way that suits
this question best **right now**, not always the same one until it breaks:

| Way | Needs | Price | Good at |
| --- | --- | --- | --- |
| Brave Search | `BRAVE_SEARCH_API_KEY` | about 0.005 USD ([prices](https://brave.com/search/api/)) | news and videos, which have an index of their own, and quick questions |
| OpenAI, Claude | the key Lukas thinks with anyway | about 0.01 USD per search plus tokens ([OpenAI](https://developers.openai.com/api/docs/pricing), [Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool)) | places, opening hours, prices, anything that needs several pages |
| DuckDuckGo's public pages | nothing | free | quick questions; it often turns servers away |
| [Browser](browser-without-vps.md) of Lukas | the browser service | free | when the others do not help: Bing, Google, DuckDuckGo |

Four things count: how well a way suits the kind of question (general, news, places, prices, videos), how it did lately for
that kind, how long it takes, and what it costs. Whoever fails or brings hits that do not fit steps back and gets another
chance after a few hours. If the first way does not help, quality counts more than money for the next one. The experience
lives in the memory of the process, as numbers only: no question is kept for it. The rules are in `search-choice.ts`.

**Thorough**: for important or disputed questions, or when asked for, two ways search at the same time. What both found
comes first, and Lukas compares them and names contradictions.

Hits are meant for the person's country and language. The words tell it, `LUKAS_SEARCH_COUNTRY` (for example `AT`) settles it.
`LUKAS_PROVIDER_SEARCH=off` switches the searches of OpenAI and Claude off. Captchas are never bypassed.

## What keeps it cheap

- Services are asked one after the other. Only a thorough search asks two at once.
- At most two searches are paid for one question.
- The same search at the same moment within one turn is one request. Nothing is kept for later or for
  another conversation.
- Who refuses rests: ten minutes after 401, 402 or 403, and after 429 as long as the service asks for.
- A request that was sent and got no answer may have been billed. It is not sent again, and no second paid
  provider is asked on top.
- The same page with another tracking parameter counts as one hit.
- `LUKAS_SEARCH_HITS` (3 to 8, default 8) sets how many hits Lukas reads. Fewer are cheaper. Compare the
  answers before lowering it.

[Lukas with an account](../services/cloud/README.md) takes the fee from the account **before** a search is sent, under a lock. So the last cent
cannot be spent twice. If the service clearly refuses, the fee goes back. Without an answer it stays. OpenAI and Claude search only for paid plans, and not
for accounts with a key of their own.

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
