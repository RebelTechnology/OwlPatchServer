# The compiler service: the pinned OwlProgram toolchain image plus a small HTTP service.
# Build with compiler/build.sh, which passes OWLPROGRAM_IMAGE from compiler/image.conf.
# Never build OwlProgram's own Dockerfile here: it takes hours and tens of GB.
ARG OWLPROGRAM_IMAGE
FROM ${OWLPROGRAM_IMAGE}

# A user of its own. The toolchain in /owl and /opt stays root-owned and read-only to it; the
# only things it writes are the job directories and emscripten's cache, which emcc locks on every
# run (the cache is already filled in the image, so nothing is downloaded).
RUN groupadd --gid 10001 owl \
 && useradd --uid 10001 --gid owl --home-dir /jobs --no-create-home --shell /usr/sbin/nologin owl \
 && mkdir -p /jobs /srv/compiler \
 && chown owl:owl /jobs \
 && chown -R owl:owl /opt/emsdk/upstream/emscripten/cache

COPY src/ /srv/compiler/src/

ENV EM_CONFIG=/opt/emsdk/.emscripten \
    EM_CACHE=/opt/emsdk/upstream/emscripten/cache \
    OWL_DIR=/owl \
    COMPILER_JOBS_DIR=/jobs \
    COMPILER_PORT=8080 \
    COMPILE_TIMEOUT=180 \
    COMPILER_MAX_CONCURRENT=2

USER owl
WORKDIR /srv/compiler
EXPOSE 8080
# The image's own Node (emsdk's, 12.x): src/ needs nothing newer and no npm packages.
ENTRYPOINT ["node", "src/server.js"]
