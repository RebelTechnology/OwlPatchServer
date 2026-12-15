# Development image for the Node API only (build context: api/).
# The dev stack's image (api/Dockerfile is the production one, also Node only).
FROM node:26-bookworm-slim

WORKDIR /api

# Dependencies first, so source edits do not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# UPLOAD_PATH of the dev stack: docker-compose.dev.yml mounts an anonymous volume here, which takes this
# directory's owner, so the API and the seed job (both node) can write to it.
RUN mkdir -p /tmp/uploads && chown node:node /tmp/uploads

# The image is for local runs: do not run as root.
USER node
EXPOSE 3000
CMD ["node", "bin/www"]
