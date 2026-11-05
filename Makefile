.PHONY: all build build-web build-cli tui web clean test sync

# Custom GOPATH to avoid permission conflicts
export GOPATH := $(HOME)/.go

all: build

# Build the embedded React frontend into internal/server/dist
build-web:
	@echo "📦 Building React Web Dashboard..."
	@cd web && npm install && npm run build

# Build the unified Go binary
build-cli:
	@echo "🔨 Compiling placement binary..."
	@go build -o placement cmd/placement/main.go

# Complete build: web assets + single Go binary
build: build-web build-cli
	@echo "✓ Single-binary placement built successfully!"

# Launch the Bubble Tea TUI
tui: build-cli
	@./placement tui

# Launch the Web Dashboard on port 8080
web: build-cli
	@./placement web --port 8080

# Run all Go tests
test:
	@go test ./internal/... -v

# Rebuild markdown files and sync SQLite index
sync: build-cli
	@./placement sync

clean:
	@rm -f placement
	@rm -rf internal/server/dist
