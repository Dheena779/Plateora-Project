FROM node:26.5.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html vite.config.js ./
COPY src ./src
COPY server ./server
RUN npm run build

FROM node:26.5.0-bookworm-slim AS server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DB_PATH=/var/lib/malar/malar.sqlite
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir -p /var/lib/malar && chown node:node /var/lib/malar
COPY --from=build /app/dist ./dist
COPY server ./server
COPY scripts/license-keys.mjs scripts/restore-backup.mjs scripts/start-web.mjs scripts/web-target.mjs ./scripts/
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:4173/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","server/index.mjs"]
