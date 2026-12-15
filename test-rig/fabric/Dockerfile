# Cynario test-rig — the NAT-fabric container.
#
# WHY ONE CONTAINER, NOT SEVERAL: the original design (see README.md's
# "How this actually runs" section) split the topology across separate
# Docker containers connected by separate Docker networks, with two small
# NAT-gateway containers routing between them. That is the RIGHT shape for
# a normal (rootful) Docker host and is kept as the documented ideal — but
# this repo's dev sandbox runs ROOTLESS Docker (`docker info` → `Context:
# rootless`), whose userspace network backend does not forward IP packets
# between two separate Docker-managed bridge networks via a third
# container (verified with a minimal, rig-independent 3-container
# reproduction — see README.md). Real Linux network namespaces CREATED
# INSIDE one container's own namespace DO support genuine forwarding/NAT in
# that same sandbox (also verified). So this image builds the entire
# topology — the shared "internet" services, both client LANs, and both
# NAT translation points — as nested `ip netns` namespaces inside one
# privileged container, orchestrated by entrypoint.sh. It is still real
# Linux kernel routing, real iptables SNAT, and a real coturn TURN
# relay — just inside one container's namespace tree instead of several.
#
# Multi-stage: reuses the project's own build stage (bun install + astro
# build) so the served app is byte-identical to what the production
# Dockerfile ships — this image never re-derives its own build.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS builder
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM mcr.microsoft.com/playwright:v1.57.0-jammy@sha256:6aca677c27a967caf7673d108ac67ffaf8fed134f27e17b27a05464ca0ace831

# iproute2/iptables: build the netns/veth/NAT topology (entrypoint.sh).
# nginx-light: serves the built app. coturn: the TURN relay. curl ships in
# the base image already (used for readiness polling).
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       iproute2=5.15.0-1ubuntu2.2 \
       iptables=1.8.7-1ubuntu5.2 \
       nginx-light=1.18.0-6ubuntu14.16 \
       coturn=4.5.2-3.1~ubuntu22.04.1 \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g bittorrent-tracker@11.2.3

WORKDIR /rig
COPY test-rig/fabric/package.json test-rig/fabric/package-lock.json ./
RUN npm install --omit=dev

COPY --from=builder /app/dist /var/www/cynario
COPY test-rig/fabric/nginx-fabric.conf /etc/nginx/nginx-fabric.conf
COPY test-rig/fabric/turnserver.conf /etc/turnserver.conf
COPY test-rig/fabric/nat-session.mjs ./
COPY test-rig/fabric/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
