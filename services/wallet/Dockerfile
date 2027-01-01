FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/lib ./lib
COPY --from=build /app/artifacts/api-server ./artifacts/api-server
COPY --from=build /app/services/wallet ./services/wallet
RUN mkdir /run/wallet-api /run/wallet-owner && chown 10001:10001 /run/wallet-api /run/wallet-owner
USER 10001:10001
CMD ["node","--import","tsx","services/wallet/start.mts"]
