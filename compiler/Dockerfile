# The compiler service: the pinned OwlProgram toolchain image plus a small HTTP service.
# The build context is the repository root (compiler/Dockerfile.dockerignore keeps out all but what is copied).
# Build with compiler/build.sh, which passes OWLPROGRAM_IMAGE from compiler/image.conf.
# Never build OwlProgram's own Dockerfile here: it takes hours and tens of GB.
# OWLPROGRAM_FROM is what to build on: the same as OWLPROGRAM_IMAGE, or for a local image pinned by id (which
# BuildKit cannot name in FROM) a local tag build.sh puts on it. OWLPROGRAM_IMAGE is what the service reports.
ARG OWLPROGRAM_IMAGE
ARG OWLPROGRAM_FROM=${OWLPROGRAM_IMAGE}
FROM ${OWLPROGRAM_FROM}
# The platform of the image's libraries, and what it is built on: the service reports all three.
ARG OWL_PLATFORM=OWL2
ARG OWLPROGRAM_IMAGE
ARG OWLPROGRAM_COMMIT=

# A user of its own. The toolchain in /owl and /opt stays root-owned and read-only to it; the
# only things it writes are the job directories and emscripten's cache, which emcc locks on every
# run (the cache is already filled in the image, so nothing is downloaded).
# v24.1 and v24.2 install hvcc with pipx under /root/.local (on PATH); /root is 0700, so `owl` gets search
# permission on it (o+x, no listing) to run it. Everything under it stays root-owned.
RUN groupadd --gid 10001 owl \
 && chmod o+x /root \
 && useradd --uid 10001 --gid owl --home-dir /jobs --no-create-home --shell /usr/sbin/nologin owl \
 && mkdir -p /jobs /srv/compiler \
 && chown owl:owl /jobs \
 && chown -R owl:owl /opt/emsdk/upstream/emscripten/cache

COPY compiler/src/ /srv/compiler/src/
# The composition compiler, and the OwlProgram files it needs that the toolchain image does not have yet
# (compiler/update-overlay.sh); src/composition.js lays them over a copy of /owl for each composition.
COPY composition/bin/ /srv/composition/bin/
COPY composition/src/ /srv/composition/src/
COPY compiler/overlay/ /srv/overlay/

ENV OWL_PLATFORM=${OWL_PLATFORM} \
    OWLPROGRAM_IMAGE=${OWLPROGRAM_IMAGE} \
    OWLPROGRAM_COMMIT=${OWLPROGRAM_COMMIT} \
    EM_CONFIG=/opt/emsdk/.emscripten \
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
