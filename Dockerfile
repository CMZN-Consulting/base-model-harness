# basemodel-harness — the only sanctioned runtime (G7).
#
# Properties of this image:
#   - only the listed application files are copied from the build context;
#   - the image uses Bun from its base and Git for the history tests;
#   - runs as the unprivileged `bun` user; the record lives on a volume, nothing else is writable.
# Network isolation is the job of compose.yaml (internal-only network, no published ports).

# Pinned by digest (the tag is multi-arch; this digest is the manifest list as pulled).
FROM docker.io/oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643

# Use the signed Debian snapshot for Git and its dependencies.
# Snapshot Release files expire after 7 days; apt --snapshot cannot scope Check-Valid-Until per source, and live lists are shadowed and deleted.
ARG DEBIAN_SNAPSHOT=20261201T000000Z
RUN apt-get --snapshot "$DEBIAN_SNAPSHOT" -o Acquire::Check-Valid-Until=false update \
    && apt-get --snapshot "$DEBIAN_SNAPSHOT" install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY LICENSE NOTICE package.json bunfig.toml tsconfig.json compose.yaml ./
COPY bin/workplace-adapt-raw bin/workplace-adapt-raw.json ./bin/
COPY corpus/MANIFEST.json corpus/exclusion-vocabulary.json ./corpus/
COPY corpus/queries/c[1-5].*.txt ./corpus/queries/
COPY corpus/tools/*.ts ./corpus/tools/
COPY src ./src
COPY test ./test

RUN mkdir -p /app/data && chown -R bun:bun /app

USER bun

ENV RECORD_DIR=/app/data
VOLUME ["/app/data"]

# Default action is the invariant suite; the run entrypoint is added after review.
CMD ["bun", "test"]
