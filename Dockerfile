# Stage 1: Build Frontend SPA (Vite + React)
FROM node:22-alpine AS frontend-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY index.html postcss.config.js tailwind.config.js vite.config.js ./
COPY public ./public
COPY src ./src
ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN npm run build

# Stage 2: Build Backend, WebSocket Gateway & MCP Server (TypeScript)
FROM node:22-alpine AS backend-builder
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

# Stage 3: Minimal Production Runtime (Node 22 native SQLite WAL)
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATABASE_PATH=/app/data/drawdb-platform.sqlite \
    STATIC_DIST_PATH=/app/dist

COPY --chown=node:node --from=frontend-builder /app/dist ./dist
COPY --chown=node:node --from=backend-builder /app/backend/package.json ./backend/package.json
COPY --chown=node:node --from=backend-builder /app/backend/node_modules ./backend/node_modules
COPY --chown=node:node --from=backend-builder /app/backend/dist ./backend/dist

RUN mkdir -p /app/data && chown node:node /app /app/data
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health || exit 1

WORKDIR /app/backend
CMD ["node", "--no-warnings", "dist/main.js"]
