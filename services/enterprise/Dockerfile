FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY services/enterprise ./services/enterprise
COPY docs/pr38-verification.md docs/prompting-optimierung.md ./docs/
RUN npm ci --include=dev --no-audit --no-fund
RUN node services/enterprise/build.mjs
ENV NODE_ENV=production
CMD ["sh","-c","npm run db:deploy && node services/enterprise/smoke.mjs && exec node services/enterprise/supervisor.mjs"]
