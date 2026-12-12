FROM scratch AS npmstore
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
RUN --mount=type=bind,from=npmstore,target=/tmp/cache,rw npm ci --ignore-scripts --cache /tmp/cache --prefer-offline --fetch-retries=1 --include=dev --no-audit --no-fund
COPY services/enterprise ./services/enterprise
COPY docs/pr38-verification.md docs/prompting-optimierung.md ./docs/
RUN node artifacts/api-server/build-enterprise.mjs
ENV NODE_ENV=production
RUN chmod -R a+rX /app/services /app/lib /app/artifacts /app/docs /app/scripts /app/package*.json /app/tsconfig*.json /app/.npmrc
ARG BUILD_REVISION
ENV BUILD_REVISION=$BUILD_REVISION
LABEL org.opencontainers.image.revision=$BUILD_REVISION
USER node
CMD ["sh","-c","node services/enterprise/provision.mjs && exec node services/enterprise/server.mjs"]
