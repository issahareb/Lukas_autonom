# Lukas — a container for API, dashboard and widget.
#
#   docker compose up -d (with Postgres, see docker-compose.yml)
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
# At first startup Lukas creates missing LUKAS_API_TOKEN and LUKAS_TRESOR_SCHLUESSEL
# values in /daten/geheimnisse.json. Persist the data volume.
# DATABASE_URL — AI providers and models are then selected in the dashboard.

FROM node:22-bookworm-slim AS build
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
COPY --from=build --chown=node:node /app /app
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
