# syntax=docker/dockerfile:1

# ── Этап 1: сборка клиента (Vite) ──────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Этап 2: production-рантайм (Express + Socket.IO + раздача dist) ────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3001 \
    DATA_DIR=/app/data

# Только production-зависимости (express, socket.io, …); devDependencies не нужны.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Серверу нужны server/, shared/ и собранный клиент dist/ (package.json — для версии в /api/health).
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist

# Каталог данных для store.json: создаём заранее и отдаём непривилегированному пользователю node.
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 3001
# Точка монтирования постоянного тома (docker run -v amperia-data:/app/data).
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/src/index.js"]
