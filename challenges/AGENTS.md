# Coding Lab Challenge Authoring Guidelines (Dev Agents)

These instructions apply to development agents authoring or modifying challenge packages under `challenges/`. They are separate from the root `AGENTS.md` (which is for the end-user `/placement` evaluation agent).

## 1. Prefer Alpine Base Images
- **Always use minimal Alpine-based images** (`node:*-alpine`, `maven:*-eclipse-temurin-*-alpine`, `postgres:*-alpine`, etc.) to minimize first-time download size and disk footprint.
- Only fall back to Debian/Ubuntu when a required tool or native dependency cannot run on musl/Alpine, and add a brief comment in the `Dockerfile` explaining why.
- Pin specific image tags (avoid floating `:latest`) so BuildKit layers remain cacheable across runs.

## 2. Minimize Data Usage & Build Time
- Warm/download **only** the dependencies actually required to build, run, and test the challenge. Avoid bloated prefetch steps (for example, prefer `mvn test` over `mvn dependency:go-offline`).
- Keep dependency installation layers identical across versions of the same challenge repo so Docker shares cached layers automatically.
- Keep build contexts small (avoid copying `target/`, `node_modules/`, `.git/`, or session artifacts).

## 3. Shared Versioned Image Tags
- Prefer explicit shared image tags alongside `build:` in `docker-compose.yml` (for example, `image: placementops/<challenge-id>:<version>`).
- Treat published challenge versions (`1.0.0`, `1.1.0`, ...) as immutable — bump the version when changing the `Dockerfile` or dependencies so cached images don't go stale.
- Do **not** publish challenge images to Docker Hub (anonymous campus Wi-Fi/NAT IPs hit the 100 pulls / 6h limit). If publishing prebuilt images remotely, use public **GHCR (`ghcr.io`)** via GitHub Actions.

## 4. Permissions & Test Isolation
- Ensure the student runtime user runs at **UID `1000`** (matching typical Linux host bind mounts to `/workspace`). On Alpine, use `adduser -D -u 1000`. If ever using Ubuntu 24.04+, rename the pre-existing `ubuntu` UID `1000` user in place and strip supplementary groups (`sudo`).
- Create an isolated unprivileged `tester` user (`UID 1001`) owning locked tests under `/opt/tests` (`chmod -R u=rX,go=`).
- Run locked test builds inside a temporary directory owned by `tester` (with `chmod -R u+w` before cleanup in `trap`) so `/workspace` stays clean and student code cannot read or modify tests.

## 5. Verification Checklist
Before finishing any challenge change:
- Verify `bug.patch` applies cleanly with `patch -p1 --dry-run`.
- Confirm `go test -count=1 ./internal/codinglab/...` passes (update `challenge_repo_test.go` when adding/removing versions).
- Confirm `docker compose up -d --build --wait`, `/api/health` (or configured `health_url`), UIDs (`dev=1000`, `tester=1001`), and the locked test runner work end-to-end.
