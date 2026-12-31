# Three independent installations

[Deutsch](README.de.md) · [Task material](../../docs/evaluation/USER-STUDY.md) ·
[Separate cost and quality comparison](../../docs/engineering/BUSINESS-PILOT.md)

Recruit three consenting people outside the project. Give each a clean host
and the same frozen revision, install guide, model policy and proposed price.
They install themselves. Record assistance even when it comes from the author.
Use separate synthetic data and a local model. Disable live connectors.
Record revision, configuration, local calendar zone, agreed price and deletion
date privately. Abort on any unintended external action or unexpected charges.

Generate one diary before day one. Replace the sample date with the agreed
start and keep the original roster. Give each site only its own rows. Record
independent daily use for four weeks. For a separate multi-month cohort use
--days 90 on both commands. Use Python 3.11+ and store files outside Git.

    python3 scripts/field-pilot/days.py 2027-01-15 > /private/diary.csv
    python3 scripts/field-pilot/days.py 2027-01-15 --read /private/diary.csv

Use alone, assisted or failed for installation on day one. Usage is active,
idle or unavailable. Count attempted tasks, accepted first time, corrected
before acceptance, minutes unavailable and unauthorized effects. Enter five
integers including observed zeros. For an unknown day leave the entire row
after the date empty. On the final day ask whether they would pay the agreed
price (yes, no, unsure or blank). Do not ask them to subscribe.

Preserve failed installations and missing days. Do not copy prompts, names,
account IDs, transcripts, screenshots or keys into the diary. Reconcile incident
minutes with external monitoring privately. Exit 1 signals missing observations
or a stop. Report the full denominator and voluntary use, including dropouts.
Self-reports cannot establish paid conversion, independent identity or uptime.
