# The API image (production): Node only. Patches are compiled by the compiler service (compiler/), so no PHP,
# OwlProgram, emscripten, faust or hvcc here.
# Build context: api/ (docker build api/), as deploy/docker-compose.yml does.
FROM node:26-bookworm-slim

WORKDIR /api

# Dependencies first, so source edits do not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# Not root. docker-compose.yml runs it as the uid that owns the data directory.
USER node
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "bin/www"]
