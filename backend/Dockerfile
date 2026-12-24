# Build context: repository root (npm workspaces share one lockfile).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci -w backend --include-workspace-root=false
COPY backend backend
RUN npx -w backend prisma generate && npm run build -w backend

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# Dev dependencies are kept: the Prisma CLI runs migrations on start and tsx runs
# the one-off Super Admin bootstrap script (`docker compose exec api ...`).
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/backend backend
WORKDIR /app/backend
# The storage volume takes its owner from this folder, so uploads work without root.
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
EXPOSE 4000
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/prisma/seed.js && node dist/src/server.js"]
