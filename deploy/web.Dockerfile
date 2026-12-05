# The web container: the SPA built with Vite, served by nginx with the config in deploy/nginx/.
# Build context: the repository root (see .dockerignore): docker build -f deploy/web.Dockerfile .
FROM node:26-bookworm-slim AS build
WORKDIR /spa
COPY spa/package.json spa/package-lock.json ./
# The vendored pd-editor tarballs are file: dependencies: they must be there before npm ci.
COPY spa/vendor/ ./vendor/
RUN npm ci --no-audit --no-fund
COPY spa/ ./
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
# The stock default.conf is replaced by ours; conf.d files are included in the http block.
COPY deploy/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx/security-headers.conf /etc/nginx/owl/security-headers.conf
COPY --from=build /spa/dist /usr/share/nginx/html
EXPOSE 8080
