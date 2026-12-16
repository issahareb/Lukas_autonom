#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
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
# Runs inside the image (plain sh, also busybox): system + certifi bundles,
# and every Java keystore so Maven/Gradle tests trust the proxy too.
cat > "$KONTEXT/ca-einbauen.sh" <<'SH'
CA=/usr/local/share/ca-certificates/swe-proxy-ca.crt
SYS=/etc/ssl/certs/ca-certificates.crt
T=/tmp/swe-ca; mkdir -p /etc/ssl/certs "$T"
if [ -f "$SYS" ]; then cp "$SYS" "$T/vorher.crt"; else : > "$T/vorher.crt"; fi
for f in "$SYS" $(find / -xdev -name cacert.pem -path '*certifi*' 2>/dev/null); do
  cat "$CA" >> "$f"
done
# keytool imports only the first certificate of a bundle: split it and import
# each one the image does not trust yet (normally just the proxy CAs).
KT=$(command -v keytool 2>/dev/null || find / -xdev -name keytool -type f 2>/dev/null | head -n 1)
if [ -n "$KT" ]; then
  awk -v d="$T" '/BEGIN CERT/{n++} n{print > (d "/teil-" n ".pem")}' "$CA"
  for ks in $(find / -xdev -name cacerts -type f -size +10k 2>/dev/null); do
    i=0
    for p in "$T"/teil-*.pem; do
      i=$((i+1))
      grep -qF "$(sed -n 2p "$p")" "$T/vorher.crt" && continue
      "$KT" -importcert -noprompt -alias "swe-proxy-ca-$i" -file "$p" -keystore "$ks" -storepass changeit >/dev/null 2>&1 || true
    done
  done
fi
rm -rf "$T"
exit 0
SH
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
COPY swe-proxy-ca.crt ca-einbauen.sh /usr/local/share/ca-certificates/
RUN sh /usr/local/share/ca-certificates/ca-einbauen.sh
ENV REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/swe-proxy-ca.crt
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
