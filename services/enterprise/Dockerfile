FROM node:22-bookworm-slim
WORKDIR /app
ARG LUKAS_VIDEO=system
ARG SOURCE_COMMIT
ARG LUKAS_SOURCE_URL
ARG LUKAS_REQUIRE_PINNED_SOURCE
ARG RAILWAY_GIT_COMMIT_SHA
ARG RAILWAY_GIT_REPO_OWNER
ARG RAILWAY_GIT_REPO_NAME
COPY scripts/system-video.sh /tmp/system-video.sh
RUN sh /tmp/system-video.sh "$LUKAS_VIDEO" ca-certificates && rm /tmp/system-video.sh
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./
COPY services/browser/package*.json services/browser/LICENSE services/browser/NOTICE ./services/browser/
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY services/enterprise ./services/enterprise
COPY docs/pr38-verification.md docs/prompt-optimization.md ./docs/
RUN npm ci --include=dev --no-audit --no-fund
RUN node services/enterprise/build.mjs
ENV NODE_ENV=production
CMD ["sh","-c","npm run db:deploy && exec node services/enterprise/supervisor.mjs"]
