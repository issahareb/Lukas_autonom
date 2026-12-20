# Build from the parent report directory. Only the offline checks enter this image.
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
WORKDIR /report
COPY --chown=65534:65534 verify.py results.csv summary.json ./
WORKDIR /report/reproduction
COPY --chown=65534:65534 reproduction/audit ./audit
COPY --chown=65534:65534 reproduction/config.json reproduction/lukas_harbor.py reproduction/usage.csv reproduction/verify_usage.py reproduction/run.sh ./
USER 65534:65534
ENTRYPOINT ["/bin/sh", "run.sh"]
