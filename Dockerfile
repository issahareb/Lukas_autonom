# Lukas — a container for API, dashboard and widget.
#
#   docker compose up -d (with Postgres, see docker-compose.yml)
#   curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
#
# At first startup Lukas creates missing LUKAS_API_TOKEN and LUKAS_TRESOR_SCHLUESSEL
# values in /daten/geheimnisse.json. Persist the data volume.
# DATABASE_URL — AI providers and models are then selected in the dashboard.

FROM node:22-bookworm-slim AS build
ARG VITE_PRIVATE_STUDIO=0
ARG SOURCE_COMMIT
ARG LUKAS_SOURCE_URL
ARG LUKAS_REQUIRE_PINNED_SOURCE
ARG RAILWAY_GIT_COMMIT_SHA
ARG RAILWAY_GIT_REPO_OWNER
ARG RAILWAY_GIT_REPO_NAME
WORKDIR /app
COPY . .
RUN npm ci --include=dev --no-audit --no-fund \
 && npm run build --workspace=@workspace/api-server --workspace=@workspace/lukas-ui \
 && npm cache clean --force

FROM node:22-bookworm-slim
ARG LUKAS_VIDEO=system
COPY scripts/system-video.sh /tmp/system-video.sh
RUN sh /tmp/system-video.sh "$LUKAS_VIDEO" ca-certificates git tini \
 && rm /tmp/system-video.sh \
 && mkdir -p /daten && chown node:node /daten
WORKDIR /app
COPY --from=build --chown=node:node /app /app
RUN test -s /app/artifacts/lukas-ui/dist/public/licenses.txt \
 && test ! -e /app/node_modules/ffmpeg-static \
 && if [ "$LUKAS_VIDEO" = system ]; then \
      NODE_ENV=production LOG_LEVEL=silent LUKAS_TEST_VIDEO=1 node --import tsx --test scripts/video.test.mjs; \
    fi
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
