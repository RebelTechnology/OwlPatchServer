# Local OwlProgram toolchain image for the patch library compiler.
# The published v24.2 image (v24.1 before) with hvcc 0.17.3's c2owl templates replaced by the upstream fix,
# Wasted-Audio/hvcc be7acce47f108570aed432459f011cd838941d49 ("c2owl: build parameters without a
# default value", #489): no default value for a [r Channel-X] receiver. The two templates are the
# only template files that commit changes, and they differ from 0.17.3's only by that fix.
#   docker build --build-arg BASE=<v24.2 image@digest> -t owlprogram-local:v24.2-hvccfix-owl2 .
ARG BASE
FROM ${BASE}
COPY HeavyOwl.hpp HeavyOwlConstants.h /tmp/hvcc-fix/
RUN set -e; \
    d=/root/.local/share/pipx/venvs/hvcc/lib/python3.12/site-packages/hvcc/generators/c2owl/templates; \
    test -f "$d/HeavyOwl.hpp" && test -f "$d/HeavyOwlConstants.h"; \
    cp /tmp/hvcc-fix/HeavyOwl.hpp /tmp/hvcc-fix/HeavyOwlConstants.h "$d/"; \
    grep -q "if defvalue != None" "$d/HeavyOwlConstants.h"
LABEL org.rebeltech.hvcc-fix="Wasted-Audio/hvcc be7acce47f108570aed432459f011cd838941d49"
