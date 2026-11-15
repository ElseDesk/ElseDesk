# The Guacamole web app, thinly wrapped, with OUR auth extension built in.
#
# Guacamole normally decides "who may log in + what they may open" via its own login
# (file auth or a database). We replace all of that with ONE Java class (see ext/):
# it trusts the Remote-User header that Caddy sets after the gate approved the
# session, and serves the single RDP connection straight from env. So: no
# user-mapping.xml, no GUAC_PASSWORD, no database, no token in the URL — and
# Guacamole's own login screen is unreachable by construction.
#
# Stage 1 compiles that class from source right here, so `docker compose up --build`
# still builds everything from readable source. The final image is the stock,
# digest-pinned Guacamole plus one jar and our entrypoint.
#
# This container is browser-facing but gets NO internet (see the network layout).

# ---- stage 1: build the extension (pinned Maven + JDK 21, matching the image JRE) ----
FROM maven:3.9-eclipse-temurin-21@sha256:2b4496088e7b80ae10a8c9f74e574ea21380325a006ec684532ad6bad5bc7273 AS ext-build
WORKDIR /build
COPY ext/pom.xml pom.xml
# Separate layer: dependencies re-download only when the pom changes.
RUN mvn -q -B dependency:go-offline
COPY ext/src src
RUN mvn -q -B package && cp target/elsedesk-auth-*.jar /elsedesk-auth.jar

# ---- stage 2: the stock web app + the jar + our entrypoint ----
# 1.6.0 = the only maintained line. Digest = the multi-arch index, so amd64 and arm64 get the same pinned bytes. Bump deliberately; re-verify pixels in a real browser.
FROM guacamole/guacamole:1.6.0@sha256:f344085e618bb05e22b964b0208dbd06d3468275bac70206f93805245e067b40

ENV GUACAMOLE_HOME=/etc/guacamole
COPY --from=ext-build /elsedesk-auth.jar /etc/guacamole/extensions/elsedesk-auth.jar
COPY entrypoint.sh /elsedesk-entrypoint.sh
USER root
RUN chmod +x /elsedesk-entrypoint.sh
ENTRYPOINT ["/elsedesk-entrypoint.sh"]
