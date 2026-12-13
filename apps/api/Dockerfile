FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
RUN npm ci --workspace akeela-api --include-workspace-root=false
COPY apps/api/tsconfig*.json apps/api/nest-cli.json ./apps/api/
COPY apps/api/src ./apps/api/src
RUN npm run build

FROM node:24-bookworm-slim AS production-dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
RUN npm ci --omit=dev --workspace akeela-api --include-workspace-root=false

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV TZ=Africa/Cairo
ENV IMAGE_STORAGE_PATH=/app/storage/images
ENV MALLOC_ARENA_MAX=2
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY apps/api/assets ./apps/api/assets
COPY package.json ./
COPY apps/api/package.json ./apps/api/package.json
RUN mkdir -p /app/storage/images && chown -R node:node /app/storage
WORKDIR /app/apps/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS --max-time 3 http://127.0.0.1:3000/api/v1/health/live > /dev/null
CMD ["node", "dist/main.js"]
