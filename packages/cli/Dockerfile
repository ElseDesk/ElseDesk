# The setup CLI image. Same zero-JS-dependency multi-stage as the other services.
# Used mainly for `setup` (interactive passwords → hashes + .env), which needs no Docker.
# `tar` (for backup) is already in the base image.
FROM node:22.23.1-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/cli/package.json packages/cli/
RUN npm ci --no-audit --no-fund
COPY packages/shared/ packages/shared/
COPY packages/cli/ packages/cli/
RUN npm run build -w @elsedesk/cli

FROM node:22.23.1-slim AS run
WORKDIR /app
COPY packages/cli/package.json ./package.json
COPY --from=build /app/packages/cli/dist ./dist
COPY packages/shared/package.json ./node_modules/@elsedesk/shared/package.json
COPY --from=build /app/packages/shared/dist ./node_modules/@elsedesk/shared/dist
ENTRYPOINT ["node", "dist/index.js"]
