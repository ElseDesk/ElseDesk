# The ops image. Same multi-stage, zero-JS-dependency approach as the gate, plus the
# system tools ops shells out to: gocryptfs (the encrypted filesystem), fuse3, and shred
# (from coreutils, already in the base). Ops runs as root because it mounts FUSE and
# talks to the Docker socket — but it has NO network listener, so nothing can reach it
# over the network.

FROM node:22.23.1-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ops/package.json packages/ops/
RUN npm ci --no-audit --no-fund
COPY packages/shared/ packages/shared/
COPY packages/ops/ packages/ops/
RUN npm run build -w @elsedesk/ops

FROM node:22.23.1-slim AS run
WORKDIR /app
ENV NODE_ENV=production
# gocryptfs is the crypto core. We take whatever the pinned Ubuntu base ships (so it gets
# the distro's security patches), but ENFORCE A MINIMUM MAJOR VERSION at build time — the
# build fails rather than ship an unexpectedly old/downgraded gocryptfs. Floor: v2.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gocryptfs fuse3 \
 && MAJ="$(gocryptfs --version 2>&1 | sed -n 's/^gocryptfs v\{0,1\}\([0-9]\{1,\}\).*/\1/p')" \
 && { [ "${MAJ:-0}" -ge 2 ] || { echo "FATAL: gocryptfs >= 2 required, got: $(gocryptfs --version 2>&1)" >&2; exit 1; }; } \
 && rm -rf /var/lib/apt/lists/* \
 && echo "user_allow_other" >> /etc/fuse.conf
COPY packages/ops/package.json ./package.json
COPY --from=build /app/packages/ops/dist ./dist
COPY packages/shared/package.json ./node_modules/@elsedesk/shared/package.json
COPY --from=build /app/packages/shared/dist ./node_modules/@elsedesk/shared/dist
# Runs as root (needs FUSE mount + the docker socket). Reaped by Docker's init.
CMD ["node", "dist/index.js"]
