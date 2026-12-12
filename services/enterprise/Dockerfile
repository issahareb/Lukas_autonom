FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY services/enterprise ./services/enterprise
COPY docs/pr38-verification.md docs/prompting-optimierung.md ./docs/
RUN npm ci --include=dev --no-audit --no-fund
RUN node artifacts/api-server/build-enterprise.mjs
ENV NODE_ENV=production
USER node
CMD ["sh","-c","node services/enterprise/provision.mjs && exec node services/enterprise/server.mjs"]
