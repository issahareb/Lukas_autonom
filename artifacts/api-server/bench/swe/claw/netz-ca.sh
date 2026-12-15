#!/usr/bin/env bash
# Lets SWE-bench eval containers reach the internet through a TLS-intercepting
# proxy (as in this cloud environment): appends the proxy CA to the system and
# certifi trust stores of each instance image and re-tags it under the same
# names. Nothing else in the image changes.
#
# Why: some PASS_TO_PASS tests fetch external pages (sphinx linkcheck ->
# google.com, latex images). Without trusted TLS they fail even for the gold
# patch. The official harness runs them with normal internet access.
# Lukas' own task container still runs with --network none (see lukas.py).
#
#   bash netz-ca.sh instances.txt [ca-file]   (default: $SSL_CERT_FILE or /root/.ccr/ca-bundle.crt)
set -uo pipefail
DATEI="${1:?instance file}"
CA="${2:-${NETZ_CA:-/root/.ccr/ca-bundle.crt}}"
[ -s "$CA" ] || { echo "CA-Datei fehlt: $CA"; exit 1; }
KONTEXT="$(mktemp -d)"
trap 'rm -rf "$KONTEXT"' EXIT
cp "$CA" "$KONTEXT/swe-proxy-ca.crt"
ok=0; fehler=0
while read -r id; do
  [ -z "$id" ] && continue
  lokal="sweb.eval.x86_64.$id:latest"
  hub="swebench/sweb.eval.x86_64.${id//__/_1776_}:latest"
  if [ "$(docker image inspect -f '{{index .Config.Labels "lukas.netz-ca"}}' "$lokal" 2>/dev/null)" = "1" ]; then
    echo "schon mit CA $id"; ok=$((ok+1)); continue
  fi
  cat > "$KONTEXT/Dockerfile" <<EOF
FROM $lokal
COPY swe-proxy-ca.crt /usr/local/share/ca-certificates/swe-proxy-ca.crt
RUN for f in /etc/ssl/certs/ca-certificates.crt \$(find / -xdev -name cacert.pem -path '*certifi*' 2>/dev/null); do \
      cat /usr/local/share/ca-certificates/swe-proxy-ca.crt >> "\$f"; done
ENV REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
LABEL lukas.netz-ca=1
EOF
  if docker build -q --network none -t "$lokal" -t "$hub" "$KONTEXT" >/dev/null; then
    echo "CA ergaenzt $id"; ok=$((ok+1))
  else
    echo "FEHLER $id"; fehler=$((fehler+1))
  fi
done < "$DATEI"
echo "fertig: $ok ok, $fehler Fehler"
[ "$fehler" = 0 ]
