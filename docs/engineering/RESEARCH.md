# Check sources in a Personal chat

Start a fresh private chat. Send a public question such as

```text
/research What did the EU change about USB-C charging rules for laptops?
Compare the official regulation with the consumer guidance. Give dates,
short quotations and the source of each claim. Flag any disagreement.
```

The German command is `/recherche`. The prefix needs a nonempty topic. Each
turn stands alone. To request another restricted search, repeat the command.
The command advises the model to compare original documents, dates and
conflicts. It offers only public web search and the two page readers, subject
to the existing restrictions. Discovery, saved memory tools, external MCP
tools and write actions are unavailable in that tool list. This feature
does not run in isolated workspaces or case studies.

**Use public material.** This is a regular model conversation. The normal
prompt, history, routing, provider costs, retention rules and policy apply.
Queries, URLs and request metadata can reach search services and websites.
A model may include context in its queries. A read-only tool selection does
not anonymize a session or make sensitive material safe to share.

## Read the source check

Expand **Source check** below the reply. The items follow link order and
show hostnames. Follow the links in the original answer to check authors,
dates, applicability and context yourself.

| Label | What happened in this turn |
| --- | --- |
| Page text read | The reader returned some page text from the cited URL. Only the returned excerpts are eligible for quote matching. |
| Structured data only | The fetch returned data such as JSON without page prose in the returned window. |
| Search result only | The search listed the URL. A snippet cannot verify a quotation. |
| No matching read this turn | No published reader result matched this exact URL. A redirect, different fragment or query, older conversation or a failed fetch can explain it. |

**Quote found in excerpt** means one contiguous match for that link, with
Unicode NFC and whitespace normalization. Letter case, numbers and punctuation
still matter. **Quote absent from excerpt** can mean that the author used a
different wording or the relevant section was outside the retrieved window.
The check does not join excerpts or use titles, tool descriptions, private
notes or quotes from a different page as substitutes. Two links on the same
host or identical quotes on different pages warrant an independence check.
Different domains do not establish independent reporting.

### Limits

- Use one URL and one short, double-quoted passage on the same line, for
  example `“A short passage from the source.” [Document](https://example.org/doc)`.
  Only one unambiguous quotation of 16 to 512 characters is compared.
  Multiple references, unsupported formatting, nested quotes or a short
  snippet can leave the quotation unchecked. Bare links ending in punctuation
  can point to different resources. Prefer explicit Markdown links.
- This is a bounded text scan, not a Markdown parser, translation check,
  assessment of truth or measure of coverage. It considers at most 12 links
  in the first 128,000 UTF-16 code units, up to 96 observed addresses and
  192,000 units of text per turn. Individual slots hold at most 12 observations,
  with at most 15,000 units per excerpt. A partial check reports omissions.
- The diagnostic stores hosts, classifications and warning flags with the
  assistant message. It adds no copy of the full URL or page excerpt. The
  ordinary chat and work steps can still contain both. A reload shows the
  recorded comparison without fetching pages again.
- Regular Personal chat keeps its usual prompt and tool selection. A turn
  that uses these readers and returns links can also show the check.
  Unobserved tools, subagents and past turns cannot certify a match.

## Reproduce the local checks

From the repository root with workspace dependencies installed, run

```sh
node --import tsx artifacts/api-server/bench/regression/research-sources.mjs
npm test --workspace @workspace/lukas-ui -- src/components/source-review.test.tsx
```

With the [local PostgreSQL fixture](../../artifacts/api-server/bench/regression/postgres.mjs)
configured via `ADMIN_DATABASE_URL` on a disposable test instance, also run

```sh
node artifacts/api-server/bench/regression/research-chat.mjs
```

The fixture creates and drops its own database and uses local browser and
model stand-ins. It checks permitted tools, two distinct page excerpts, an
unopened search hit, an ordinary conversation and the persisted reply.
These are regression checks. They do not measure real-world research quality.
