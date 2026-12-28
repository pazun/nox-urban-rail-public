# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8797 NOX_DB=/var/lib/nox/nox-public-preview.sqlite NOX_BACKUPS=/var/lib/nox/backups
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY LICENSE ./LICENSE
COPY data/LICENSE.md ./data/LICENSE.md
COPY data/networks ./data/networks
COPY data/geometry ./data/geometry
COPY data/layouts ./data/layouts
RUN mkdir -p /var/lib/nox && chown node:node /var/lib/nox
USER node
VOLUME /var/lib/nox
EXPOSE 8797
# The first start fills the database, which takes a while on a small machine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "--expose-gc", "--max-old-space-size=192", "--max-semi-space-size=4", "dist-server/index.js"]
