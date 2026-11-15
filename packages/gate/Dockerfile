# The gate image. Multi-stage: build with the TypeScript compiler, then ship only the
# compiled JavaScript on a slim runtime with ZERO runtime dependencies (the gate uses
# only Node's standard library). Everything is built from readable source in this repo.

FROM node:22.23.1-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/gate/package.json packages/gate/
RUN npm ci --no-audit --no-fund
COPY packages/shared/ packages/shared/
COPY packages/gate/ packages/gate/
RUN npm run build -w @elsedesk/gate

FROM node:22.23.1-slim AS run
WORKDIR /app
ENV NODE_ENV=production
# The gate's own compiled code…
COPY packages/gate/package.json ./package.json
COPY --from=build /app/packages/gate/dist ./dist
# …and the shared package it imports, placed where Node resolves it. No npm at runtime,
# no node_modules beyond our own code: the password hash is Node's built-in scrypt.
COPY packages/shared/package.json ./node_modules/@elsedesk/shared/package.json
COPY --from=build /app/packages/shared/dist ./node_modules/@elsedesk/shared/dist
# Runs as root so it can read the status/creds files ops writes (mode 0600, root-owned)
# and write into the shared mailbox. The container is locked down in compose instead
# (all capabilities dropped, no-new-privileges, read-only rootfs) — see docker-compose.yml.
CMD ["node", "dist/index.js"]
