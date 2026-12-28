FROM node:22-alpine AS builder
WORKDIR /src
ADD https://github.com/japananh/node-express-postgres-boilerplate/archive/d1b94b732a1564c3588ae8523586df74999cfe79.tar.gz /tmp/src.tar.gz
RUN tar -xzf /tmp/src.tar.gz --strip-components=1 && rm /tmp/src.tar.gz
COPY bug.patch /tmp/bug.patch
RUN apk add --no-cache patch \
 && patch -p1 < /tmp/bug.patch \
 && rm /tmp/bug.patch \
 && rm -rf .git

FROM node:22-bookworm-slim AS runtime
WORKDIR /workspace

COPY --from=builder /src /workspace

# Upstream package.json declares engines >=26; Debian glibc gets prebuilt bcrypt binaries
RUN yarn install --frozen-lockfile --non-interactive --ignore-engines

# Create unprivileged tester account (uid 1001) to own locked tests
RUN useradd -m -u 1001 -s /bin/sh tester \
 && mkdir -p /opt/tests \
 && mv /workspace/tests/* /opt/tests/ \
 && rmdir /workspace/tests \
 && ln -s /workspace/src /opt/src \
 && ln -s /workspace/node_modules /opt/node_modules \
 && ln -s /workspace/tsconfig.json /opt/tsconfig.json \
 && ln -s /workspace/.sequelizerc /opt/.sequelizerc \
 && ln -s /workspace/.env /opt/.env

# Configure Jest to run locked /opt/tests against live /workspace/src
RUN printf '%s\n' \
  "const shared = {" \
  "  testEnvironment: 'node'," \
  "  transform: {" \
  "    '^.+\\\\.ts$': ['ts-jest', { tsconfig: '/workspace/tsconfig.json' }]," \
  "  }," \
  "  setupFiles: ['/opt/tests/helpers/env.ts']," \
  "  setupFilesAfterEnv: ['/opt/tests/helpers/setupAfterEnv.ts']," \
  "};" \
  "module.exports = {" \
  "  rootDir: '/opt'," \
  "  projects: [" \
  "    { ...shared, displayName: 'unit', testMatch: ['/opt/tests/unit/**/*.test.ts'] }," \
  "    { ...shared, displayName: 'integration', testMatch: ['/opt/tests/integration/**/*.test.ts'], globalSetup: '/opt/tests/helpers/globalSetup.ts' }," \
  "  ]," \
  "};" \
  > /opt/tests/jest.config.js

# Lock /opt/tests so the student 'node' user cannot read, list, or modify test files
RUN chown -R tester:tester /opt/tests \
 && chmod -R u=rX,go= /opt/tests \
 && rm -f /workspace/jest.config.js \
 && chown -R node:node /workspace

# Provide a default .env matching docker-compose.yml Postgres service
RUN printf '%s\n' \
  "NODE_ENV=development" \
  "PORT=3000" \
  "JWT_SECRET=placementops-local-dev-secret" \
  "JWT_ACCESS_EXPIRATION_MINUTES=30" \
  "JWT_REFRESH_EXPIRATION_DAYS=30" \
  "DB_USERNAME=test" \
  "DB_PASSWORD=test" \
  "DB_HOST=db-test" \
  "DB_PORT=5432" \
  "DB_NAME=test" \
  "DB_DIALECT=postgres" \
  > /workspace/.env \
 && chown node:node /workspace/.env

USER node
EXPOSE 3000
CMD ["sh", "-c", "npx sequelize db:migrate && (npx sequelize db:seed:all || true) && yarn --ignore-engines dev"]
