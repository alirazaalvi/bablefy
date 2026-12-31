FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global bun@1.3.5
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN BABLEFY_BUILD_TARGET=node bun run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/LICENSE /app/NOTICE /app/THIRD_PARTY_NOTICES.txt ./
COPY --from=build --chown=node:node /app/docs/releasing ./docs/releasing
COPY --from=build --chown=node:node /app/src/server/config/installation.ts ./src/server/config/installation.ts
COPY --from=build --chown=node:node /app/src/server/cron/dispatch.ts ./src/server/cron/dispatch.ts
COPY --from=build --chown=node:node /app/scripts/self-host ./scripts/self-host
COPY --from=build --chown=node:node /app/scripts/migrate.sh ./scripts/migrate.sh
COPY --from=build --chown=node:node /app/drizzle ./drizzle
USER node
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "scripts/self-host/start.mjs"]
