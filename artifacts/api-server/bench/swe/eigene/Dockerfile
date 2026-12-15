# Image for Lukas' own SWE tasks: Python + git + pytest. The task container
# runs with --network none; the agent loop calls the model from the host.
#   docker build -t lukas-aufgabe:py bench/swe/eigene
# Behind a TLS proxy: add --network host --build-arg HTTPS_PROXY=...
# and put the proxy CA next to this file as ca.crt (otherwise an empty ca.crt is fine).
ARG BASIS=python:3.12-slim
FROM ${BASIS}
ARG HTTP_PROXY
ARG HTTPS_PROXY
RUN --mount=type=bind,source=.,target=/build if [ -s /build/ca.crt ]; then \
      cp /build/ca.crt /usr/local/share/ca-certificates/proxy.crt; \
      update-ca-certificates >/dev/null 2>&1; \
      export PIP_CERT=/usr/local/share/ca-certificates/proxy.crt; \
      sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/*.sources; \
    fi \
 && apt-get update -qq && apt-get install -y -qq --no-install-recommends git >/dev/null && rm -rf /var/lib/apt/lists/* \
 && pip install -q pytest
