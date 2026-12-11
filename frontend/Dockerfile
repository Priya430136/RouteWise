# Stage 1: Build React + TypeScript + Vite static bundle
FROM node:22-alpine AS builder

WORKDIR /app

ARG VITE_API_BASE_URL=/api/v1
ARG VITE_MAP_TILE_URL=https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}
ARG VITE_MAP_TILE_ATTRIBUTION="Tiles &copy; Esri &mdash; Source: Esri, TomTom, Garmin, USGS, NOAA"

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_MAP_TILE_URL=${VITE_MAP_TILE_URL} \
    VITE_MAP_TILE_ATTRIBUTION=${VITE_MAP_TILE_ATTRIBUTION}

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY index.html tsconfig.json vite.config.ts ./
COPY frontend ./frontend
COPY shared ./shared
COPY src ./src
COPY public ./public

RUN npm run build

# Stage 2: Serve SPA & reverse-proxy /api/ to Django backend via Nginx
FROM nginx:1.27-alpine AS runtime

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1
