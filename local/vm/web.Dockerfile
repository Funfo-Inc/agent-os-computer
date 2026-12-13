# The web app as an image, for the local edition's VM (local/mac/vm).
# Build it from the repository root:
#
#   docker build -f local/vm/web.Dockerfile -t agent-os-web:local .
#
# One build serves every machine: the only per-machine value a build would
# bake in, the public sign-in key, is a stand-in that the container swaps for
# the real key when it starts (web-entrypoint.sh).
#
# The web app's own build needs more memory than a small Docker has (it was
# killed at 8 GB shared with other containers). `local/vm/build-web-image.sh`
# gets around that: it builds the web app on this machine first and passes
# `--build-arg NEXT_BUILD=prebuilt`, which packages that output instead of
# building again. What a build produces is the same either way: JavaScript.
ARG NEXT_BUILD=container

FROM node:22-bookworm-slim AS deps
WORKDIR /app
# The same pnpm the project is developed with: a newer major reads its settings from another place.
RUN npm install -g pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

FROM deps AS build-container
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT_STANDALONE=1 \
    RUNTIME_VM_PROVIDER=local \
    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55331 \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=agent-os-anon-key-set-when-the-container-starts \
    NEXT_PUBLIC_LOCAL_FRONT_DOOR=1
RUN node_modules/.bin/next build && rm -rf .next/cache

# The context already holds `.next`, built with the same settings.
# A standalone build carries the packages it needs, so packaging one needs no
# install here.
FROM node:22-bookworm-slim AS build-prebuilt
WORKDIR /app
COPY . .
RUN test -f .next/standalone/server.js

FROM build-${NEXT_BUILD} AS build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
# The standalone server, and what it serves as files: Next leaves the static
# chunks and public/ out of .next/standalone for a CDN, and server.js serves
# them when they are copied next to it.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/supabase/migrations ./supabase/migrations
# For a database older than the baseline: the migrations it is missing (migrate.mjs).
COPY --from=build /app/supabase/migrations-before-baseline ./supabase/migrations-before-baseline
COPY local/vm/migrate.mjs local/vm/web-entrypoint.sh ./local/vm/
# The migration runner's one package. The web app never imports it, so the
# standalone build leaves it out; this version is the lockfile's.
# A package.json of its own here, or npm takes the app's (one folder up) as the project.
RUN cd local/vm && printf '{"private":true}' > package.json \
    && npm install --no-save --no-package-lock --omit=dev pg@8.21.0 >/dev/null && npm cache clean --force >/dev/null 2>&1
# The image library (sharp) loads a compiled part made for the system it runs
# on, and a standalone build carries the one for the system it was built on.
# `build-web-image.sh` builds on a Mac, so the build brought the Mac's, and in
# this image sharp did not load: every route that imports it (the one that
# serves chat attachments) failed. When sharp does not load here, give it this
# image's own part, in the version the build has, and take the other out.
# A build made in the container already has the right one and is left alone.
RUN if [ -e node_modules/sharp ] && ! node -e 'require("sharp")' 2>/dev/null; then set -e; \
      sharp="$(ls -d node_modules/.pnpm/sharp@* | head -1)"; \
      version="${sharp##*/sharp@}"; version="${version%%_*}"; \
      mkdir /tmp/sharp && (cd /tmp/sharp && printf '{"private":true}' > package.json \
        && npm install --no-save --no-package-lock --omit=dev "sharp@$version" >/dev/null); \
      rm -rf "$sharp"/node_modules/@img/sharp-* node_modules/.pnpm/@img+sharp-*; \
      cp -R /tmp/sharp/node_modules/@img/sharp-* "$sharp/node_modules/@img/"; \
      rm -rf /tmp/sharp; npm cache clean --force >/dev/null 2>&1; \
      node -e 'require("sharp")'; \
    fi
EXPOSE 3100
CMD ["sh", "local/vm/web-entrypoint.sh"]
