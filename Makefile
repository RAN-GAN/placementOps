.PHONY: all build build-web build-cli web clean test sync release release-linux release-darwin release-windows release-checksums doctor install

# Default to the active Go environment while allowing GOPATH overrides
GOPATH ?= $(shell go env GOPATH)
export GOPATH

BINARY := placementOps
CMD := ./cmd/placement
DIST := dist
VERSION ?= $(shell git describe --tags --exact-match 2>/dev/null || echo dev)
TELEMETRY_URL ?= https://placementops-telemetry.pradeepmojo1708.workers.dev/v1/event
LDFLAGS := -s -w -X placement-tracker/internal/updater.Version=$(VERSION)
ifneq ($(strip $(TELEMETRY_URL)),)
LDFLAGS += -X placement-tracker/internal/telemetry.DefaultEndpoint=$(TELEMETRY_URL)
endif

all: build

# Build the embedded React frontend into internal/server/dist
# Requires Node.js/npm. The committed dist/ is used for normal Go-only builds.
build-web:
	@echo "📦 Building React Web Dashboard (requires Node.js/npm)..."
	@cd web && npm install && npm run build

# Build the unified Go binary
build-cli:
	@echo "🔨 Compiling placement binary ($(VERSION))..."
	@go build -ldflags "$(LDFLAGS)" -o $(BINARY) $(CMD)

# Complete build: web assets + single Go binary
build: build-web build-cli
	@echo "✓ Single-binary placement built successfully!"

# Launch the Web Dashboard on port 8080
web: build-cli
	@./$(BINARY) web --port 8080

# Run all Go tests
test:
	@GOPATH=$(GOPATH) go test ./...

# Rebuild markdown files and sync SQLite index
sync: build-cli
	@./$(BINARY) sync

# Cross-platform release binaries (Go only; uses embedded web dist)
release: release-linux release-darwin release-windows release-checksums

release-linux:
	@mkdir -p $(DIST)
	@echo "📦 Building linux/amd64 ($(VERSION))..."
	@GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "$(LDFLAGS)" -o $(DIST)/$(BINARY)-linux-amd64 $(CMD)
	@echo "📦 Building linux/arm64 ($(VERSION))..."
	@GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "$(LDFLAGS)" -o $(DIST)/$(BINARY)-linux-arm64 $(CMD)

release-darwin:
	@mkdir -p $(DIST)
	@echo "📦 Building darwin/amd64 ($(VERSION))..."
	@GOOS=darwin GOARCH=amd64 go build -trimpath -ldflags "$(LDFLAGS)" -o $(DIST)/$(BINARY)-darwin-amd64 $(CMD)
	@echo "📦 Building darwin/arm64 ($(VERSION))..."
	@GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags "$(LDFLAGS)" -o $(DIST)/$(BINARY)-darwin-arm64 $(CMD)

release-windows:
	@mkdir -p $(DIST)
	@echo "📦 Building windows/amd64 ($(VERSION))..."
	@GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "$(LDFLAGS)" -o $(DIST)/$(BINARY)-windows-amd64.exe $(CMD)

release-checksums:
	@echo "🔐 Generating SHA256 checksums..."
	@cd $(DIST) && sha256sum $(BINARY)-* > checksums.txt

install:
	@./scripts/install.sh

clean:
	@rm -f $(BINARY) placement
	@rm -rf internal/server/dist
	@rm -rf $(DIST)
