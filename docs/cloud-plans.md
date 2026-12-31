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
| Models, computer and searches, at most | 10.60 USD, 9.94 € | 17.00 USD, 15.94 € |
| Reserve for short answers, at most | 1.00 USD, 0.94 € | 1.00 USD, 0.94 € |
| Remains at full use | 3.40 € | 11.68 € |
| Remains at full use, paid yearly (199.99 € and 399.99 €) | 1.02 € a month | 6.93 € a month |
| The same without the Small Business Program, monthly and yearly | 0.88 € and **−1.08 €** | 6.64 € and 2.73 € |

**Do not sell Pro yearly before Apple has confirmed the Small Business Program.** Without it, a yearly Pro that is
used to the limit costs more than it brings in.

The server, the domain, the mail provider and the Free plan have to be paid from what remains. Free tokens
and credit from a provider are not in this table: the plans must pay for themselves without them.

## How a month is divided

A paid plan has one month and no locks by the hour or the week. The month starts with the first question.
It is an amount of money, not a number of messages, so when a model gets more expensive the month holds fewer
answers and costs the same.

| | Pro | Max |
| --- | --- | --- |
| Demanding work: strong models and the computer | 7.00 USD | 11.35 USD |
| Kept for the small model | 2.10 USD | 3.15 USD |
| Web searches | 300, 1.50 USD | 500, 2.50 USD |

- **Demanding work cannot take the rest.** When its part is used up, the small model answers and thinks longer.
  It may use everything that is left, also what the searches did not need.
- **After all of it** come short answers without the web, from the reserve. Half of it is there at once, the
  rest returns evenly until the month is over. If that is gone too, Lukas says when it goes on.
- **Warnings** come once at 50 and once at 80 percent, with the day the rest will last to at this pace. From 80
  percent on, the strongest model works only after a yes. No answer within two minutes is a no.
- Before a premium model starts, the app says about how much of the month it will take.

The ceiling holds in the database. As long as there is plenty, a call takes what it is expected to cost and is
corrected afterwards. Once everything that can run at the same time could together go over the limit, a call
takes the most it can cost, and its answer may only be as long as that pays for. When the service goes down
during a call, the expected amount stays on the bill.

One payment is one month. Deleting the account and restoring the subscription, changing to the larger plan or
merging two accounts gives nobody a second one.

## Premium models

In Pro and Max, demanding tasks go to a premium model: Claude Opus 5.6, or GPT-6.3 Astra where only OpenAI
is connected. Such an answer costs between 4 and 33 US cents instead of 2, an estimate from list prices. With
less than 0.20 USD left for demanding work, the strongest normal model answers instead.

### Who does what

The small model prepares a demanding task and looks everything up, the strong one thinks, decides and writes. A
calculation with list prices, for an assumed number of rounds and page lengths, not a measurement:

| Task | Strong model alone | With helpers |
| --- | --- | --- |
| Research and an answer, Claude Opus 5.6 | 0.275 USD | 0.133 USD |
| The same with 20 lookups | 0.853 USD | 0.154 USD |
| Research and an answer, GPT-6.2 Sol | 0.137 USD | 0.071 USD |
| The same with 20 lookups | 0.426 USD | 0.085 USD |

The preparation itself costs about 0.4 US cents. When there is nothing to look up, it says so in one word and the
strong model starts right away.

## Work at fixed times

Jobs take their money from the month of the plan, at most 3 USD of it in Pro and 6 USD in Max. The most a plan
can cost therefore stays the same. A run costs about 0.4 US cents on the small model and about 1.5 with a web
search, both estimates. That is about 200 runs with a search a month in Pro, or six jobs every day. Demanding
tasks cost more, up to 33 US cents a run, and use the share up sooner. Jobs never touch the reserve.

## The computer

Railway bills a sandbox by use: 0.000926 USD per minute of a fully used processor and 0.000463 USD per GB and
minute of memory ([prices](https://docs.railway.com/pricing/plans)). The service reads both in the machine and
counts them against the part for demanding work. Twenty minutes with 1 GB and a third of a processor are about 1.5
US cents, a calculation from list prices. The three minutes before a machine is put away count as well. Railway
lists no price for kept disks; if that changes, it has to be added here.

## Invitations

An invitation gives somebody a paid plan for some days, 30 unless the owner says otherwise. It gets the part of
a month that its days are, but at least 35 percent, so that somebody can really try it. Seven days of Pro
therefore cost at most 4.06 USD with the reserve and 30 days at most 11.60 USD, usually far less. Whoever pays
afterwards starts a full month. At most 25 invitations can be open or in use at the same time.

Two settings make this an exact budget, for example for a group of testers. `LUKAS_CLOUD_INVITE_USD=20` gives every
new invitation 20 USD, also when its plan would hold less. `LUKAS_CLOUD_INVITES_USD=100` is what
all invitations of 31 days may cost together: five codes, and the sixth is refused. A code that nobody used gives its
amount back, a used one does not. The owner sees in the app what each invitation has cost.

## Phone calls

Phone calls belong to the paid plans, never to Free. The hosted Lukas cannot make calls yet: today they need
a Lukas on a server of one's own with its own phone number. Before the plans may offer them, a call has to
count against the limits, because a minute costs far more than a question: the voice model alone is 0.05 USD,
the line comes on top. Pro's 7.00 USD for demanding work would be used up after 140 minutes.

## Free

A day of 0.05 USD and a week of 0.15 USD, both counted from the first question. A question costs between 0.25 and 0.57 US cents on the
small hosted model, so this is about 26 to 60 questions a week. A free account costs at most 0.61 € a
month. Own servers cost nothing per question; for the limit of the person they count with a small
amount, so that nobody can occupy them alone.

A flood of new accounts is the real risk. `LUKAS_CLOUD_FREE_DAILY_USD` therefore limits what all free
accounts together may cost a day. Without a setting it is 0.50 USD, about 14 € a month. Keep it below a tenth
of what the paid plans bring in.

## Without an account

A guest has a number of questions, 10 is a good start, on the models and limits of Free. At 0.25 to 0.57 US
cents a question that is 2.5 to 5.7 US cents per device, once. All guests together may use half of the daily
amount of the free accounts, so people with an account never go short because of them.

Changing a limit means changing one line in `plans.ts`. Changing a price happens in App Store Connect,
not here.
