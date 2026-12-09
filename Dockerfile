# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

# Copy package manifests first for layer caching
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and build Next.js standalone bundle
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

RUN apk add --no-cache tzdata

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    HOSTNAME=0.0.0.0 \
    TZ=Asia/Bangkok \
    DATA_DIR=/app/data

# Copy standalone server, static chunks, public assets (fonts + pdf.worker.min.mjs), and backup CLI
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/scripts/backup-cli.mjs ./scripts/backup-cli.mjs

# Prepare writable data directories for SQLite WAL DB, encrypted uploads, and snapshots
RUN mkdir -p /app/data/db /app/data/uploads /app/data/backups \
    && chown -R node:node /app/data

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# src/instrumentation.ts runs SQLite WAL migrations and idempotent 4-role user seeding on startup
CMD ["node", "server.js"]
