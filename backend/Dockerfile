# Runtime image. Prisma ORM 7 requires Node 22.18+/24.11+.
FROM node:24-alpine AS builder

WORKDIR /app

RUN apk add --no-cache python3 make g++ openssl

COPY package*.json ./
COPY prisma.config.js ./
COPY prisma ./prisma/
RUN npm ci

# Generate the Prisma ORM 7 client into node_modules/.prisma/client.
# `prisma.config.js` resolves DATABASE_URL while the config loads, so generate
# needs a syntactically valid placeholder; no connection is opened.
RUN DATABASE_URL="postgresql://postgres:postgres@localhost:5432/ofppt-issam" \
  npx prisma generate --config ./prisma.config.js

# `npm prune` can treat node_modules/.prisma as extraneous and delete the freshly
# generated client, so it is parked outside node_modules for the prune and put
# back afterwards.
RUN cp -a node_modules/.prisma /tmp/prisma-generated
RUN npm prune --omit=dev --omit=peer
RUN rm -rf node_modules/.prisma && cp -a /tmp/prisma-generated node_modules/.prisma && rm -rf /tmp/prisma-generated

# `prisma` is a devDependency and is already dropped by the prune above. The
# remaining entries are Prisma's optional peer tooling, only needed while
# generating, which this project neither uses nor wants in the runtime image.
RUN rm -rf node_modules/prisma

COPY . .

FROM node:24-alpine AS runner

WORKDIR /app

RUN apk add --no-cache openssl wget

RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

COPY --from=builder --chown=appuser:appgroup /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:appgroup /app/package.json ./package.json
# `@prisma/client` requires node_modules/.prisma/client at import time, which the
# node_modules copy above already carries. The schema itself is not needed at
# runtime; migrations run from the separate one-shot migrate image.
COPY --from=builder --chown=appuser:appgroup /app/src ./src

# `src` reaches outside itself for exactly one file: `rbac-assertion.js` and
# `auth.middleware.js` both import `../../../prisma/role-catalogue.js`, which
# resolves to `/app/prisma/role-catalogue.js` at runtime. Without it the image
# builds cleanly and then dies on `npm run start:prod` with ERR_MODULE_NOT_FOUND
# before it ever listens.
#
# Only this file. The schema is not needed (migrations run from the separate
# one-shot migrate image) and the seed scripts are release tooling.
COPY --from=builder --chown=appuser:appgroup /app/prisma/role-catalogue.js ./prisma/role-catalogue.js

RUN mkdir -p logs public/uploads && chown appuser:appgroup logs public/uploads

ENV NODE_ENV=production
ENV PORT=5000
# Kept only so a misconfiguration fails loudly: this image has no Prisma CLI,
# so MIGRATE_ON_STARTUP=true makes the entrypoint exit with an error instead
# of silently skipping migrations. Migrations run as a separate one-shot job
# built from backend/Dockerfile.migrate.

EXPOSE 5000

# Liveness, not readiness: `/health/live` answers as long as the process is
# serving HTTP, so a Redis outage does not mark the container unhealthy and does
# not take it out of a rotation it can still serve from. `/health` stays the
# readiness signal, meant for a prober inside the network - it is deliberately
# not routed by nginx, so it never becomes a public endpoint.
#
# `wget` is installed above for this check; `--spider` sends HEAD, which Express
# answers from the same `app.get` route.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:5000/health/live || exit 1

USER appuser

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["npm", "run", "start:prod"]