# The web container: the SPA built with Vite, served by nginx with the config in deploy/nginx/.
# Build context: the repository root (see .dockerignore): docker build -f deploy/web.Dockerfile .
FROM node:26-bookworm-slim AS build
WORKDIR /spa
COPY spa/package.json spa/package-lock.json ./
# The vendored pd-editor tarballs are file: dependencies: they must be there before npm ci.
COPY spa/vendor/ ./vendor/
RUN npm ci --no-audit --no-fund
COPY spa/ ./
# Builds the composition editor into the SPA when set to 1 (docs/api.md, "Compositions").
ARG COMPOSITION_ENABLED=0
RUN COMPOSITION_ENABLED=$COMPOSITION_ENABLED npm run build

# brotli_static for the in-browser compiler's pdlang.wasm.br (docs/install.md, "Brotli"): the static module of
# ngx_brotli, built as a dynamic module (--with-compat) against the base image's own nginx version (NGINX_VERSION,
# set by the image). nginx.org's packages have no brotli module and Alpine's nginx-mod-http-brotli is built for
# Alpine's nginx, not this one. Only the static module: it sends a file compressed in advance and needs no brotli
# library (the filter module, which compresses on the fly, is not built). The sources are pinned by sha256; the
# nginx one is for NGINX_SHA256's version, so a base image with another nginx fails here instead of loading a
# module built for another version.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS brotli
USER root
ARG NGINX_SHA256=e96acebb9c2a6db8a000c3dd1b32ecba1b810f0cd586232d4d921e376674dd0e
ARG NGX_BROTLI_COMMIT=53e0fb55f250f48fe80c0ddbf6c0f7103cdbaae1
ARG NGX_BROTLI_SHA256=27a4352dae4ba4922f9f013f3f0d02359aceeef2701872efa42849c3ba05457a
WORKDIR /src
RUN apk add --no-cache build-base pcre2-dev zlib-dev \
 && curl -fsSL -o nginx.tar.gz "https://nginx.org/download/nginx-${NGINX_VERSION}.tar.gz" \
 && curl -fsSL -o ngx_brotli.tar.gz "https://codeload.github.com/google/ngx_brotli/tar.gz/${NGX_BROTLI_COMMIT}" \
 && { echo "${NGINX_SHA256}  nginx.tar.gz"; echo "${NGX_BROTLI_SHA256}  ngx_brotli.tar.gz"; } | sha256sum -c - \
 && tar xzf nginx.tar.gz && tar xzf ngx_brotli.tar.gz \
 && cd "nginx-${NGINX_VERSION}" \
 && ./configure --with-compat --add-dynamic-module="/src/ngx_brotli-${NGX_BROTLI_COMMIT}/static" \
 && make modules \
 && cp objs/ngx_http_brotli_static_module.so /src/

# nginx with the brotli static module loaded and its pdlang settings (deploy/nginx/pdlang-brotli-*.conf, which
# default.conf includes when they are there). ci/full.d/76-pdlang-serving.sh builds this stage alone.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS nginx
COPY --from=brotli /src/ngx_http_brotli_static_module.so /usr/lib/nginx/modules/
RUN { echo 'load_module modules/ngx_http_brotli_static_module.so;'; cat /etc/nginx/nginx.conf; } > /tmp/nginx.conf \
 && cat /tmp/nginx.conf > /etc/nginx/nginx.conf && rm /tmp/nginx.conf
COPY deploy/nginx/pdlang-brotli-location.conf deploy/nginx/pdlang-brotli-server.conf /etc/nginx/owl/

FROM nginx
# The stock default.conf is replaced by ours; conf.d files are included in the http block.
COPY deploy/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx/security-headers.conf /etc/nginx/owl/security-headers.conf
COPY --from=build /spa/dist /usr/share/nginx/html
EXPOSE 8080
