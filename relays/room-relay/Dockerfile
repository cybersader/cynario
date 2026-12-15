# Cynario — the BORING RELAY: a tiny self-hostable WebSocket room relay for
# live collaboration (the Excalidraw model). See server.mjs for the whole
# implementation — one file, no framework, stores nothing on disk, sees
# ciphertext only. This container just runs it under Bun as an explicit
# non-root user with a read-only root filesystem (enforced in
# docker-compose.yml's `read_only: true` — the process never writes to disk).
#
# Pinned base-image version for reproducibility, matching this repo's own
# installed Bun (`bun --version`) — bump both together.
FROM oven/bun:1.3.11-alpine

WORKDIR /app
COPY server.mjs ./server.mjs

# Don't assume the base image ships a non-root user — create one explicitly
# so this container's security posture doesn't depend on an upstream detail.
RUN addgroup -S relay && adduser -S relay -G relay
USER relay

EXPOSE 8787/tcp

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8787/health || exit 1

ENTRYPOINT ["bun", "server.mjs"]
