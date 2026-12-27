FROM node:18-alpine AS builder
WORKDIR /src
ADD https://github.com/hagopj13/node-express-boilerplate/archive/179ae84efec61b14206d0305d941daed6c6d07f9.tar.gz /tmp/src.tar.gz
RUN tar -xzf /tmp/src.tar.gz --strip-components=1 && rm /tmp/src.tar.gz
COPY bug.patch /tmp/bug.patch
RUN apk add --no-cache patch \
 && patch -p1 < /tmp/bug.patch \
 && rm /tmp/bug.patch \
 && rm -rf .git

FROM node:18-alpine AS runtime
WORKDIR /workspace

COPY --from=builder /src /workspace

# Install dependencies using upstream yarn.lock (frozen for reproducibility)
RUN yarn install --frozen-lockfile --non-interactive

# Create unprivileged tester account (uid 1001) to own locked tests
RUN adduser -D -u 1001 tester \
 && mkdir -p /opt/tests \
 && mv /workspace/tests/* /opt/tests/ \
 && rmdir /workspace/tests \
 && ln -s /workspace/src /opt/src \
 && ln -s /workspace/node_modules /opt/node_modules

# Configure Jest to run locked /opt/tests against live /workspace/src
RUN printf '%s\n' \
  "module.exports = {" \
  "  testEnvironment: 'node'," \
  "  testEnvironmentOptions: { NODE_ENV: 'test' }," \
  "  restoreMocks: true," \
  "  rootDir: '/opt/tests'," \
  "  modulePaths: ['/workspace/node_modules']," \
  "  testMatch: ['/opt/tests/**/*.test.js']," \
  "};" \
  > /opt/tests/jest.config.js

# Lock /opt/tests so the student 'node' user cannot read, list, or modify test files
RUN chown -R tester:tester /opt/tests \
 && chmod -R u=rX,go= /opt/tests \
 && rm -f /workspace/jest.config.js \
 && chown -R node:node /workspace

# Provide a default .env for dev/test runtime inside the isolated Compose network
RUN printf '%s\n' \
  "PORT=3000" \
  "MONGODB_URL=mongodb://mongodb:27017/node-boilerplate" \
  "JWT_SECRET=placementops-local-dev-secret" \
  "JWT_ACCESS_EXPIRATION_MINUTES=30" \
  "JWT_REFRESH_EXPIRATION_DAYS=30" \
  "JWT_RESET_PASSWORD_EXPIRATION_MINUTES=10" \
  "JWT_VERIFY_EMAIL_EXPIRATION_MINUTES=10" \
  > /workspace/.env \
 && chown node:node /workspace/.env

USER node
EXPOSE 3000
CMD ["yarn", "dev"]
