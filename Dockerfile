FROM node:22.22.2-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY src ./src
USER node
ENV HOST=0.0.0.0 PORT=8080 SENTINEL_DATA_DIR=/data
EXPOSE 8080
CMD ["node", "src/server.mjs"]
