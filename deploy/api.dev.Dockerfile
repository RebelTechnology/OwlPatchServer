# Development image for the Node API only (build context: api/).
# api/Dockerfile also bundles PHP, the OwlProgram toolchain, emscripten and faust, and
# builds for a long time; the API itself needs none of that to serve patch lists.
FROM node:20-bookworm-slim

WORKDIR /api

# Dependencies first, so source edits do not reinstall them.
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --non-interactive && yarn cache clean

COPY . .

# The image is for local runs: do not run as root.
USER node
EXPOSE 3000
CMD ["node", "bin/www"]
