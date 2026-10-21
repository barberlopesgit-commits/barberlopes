# Produção: gera o site (npm run build) e entrega pelo Caddy, que também faz o HTTPS e repassa /api ao back-end.
FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Site e API no mesmo domínio: o front chama /api no próprio endereço.
ENV VITE_API_URL=/api VITE_USE_MOCK=false
RUN npm run build

FROM caddy:2-alpine
# O Caddyfile (deploy/Caddyfile) é montado pelo docker-compose.prod.yml.
COPY --from=build /app/dist /srv
