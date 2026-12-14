# Multi-stage Dockerfile for Cynario
# Build static site, serve with minimal nginx image

# ===== Build Stage =====
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS builder

WORKDIR /app

# Copy package files
COPY package.json bun.lock ./

# Install dependencies
RUN bun install --frozen-lockfile

# Copy source files
COPY . .

# Build the static site
RUN bun run build

# ===== Production Stage =====
FROM nginx:alpine AS production

# Copy custom nginx config + the security-headers snippet it includes.
# The snippet lives OUTSIDE conf.d (nginx auto-loads conf.d/*.conf as server
# blocks; bare add_header directives there would be invalid) — it's pulled in
# only where nginx.conf `include`s it. This is what ports the CSP into the image
# so a non-Cloudflare deploy is not headerless.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-security-headers.conf /etc/nginx/snippets/security-headers.conf

# Copy built static files from builder
COPY --from=builder /app/dist /usr/share/nginx/html
COPY --from=builder /app/dist/LICENSE.txt /app/dist/THIRD-PARTY-NOTICES.txt /usr/share/doc/cynario/

# Add healthcheck
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost/ || exit 1

# Expose port 80
EXPOSE 80

# nginx runs in foreground by default in this image
CMD ["nginx", "-g", "daemon off;"]
