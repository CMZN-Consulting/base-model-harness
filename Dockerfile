# basemodel-harness — the only sanctioned runtime (G7).
#
# Properties of this image:
#   - no credentials are copied in (.dockerignore excludes .env*; nothing is fetched at build time);
#   - no third-party code at runtime: the harness has zero runtime dependencies, so `bun install`
#     is not run here — the dev dependencies (TypeScript, formatter, Bun types) stay on the host;
#   - runs as the unprivileged `bun` user; the record lives on a volume, nothing else is writable.
# Network isolation is the job of compose.yaml (internal-only network, no published ports).

# Pinned by digest (the tag is multi-arch; this digest is the manifest list as pulled).
FROM oven/bun:1-slim@sha256:cb3bbbb08e13a4a2ff400f24c7a2a1d5efa83f6ef8544d52d95a519631e2fc61

WORKDIR /app

COPY package.json bunfig.toml tsconfig.json compose.yaml ./
COPY src ./src
COPY test ./test

RUN mkdir -p /app/data && chown -R bun:bun /app

USER bun

ENV RECORD_DIR=/app/data
VOLUME ["/app/data"]

# Default action is the invariant suite; the run entrypoint is added after review.
CMD ["bun", "test"]
