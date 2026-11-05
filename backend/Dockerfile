FROM node:20-bookworm-slim
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
RUN npx prisma generate
COPY . .
RUN mkdir -p uploads && chown -R node:node /app
# Sem USER: o docker-entrypoint.sh começa como root só para acertar o dono do disco e já troca para node.
EXPOSE 3333
CMD ["sh", "docker-entrypoint.sh"]
