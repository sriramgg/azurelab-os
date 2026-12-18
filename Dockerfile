FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
COPY tests ./tests
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
COPY --from=build /app/dist ./dist
COPY server/server.mjs ./server/
RUN mkdir -p /data /windows && chown node:node /data /windows
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok ? 0 : 1),()=>process.exit(1))"
CMD ["node","server/server.mjs"]
