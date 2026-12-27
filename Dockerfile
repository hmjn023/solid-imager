FROM docker.io/oven/bun:1.5.0-debian AS builder

# Native dependency installers use Node.js.
RUN apt-get update \
    && apt-get install --no-install-recommends --yes nodejs ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
COPY package.json bun.lock .npmrc ./
COPY patches/ patches/
COPY apps/cli/package.json apps/cli/
COPY apps/desktop/package.json apps/desktop/
COPY apps/server/package.json apps/server/
COPY apps/xtracter/package.json apps/xtracter/
COPY packages/application/package.json packages/application/
COPY packages/backend/package.json packages/backend/
COPY packages/client/package.json packages/client/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/desktop-spa/package.json packages/desktop-spa/
COPY packages/i18n/package.json packages/i18n/
COPY packages/pixiv-client/package.json packages/pixiv-client/
COPY packages/ui/package.json packages/ui/
RUN HUSKY=0 bun install --frozen-lockfile

COPY ark.json tsconfig*.json ./
COPY packages/ packages/
COPY apps/server/ apps/server/
RUN bun run --cwd apps/server build:aot

FROM docker.io/library/debian:trixie-slim

RUN apt-get update \
    && apt-get install --no-install-recommends --yes ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 bun \
    && install -d -o bun -g bun /app/apps/server /home/bun/.cache

COPY --from=builder /build/apps/server/.output/server/imager-aot /usr/local/bin/imager-aot
WORKDIR /app/apps/server
ENV SOLID_IMAGER_HOME=/app/apps/server
USER bun
CMD ["/usr/local/bin/imager-aot"]
