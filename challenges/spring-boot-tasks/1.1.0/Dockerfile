FROM maven:3.9.9-eclipse-temurin-21-alpine AS upstream
WORKDIR /src
ADD https://github.com/kascit/tasks/archive/ed36ce4654afe78556193b8c280b126e597800a3.tar.gz /tmp/src.tar.gz
RUN tar -xzf /tmp/src.tar.gz --strip-components=1 && rm /tmp/src.tar.gz && rm -rf .git

FROM upstream AS patched
COPY bug.patch /tmp/bug.patch
RUN apk add --no-cache patch \
 && patch -p1 < /tmp/bug.patch \
 && rm /tmp/bug.patch

FROM maven:3.9.9-eclipse-temurin-21-alpine AS runtime
WORKDIR /workspace

RUN apk add --no-cache curl

# Warm Maven cache from unpatched upstream so all versions of spring-boot-tasks share this layer.
COPY --from=upstream /src /tmp/warm
RUN mkdir -p /opt/m2/repository \
 && mvn -B -f /tmp/warm/pom.xml test -Dtest=TaskServiceTest org.springframework.boot:spring-boot-maven-plugin:help -Dmaven.repo.local=/opt/m2/repository \
 && rm -rf /tmp/warm \
 && chmod -R a+rX /opt/m2

# Copy patched student workspace
COPY --from=patched /src /workspace

# Create unprivileged student ('dev', UID 1000 matching host bind mounts) and test runner ('tester', UID 1001).
RUN adduser -D -u 1000 -s /bin/sh dev \
 && adduser -D -u 1001 -s /bin/sh tester \
 && mkdir -p /opt/tests/src \
 && cp /workspace/pom.xml /opt/tests/pom.xml \
 && mv /workspace/src/test /opt/tests/src/test

# Write isolated test runner script executing locked tests against live /workspace/src/main.
RUN printf '%s\n' \
  '#!/bin/sh' \
  'set -u' \
  'REPORT_OUT="/tmp/placementops-junit.xml"' \
  'BUILD_DIR="$(mktemp -d /tmp/eval-build-XXXXXX)"' \
  'trap '\''chmod -R u+w "$BUILD_DIR" 2>/dev/null; rm -rf "$BUILD_DIR"'\'' EXIT' \
  'cp /opt/tests/pom.xml "$BUILD_DIR/pom.xml"' \
  'mkdir -p "$BUILD_DIR/src"' \
  'cp -r /workspace/src/main "$BUILD_DIR/src/main"' \
  'cp -r /opt/tests/src/test "$BUILD_DIR/src/test"' \
  'rm -f "$REPORT_OUT"' \
  'cd "$BUILD_DIR" || exit 1' \
  'mvn -o -B -f "$BUILD_DIR/pom.xml" test -Dmaven.repo.local=/opt/m2/repository' \
  'MVN_STATUS=$?' \
  '{' \
  '  echo "<testsuites>"' \
  '  if [ -d "$BUILD_DIR/target/surefire-reports" ]; then' \
  '    for xml in "$BUILD_DIR/target/surefire-reports"/TEST-*.xml; do' \
  '      [ -f "$xml" ] || continue' \
  '      grep -v "^<?xml" "$xml"' \
  '    done' \
  '  fi' \
  '  echo "</testsuites>"' \
  '} > "$REPORT_OUT"' \
  'exit "$MVN_STATUS"' \
  > /opt/tests/run-tests.sh

# Lock /opt/tests so 'dev' cannot read, list, or modify test files.
RUN chown -R tester:tester /opt/tests \
 && chmod -R u=rX,go= /opt/tests \
 && chmod 0700 /opt/tests/run-tests.sh \
 && chown -R dev:dev /workspace

USER dev
ENV MAVEN_CONFIG=/tmp/.m2
ENV SPRING_PROFILE=dev
EXPOSE 8080
CMD ["mvn", "-o", "-B", "spring-boot:run", "-Dmaven.repo.local=/opt/m2/repository"]
