FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    DATABASE_PATH=/data/project-omega.db \
    ENABLE_PYTHON_TOOL=true

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

RUN mkdir -p /data \
    && chown node:node /data \
    && chown -R node:node /app

USER node

EXPOSE 3000
CMD ["npm", "start"]
