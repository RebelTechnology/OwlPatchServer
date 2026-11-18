# Development image for the Node API only (build context: api/).
# The dev stack's image (api/Dockerfile is the production one, also Node only).
FROM node:20-bookworm-slim

WORKDIR /api

# Dependencies first, so source edits do not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# The image is for local runs: do not run as root.
USER node
EXPOSE 3000
CMD ["node", "bin/www"]
