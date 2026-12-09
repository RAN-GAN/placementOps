# Stage 1: Build embedded React SPA + Typst WASM assets
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Stage 2: Build static Linux placement binary
FROM golang:1.26-alpine AS go-builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=web-builder /src/internal/server/dist ./internal/server/dist

ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /out/placement ./cmd/placement

# Optional stage for extracting native host binaries without Go/Node on host
FROM go-builder AS host-binaries
ARG HOST_OS=""
ARG HOST_ARCH=""
ARG VERSION=dev
RUN mkdir -p /host-bin && \
    if [ -n "${HOST_OS}" ] && [ -n "${HOST_ARCH}" ]; then \
      ext=""; [ "${HOST_OS}" = "windows" ] && ext=".exe"; \
      CGO_ENABLED=0 GOOS=${HOST_OS} GOARCH=${HOST_ARCH} \
        go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o "/host-bin/placement-${HOST_OS}-${HOST_ARCH}${ext}" ./cmd/placement; \
      cp "/host-bin/placement-${HOST_OS}-${HOST_ARCH}${ext}" "/host-bin/placement${ext}"; \
    else \
      CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /host-bin/placement-linux-amd64 ./cmd/placement && \
      CGO_ENABLED=0 GOOS=linux   GOARCH=arm64 go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /host-bin/placement-linux-arm64 ./cmd/placement && \
      CGO_ENABLED=0 GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /host-bin/placement-darwin-amd64 ./cmd/placement && \
      CGO_ENABLED=0 GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /host-bin/placement-darwin-arm64 ./cmd/placement && \
      CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w -X placement-tracker/internal/updater.Version=${VERSION}" -o /host-bin/placement-windows-amd64.exe ./cmd/placement; \
    fi

# Stage 3: Minimal runtime image
FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata poppler-utils curl su-exec

WORKDIR /app
COPY --from=go-builder /out/placement /usr/local/bin/placement
COPY AGENTS.md GEMINI.md profile.example.json /app/defaults/
COPY .agents /app/defaults/.agents
COPY data/applications.example.md data/status-log.example.tsv /app/defaults/data/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/placement /usr/local/bin/docker-entrypoint.sh

ENV PLACEMENT_DATA_DIR=/data \
    PLACEMENT_HOST=0.0.0.0 \
    PLACEMENT_PORT=8080

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
