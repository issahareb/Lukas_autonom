# Three-pass evidence handoff

The historical adaptive and fixed-effort runs are excluded. Freeze one commit,
the two pinned lists, model, image set and grader policy before any new run.
Use the [guarded procedure](../../artifacts/api-server/bench/swe/claw/README.md)
only with explicit funding approval. Give each split a fresh run ID, fresh
work directory, empty memory, separate receipts and its own plan digest.
Record concurrency, CPU, evaluator network rules and all interruptions.
Retain first verdicts, including failures. Document any subsequent regrade
separately. Never replace a failed attempt with a more successful one.

After each split, retain the private pilot snapshot and its digest on separate
storage. Preserve patches, transcripts, logs and receipts. Check the restored
copy before removing the runner. Use trusted, immutable archives only.
From a matching checkout and Python 3.11+ on Linux, supply six independently
retained SHA-256 values in pass order. No network or provider is involved.

    python3 -I -B scripts/claw-series/report.py \
      --archive v1.zip "$V1" --archive m1.zip "$M1" \
      --archive v2.zip "$V2" --archive m2.zip "$M2" \
      --archive v3.zip "$V3" --archive m3.zip "$M3" > candidate.json

Only use output from a successful exit. The tool checks the inventory, task
identities, adapter, task plans, verdicts and protocol. It emits a limited
candidate with IDs, outcomes and hashes. Review it before publication. Null
patch hashes indicate missing original files. Use the submission digest to
locate retained evidence. Publish only cleared material. Give a reviewer
controlled read access to private originals where permitted.

A recount cannot establish provenance, independent execution, provider
billing or equal host conditions. Compare recorded host policies manually.
For independent repetition give the reviewer the frozen source and protocol
before disclosing scores. They should control execution and publish their
own result using the [review record](../../docs/benchmarks/REVIEW-RECORD.md).
No run, publication or independent review is claimed here.
