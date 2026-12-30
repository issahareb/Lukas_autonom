# Plans and prices of the hosted Lukas

This page shows how the limits in [`services/cloud/src/plans.ts`](../services/cloud/src/plans.ts) came
about, so that they can be calculated again when prices change. All figures are from 29 and 30 December 2026.

## What a question costs

In the week of 21 to 27 December 2026, the personal Lukas answered 62 dashboard questions with 233 model
calls. They cost 1.383 USD at list prices, 2.2 US cents per question. For the hosted Lukas, 0.3 web
searches per question at 5 USD per 1,000 are added. That part is an assumption. Together this is 2.35 US
cents, 2.20 euro cents at the ECB reference rate of that day (1 EUR = 1.0662 USD).

One person's week is a small sample. The service stores what each call costs, without the text, and
these numbers should replace the ones above as soon as there are enough of them.

## What remains of a price

App Store prices include VAT. Of the rest, Apple keeps 15 % in its Small Business Program and 30 %
without it: `price / 1.19 × 0.85`.

| | Pro | Max |
| --- | --- | --- |
| Price per month | 19.99 € | 39.99 € |
| After VAT and Apple | 14.28 € | 28.56 € |
| Session of 5 hours | 1.00 USD, about 42 questions | 1.80 USD, about 77 questions |
| Week | 3.00 USD, about 128 questions | 5.40 USD, about 230 questions |
| Models at full use, per month | 12.23 € | 22.01 € |
| Remains at full use | 2.05 € | 6.55 € |

A month has 4.345 weeks. A yearly price has to cover a fully used plan as well. For Max ten months do:
399.99 € leaves 23.81 € a month. For Pro they do not: 199.99 € would leave 11.90 € a month, less than the
12.23 € above. 209.99 € leaves 12.50 €. The server, the domain, the mail provider and the Free plan
have to be paid from what remains.

The limits are amounts of money, not numbers of messages. A short question takes little of the week, an
hour of coding takes much, and nobody has to count. The app shows only what is left in percent and when
the window starts again.

## Premium models

In Pro and Max, demanding tasks go to a premium model: Claude Opus 5.6, or GPT-6.3 Astra where only OpenAI
is connected. Such an answer costs between 4 and 33 US cents instead of 2, an estimate from list prices.
The windows above stay the ceiling, so nobody costs more because of it; the week just holds fewer
questions. With less than 0.20 USD left in a window, the strongest normal model answers instead.

## Work at fixed times

Jobs take their money from the week of the plan, at most 0.75 USD in Pro and 1.35 USD in Max within seven
days. The most a plan can cost therefore stays the same. A run costs about 0.4 US cents on the small model and
about 1.5 with a web search, both estimates. That is about 50 runs with a search a week in Pro, or seven jobs
every day. Demanding tasks cost more, up to 33 US cents a run, and use the share up sooner.

## The computer

Railway bills a sandbox by use: 0.000926 USD per minute of a fully used processor and 0.000463 USD per GB and
minute of memory ([prices](https://docs.railway.com/pricing/plans)). The service reads both in the machine and
counts them against the windows of the plan. Twenty minutes with 1 GB and a third of a processor are about 1.5
US cents, a calculation from list prices. The three minutes before a machine is put away count as well. Railway
lists no price for kept disks; if that changes, it has to be added here.

## Invitations

An invitation gives somebody a paid plan for a few days, 7 unless the owner says otherwise. It uses the
windows of that plan, and redeeming it starts them once. Seven days of Pro therefore cost at most one full
week, 3.00 USD, usually far less. At most 25 invitations can be open or in use at the same time.

## Phone calls

Phone calls belong to the paid plans, never to Free. The hosted Lukas cannot make calls yet: today they need
a Lukas on a server of one's own with its own phone number. Before the plans may offer them, a call has to
count against the limits, because a minute costs far more than a question: the voice model alone is 0.05 USD,
the line comes on top. Pro's week of 3.00 USD would be used up after 60 minutes without a single question.

## Free

A day of 0.05 USD and a week of 0.15 USD, both counted from the first question. A question costs between 0.25 and 0.57 US cents on the
small hosted model, so this is about 26 to 60 questions a week. A free account costs at most 0.61 € a
month. Own servers cost nothing per question; for the limit of the person they count with a small
amount, so that nobody can occupy them alone.

A flood of new accounts is the real risk. `LUKAS_CLOUD_FREE_DAILY_USD` therefore limits what all free
accounts together may cost a day.

## Without an account

A guest has a number of questions, 10 is a good start, on the models and limits of Free. At 0.25 to 0.57 US
cents a question that is 2.5 to 5.7 US cents per device, once. All guests together may use half of the daily
amount of the free accounts, so people with an account never go short because of them.

Changing a limit means changing one line in `plans.ts`. Changing a price happens in App Store Connect,
not here.
