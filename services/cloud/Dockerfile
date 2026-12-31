FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg && rm -rf /var/lib/apt/lists/*
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./
COPY services/browser/package*.json services/browser/LICENSE services/browser/NOTICE ./services/browser/
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY services/cloud ./services/cloud
RUN npm ci --include=dev --no-audit --no-fund
RUN node services/cloud/build.mjs
ENV NODE_ENV=production
USER node
CMD ["node", "services/cloud/dist/server.mjs"]
