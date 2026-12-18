# Lukas — ein Container für API, Dashboard und Widget.
#
#   docker compose up -d        (mit Postgres, siehe docker-compose.yml)
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
# Geheimnisse: Fehlen LUKAS_API_TOKEN / LUKAS_TRESOR_SCHLUESSEL, erzeugt Lukas
# sie beim ersten Start in /daten/geheimnisse.json (Volume!). Nötig ist nur
# DATABASE_URL — KI-Anbieter und Modelle wählt man danach im Dashboard.

FROM node:22-bookworm-slim AS bau
WORKDIR /app
COPY . .
RUN npm ci --include=dev --no-audit --no-fund \
 && npm run build --workspace=@workspace/api-server --workspace=@workspace/lukas-ui \
 && npm cache clean --force

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /daten && chown node:node /daten
WORKDIR /app
COPY --from=bau --chown=node:node /app /app
ENV NODE_ENV=production \
    PORT=8080
USER node
# Storage belongs to the host. Compose mounts the named volume, while Railway
# provides credentials separately and rejects a Dockerfile VOLUME directive.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/bin/sh", "/app/scripts/container-entrypoint.sh"]
CMD ["npm", "run", "start:deploy"]
