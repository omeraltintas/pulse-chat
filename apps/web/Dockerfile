FROM node:24-alpine AS build

ARG GIT_SHA=dev

WORKDIR /app

RUN npm install -g pnpm@12.23.0

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/db/package.json packages/db/
COPY apps/web/package.json apps/web/
COPY apps/gateway/package.json apps/gateway/

RUN pnpm install --frozen-lockfile

COPY packages/protocol packages/protocol
COPY apps/web apps/web
COPY infra/nginx.conf infra/nginx.conf

RUN pnpm --filter @chat/protocol build \
 && pnpm --filter @chat/web build

FROM nginx:1.29-alpine

ARG GIT_SHA=dev
LABEL org.opencontainers.image.revision=$GIT_SHA

COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
