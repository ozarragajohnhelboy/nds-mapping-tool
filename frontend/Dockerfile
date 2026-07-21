# ── Stage 1: build the React app ────────────────────────────────────
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
RUN npm run build

# ── Stage 2: serve with unprivileged nginx (also proxies /api) ──────
# nginxinc image runs as uid 101 and listens on 8080 — satisfies DS002.
FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

# Explicit USER so Dockerfile scanners (Trivy DS002) see non-root.
USER nginx

EXPOSE 8080
