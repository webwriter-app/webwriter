# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
COPY @webwriter/ ./@webwriter/
RUN bun install --frozen-lockfile

FROM dependencies AS frontend
WORKDIR /app/@webwriter/domeditor
ARG VITE_APP_ORIGIN
ARG VITE_EDITOR_ORIGIN
RUN test -n "$VITE_APP_ORIGIN" && test -n "$VITE_EDITOR_ORIGIN" && npm run build

FROM dependencies AS runtime-dependencies
RUN rm -rf node_modules @webwriter/*/node_modules \
    && bun install --frozen-lockfile --production \
    && mkdir -p @webwriter/domeditor/node_modules

FROM node:24-bookworm-slim AS backend
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /var/lib/webwriter
WORKDIR /app/@webwriter/domeditor
COPY --from=runtime-dependencies /app/node_modules/ /app/node_modules/
COPY --from=runtime-dependencies /app/@webwriter/domeditor/node_modules/ ./node_modules/
COPY @webwriter/domeditor/package.json ./
COPY @webwriter/domeditor/dev-server/server.mjs \
     @webwriter/domeditor/dev-server/distribution.mjs \
     @webwriter/domeditor/dev-server/live-signaling.mjs \
     @webwriter/domeditor/dev-server/admin.html ./dev-server/
COPY @webwriter/domeditor/src/live-session-permissions.js \
     @webwriter/domeditor/src/widget-grouping.js \
     @webwriter/domeditor/src/distribution.js \
     @webwriter/domeditor/src/distribution-validation.js \
     @webwriter/domeditor/src/authored-id-references.js \
     @webwriter/domeditor/src/domdoc-codec.ts \
     @webwriter/domeditor/src/editor-artifacts.ts \
     @webwriter/domeditor/src/print-class.js \
     @webwriter/domeditor/src/example-documents.json ./src/
COPY @webwriter/domeditor/examples/subjects/ ./examples/subjects/
RUN node -e "import('./dev-server/server.mjs')"
USER node
ENV NODE_ENV=production
CMD ["node", "dev-server/server.mjs", "--private-testing"]

FROM nginx:stable-alpine AS proxy
COPY --from=frontend /app/@webwriter/domeditor/dist/ /usr/share/nginx/html/
# Use the same routing and origin separation as the manual deployment. Docker
# publishes container port 8443 only on the configured host VPN address.
COPY @webwriter/domeditor/dev-server/private-testing.nginx.conf.example /tmp/private-testing.conf
RUN mkdir -p /etc/nginx/templates \
    && sed -e 's/listen 100.100.100.10:443 ssl;/listen 8443 ssl;/g' \
           -e 's/authors.vpn.example/${WEBWRITER_APP_HOST}/g' \
           -e 's/content.vpn.example/${WEBWRITER_EDITOR_HOST}/g' \
           -e 's|/srv/webwriter-private/app/dist|/usr/share/nginx/html|g' \
           /tmp/private-testing.conf > /etc/nginx/templates/default.conf.template \
    && rm /tmp/private-testing.conf
