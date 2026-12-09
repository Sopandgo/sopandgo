# ==========================================
# SOPandGO
# Architecture: Single Container (Caddy + Node + Go)
#
# RECOMMENDED: Run with docker-compose.yml + .env (see README and docs/ops/deployment.md):
#   docker compose pull && docker compose up -d
# `up --build` does not rebuild this image: docker-compose.yml has no build section.
# It also does not refresh a tag that is already present locally. Use `docker compose pull`.
# Contributors building from source: docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
# Set ORIGIN and other variables in .env (from .env.example).
# ==========================================

# --- Caddy binary source ---
# A FROM line, not an inline `COPY --from=caddy:<tag>`, so Dependabot sees the
# tag and opens update pull requests for it.
FROM caddy:2.11.8 AS caddy

# --- Stage 1: Build Frontend (SvelteKit) ---
# Compile on the builder's own CPU ($BUILDPLATFORM). The release also builds
# linux/arm64 under QEMU, and Paraglide's compile then exceeds Lix's 60s
# commit limit. The output is JavaScript and is copied into the target image.
FROM --platform=$BUILDPLATFORM node:26-slim AS frontend-builder
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
WORKDIR /app/frontend

# We define the BACKEND_URL here during the build phase.
# Since the frontend and backend live in the same container, 
# '127.0.0.1' is the robust internal loopback address.
ENV BACKEND_URL=http://127.0.0.1:8080

COPY frontend/package*.json ./
RUN npm install
COPY frontend/ .
RUN npm run build

# --- Stage 2: Build Backend (Go) ---
# Cross-compile on the builder's own CPU ($BUILDPLATFORM) for the target
# platform, so the linux/arm64 release does not compile Go under QEMU. The
# backend is pure Go (modernc SQLite, no cgo), so the binary is the same as a
# native build.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS backend-builder
ARG TARGETOS
ARG TARGETARCH
ENV CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH}
WORKDIR /app/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ .

# Build the main application and the data seeder
RUN go build -o /sopandgo ./cmd/sopandgo
RUN go build -o /seeder ./cmd/seed-demo-data

# --- Stage 3: Final Runtime Image ---
FROM node:26-slim
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
WORKDIR /app

# 1. Install Caddy (reverse proxy and entry point).
# Copy the official static binary. The Cloudsmith apt repository is not used;
# it returns HTTP 402 when its public quota is exhausted.
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy

# 2. Copy Build Artifacts
# Backend binaries
COPY --from=backend-builder /sopandgo ./sopandgo
COPY --from=backend-builder /seeder ./seeder
# Demo data
COPY backend/demo ./demo
# Frontend build
COPY --from=frontend-builder /app/frontend/build ./frontend-build
COPY --from=frontend-builder /app/frontend/package.json ./package.json
COPY --from=frontend-builder /app/frontend/package-lock.json ./package-lock.json

# Install only production dependencies for the Node server.
# The lockfile is required: npm 10 on node:22-slim exited 1 with
# "Cannot read properties of null (reading 'edgesOut')" when this
# install was resolved from package.json alone, and the lockfile keeps
# the installed versions the same as the ones the tests ran against.
RUN npm ci --omit=dev

# 3. Caddy Configuration
COPY Caddyfile /etc/caddy/Caddyfile

# 4. Entrypoint Script (Process Supervisor)
# Normalizes ORIGIN (see script). Caddy uses 'exec' so it receives SIGTERM/SIGINT.
COPY docker-entrypoint.sh /app/entrypoint.sh
# Windows checkouts may use CRLF; kernel then looks for /bin/sh\r ("no such file or directory").
RUN sed -i 's/\r$//' /app/entrypoint.sh && chmod +x /app/entrypoint.sh

# --- Environment Configuration ---

# Persistence
ENV DATA_DIR=/app/data

# Internal Networking
# Node talks to Go via localhost inside the container
ENV BACKEND_URL=http://127.0.0.1:8080

# SvelteKit Proxy Headers
# Necessary for SvelteKit to trust the request origin when behind Caddy
ENV HOST_HEADER=x-forwarded-host
ENV PROTOCOL_HEADER=x-forwarded-proto

# Default Origin for the Go API (invite/reset links). Override in compose for production/NAS.
# SvelteKit 3 derives request origin from HOST_HEADER / PROTOCOL_HEADER above, not ORIGIN.
ENV ORIGIN=http://localhost:8087

# Body Size Limit
# Default is 512kb. Increased to ~50MB to support larger payloads.
ENV BODY_SIZE_LIMIT=52428800

EXPOSE 80
ENTRYPOINT ["/app/entrypoint.sh"]