FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DB_PATH=/app/data/dexing.db \
    TZ=Asia/Shanghai

COPY package.json ./
COPY server ./server
COPY public ./public

RUN mkdir -p /app/data/uploads && chown -R node:node /app
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "require('http').get('http://127.0.0.1:8080/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "--experimental-sqlite", "server/index.js"]
