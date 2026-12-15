FROM node:22-bookworm-slim

# OpenSSL dibutuhkan oleh Prisma Client saat runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Salin shared contracts & manifest backend
COPY shared ./shared
COPY backend/package*.json ./backend/
COPY backend/tsconfig.json ./backend/
COPY backend/prisma ./backend/prisma

# Install dependencies & generate Prisma Client
RUN npm --prefix backend ci && npx --prefix backend prisma generate

# Salin source code backend & build TypeScript -> backend/dist/backend/src/index.js
COPY backend/src ./backend/src
RUN npm --prefix backend run build \
    && mkdir -p /app/backend/logs \
    && chmod -R 777 /app /tmp

# Konfigurasi default Hugging Face Space (port wajib 7860, Node-only tanpa Ollama lokal)
ENV NODE_ENV=production \
    PORT=7860 \
    HOST=0.0.0.0 \
    OLLAMA_ENABLED=false \
    OLLAMA_BASE_URL=https://kinksipak-campusflow-api.hf.space \
    OLLAMA_MODEL=campusflow-coach \
    OLLAMA_TIMEOUT_MS=120000

EXPOSE 7860

CMD ["npm", "--prefix", "backend", "run", "start:prod"]
