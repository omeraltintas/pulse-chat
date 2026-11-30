FROM node:24-alpine

ARG GIT_SHA=dev
LABEL org.opencontainers.image.revision=$GIT_SHA

WORKDIR /app

RUN npm install -g pnpm@12.23.0

# Yalnızca manifestler: bağımlılık katmanı kaynak değişince bozulmasın.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/db/package.json packages/db/
COPY apps/gateway/package.json apps/gateway/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile --filter "@chat/gateway..."

COPY packages/protocol packages/protocol
COPY packages/db packages/db
COPY apps/gateway apps/gateway

RUN pnpm --filter @chat/protocol build \
 && pnpm --filter @chat/db build \
 && pnpm --filter @chat/gateway build

ENV NODE_ENV=production \
    PORT=3001 \
    GIT_SHA=$GIT_SHA

WORKDIR /app/apps/gateway

EXPOSE 3001

CMD ["node", "dist/server.js"]
