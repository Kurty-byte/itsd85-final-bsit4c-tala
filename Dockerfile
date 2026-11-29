# Tala backend image. Build context is the repo root: docker build -t tala-backend .
# Single Node process (ticker and WebSocket hub are in-process): never run more than one replica.

FROM node:22-slim AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

FROM node:22-slim AS runtime
ENV NODE_ENV=production
# pg_dump/pg_restore must match the postgres:17 server, and Debian ships an older client: use the PGDG repo.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && . /etc/os-release \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && apt-get purge -y curl && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY backend/migrations ./migrations
# Bind-mounted from ./backups by compose; owned by node so a fresh named mount stays writable.
RUN mkdir -p /app/backups && chown node:node /app/backups
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Migrations are idempotent and take an advisory lock, so applying them on every start is safe.
# When migrations are pending on existing data, migrate.js first writes a pre-migration backup and refuses to migrate if it fails.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/server.js"]
