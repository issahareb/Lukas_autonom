# Plans and prices of the hosted Lukas

This page shows how the limits in [`services/cloud/src/plans.ts`](../services/cloud/src/plans.ts) came
about, so that they can be calculated again when prices change. All figures are from 29 December 2026.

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
| Price per month | 14.99 € | 39.99 € |
| After VAT and Apple | 10.71 € | 28.56 € |
| Session of 5 hours | 0.70 USD, about 30 questions | 1.80 USD, about 77 questions |
| Week | 2.10 USD, about 89 questions | 5.40 USD, about 230 questions |
| Models at full use, per month | 8.56 € | 22.01 € |
| Remains at full use | 2.15 € | 6.55 € |

A month has 4.345 weeks. The yearly price is ten months: 149.99 € leaves 8.93 € a month, 399.99 € leaves
23.81 €. Both still cover a fully used plan. The server, the domain, the mail provider and the Free plan
have to be paid from what remains.

The limits are amounts of money, not numbers of messages. A short question takes little of the week, an
hour of coding takes much, and nobody has to count. The app shows only what is left in percent and when
the window starts again.

## Phone calls

Phone calls belong to the paid plans, never to Free. The hosted Lukas cannot make calls yet: today they need
a Lukas on a server of one's own with its own phone number. Before the plans may offer them, a call has to
count against the limits, because a minute costs far more than a question: the voice model alone is 0.05 USD,
the line comes on top. Pro's week of 2.10 USD would be used up after 42 minutes without a single question.

## Free

A session of 0.05 USD and a week of 0.15 USD. A question costs between 0.25 and 0.57 US cents on the
small hosted model, so this is about 26 to 60 questions a week. A free account costs at most 0.61 € a
month. Own servers cost nothing per question; for the limit of the person they count with a small
amount, so that nobody can occupy them alone.

A flood of new accounts is the real risk. `LUKAS_CLOUD_FREE_DAILY_USD` therefore limits what all free
accounts together may cost a day.

Changing a limit means changing one line in `plans.ts`. Changing a price happens in App Store Connect,
not here.
