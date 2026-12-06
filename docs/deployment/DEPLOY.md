# Deployment — one VPS, Docker Compose, nginx in front

This is the whole production story for this repository: **one Linux VM**, the two
app images built from their own Dockerfiles, Postgres 16 and Redis 7 as containers
on the same private network, and nginx as the only thing exposed to the internet.

Nothing here is hypothetical: every path, port and variable name below was read
from the repository (`docker-compose.yml`, `backend/Dockerfile`,
`backend/Dockerfile.migrate`, `frontend/Dockerfile`, `backend/.env.example`,
`frontend/.env.example`). Where a value is the operator's to choose, the file says
so instead of guessing.

---

## 0. The box this targets

| | |
|---|---|
| Plan | 2 vCPU / 4 GB RAM / 80 GB NVMe / 2 TB traffic |
| OS | **Ubuntu 24.04 LTS** (not AlmaLinux — SELinux blocks Docker bind mounts without `:z`) |
| Provider | ADK Media VPS Starter (Casablanca), or any equivalent VM |

Measured footprint at rest: Next standalone ~250 MB, Express ~200 MB, Postgres
~250 MB (tuned), Redis ~60 MB, nginx + OS ~200 MB → **~1 GB of 4 GB**.

`next build` peaks at 1.5–3 GB. That is why the swap step below is not optional,
and why building on a 2 GB plan is not supported.

---

## 1. What has to exist before the first deploy

- [ ] A domain with an `A` record pointing at the VM's IPv4.
- [ ] The VM reachable on 22, 80 and 443.
- [ ] `backend/.env` filled from `backend/.env.example` (secrets below).
- [ ] A root `.env` with the four compose-level values.
- [ ] `deploy/secrets/next_server_actions_key` (one base64 AES key, generated once).

### Generated once, then never changed

Never regenerate these on a running deployment. Each one silently invalidates
something a user is holding:

| Value | Failure if you rotate it |
|---|---|
| `PASETO_PRIVATE_KEY` / `PASETO_PUBLIC_KEY` | every session is logged out |
| `AUTH_PEPPER` | every password hash stops matching |
| `MFA_ENCRYPTION_KEY` / `MFA_KEY_V1` | every enrolled TOTP secret is unreadable |
| `CSRF_SECRET` | every open form starts failing CSRF |
| `INTERNAL_ACTION_SECRET` | server-to-server calls start returning 401 |
| `RATE_LIMIT_KEY_SECRET` | rate-limit buckets are renamed; counters reset |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | deployed Server Actions fail to decrypt |

```bash
# 48-byte random strings (AUTH_PEPPER, CSRF_SECRET, INTERNAL_ACTION_SECRET,
# MFA_ENCRYPTION_KEY / MFA_KEY_V1, RATE_LIMIT_KEY_SECRET)
openssl rand -base64 48

# Server Actions key — the file's own note requires 16, 24 or 32 bytes
mkdir -p deploy/secrets
openssl rand -base64 32 > deploy/secrets/next_server_actions_key

# PASETO v4 is Ed25519. Keep the single-line "\n"-escaped PEM format that
# backend/.env.example shows; do not paste real newlines.
openssl genpkey -algorithm ed25519 -out paseto-private.pem
openssl pkey -in paseto-private.pem -pubout -out paseto-public.pem
```

`frontend/.env` stays a **local development** file. Production values arrive
through the compose file, so no secret is baked into the frontend image.

---

## 2. Prepare the VM

```bash
ssh root@<IP>

apt update && apt upgrade -y
apt install -y ufw fail2ban unattended-upgrades git curl ca-certificates

adduser deploy
usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
systemctl enable --now fail2ban
dpkg-reconfigure -plow unattended-upgrades

# 2 GB swap: next build on 4 GB does not survive without it
fallocate -l 2G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
sysctl -w vm.swappiness=10 && echo 'vm.swappiness=10' >> /etc/sysctl.conf
```

Docker:

```bash
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
# log out and back in as deploy, then:
docker compose version
```

---

## 3. The root `.env` (compose interpolation only)

Create `/home/deploy/topos/.env` — **not** committed, listed in `.gitignore`:

```bash
POSTGRES_PASSWORD=<openssl rand -base64 24>
REDIS_PASSWORD=<openssl rand -base64 24>
PUBLIC_ORIGIN=https://topos.tondomaine.ma
INTERNAL_ACTION_SECRET=<the same value as backend/.env>
```

`PUBLIC_ORIGIN` is the single source of truth for the public URL: the compose file
derives `APP_URL`, `CORS_ORIGIN`, `NEXT_PUBLIC_APP_URL` and
`NEXT_PUBLIC_API_URL` from it, which is what makes `backend/.env.example`'s
requirement — *`APP_URL` must equal the frontend's `NEXT_PUBLIC_APP_URL`* — true by
construction instead of by discipline.

---

## 4. `backend/.env`

```bash
cp backend/.env.example backend/.env
```

Values that **must** differ from the example:

| Key | Production value | Why |
|---|---|---|
| `NODE_ENV` | `production` | guards below only apply here |
| `TRUST_PROXY` | `1` (compose overrides it anyway) | one hop: the nginx container |
| `ENABLE_TEST_ROUTES` | `false` | test routes are production-refused |
| `APP_URL` | `https://<domain>` | **https or the API refuses to boot** |
| `CORS_ORIGIN` | `https://<domain>` | one origin, no trailing slash |
| `REDIS_REQUIRED` | `true` | fail closed if Redis is missing |
| `DATABASE_URL` / `REDIS_URL` | set by compose | service names, not `127.0.0.1` |
| `WEBAUTHN_RP_ID` | `<domain>` | **required in production** (passkeys) |
| `SMTP_*` | real mailbox | password reset and invitations |
| `ALLOW_DEMO_SEED` | `false` | demo accounts are opt-in only |

`TOKEN_ACCESS_TTL` / `TOKEN_REFRESH_TTL` are policy values documented in the
example file; this guide does not change them.

### Quoting in `backend/.env`

Compose reads this file, and it agrees with the application's own `dotenv`:

- `env_file:` strips surrounding quotes (`"true"` → `true`, `'sq'` → `sq`) and
  resolves `\n` escapes. So `ALLOW_DEMO_SEED="true"` and
  `PASETO_PRIVATE_KEY="...\n..."` mean what they look like, and the PEM format
  note above holds.
- The exception is a value with a quoted segment followed by more text —
  `SMTP_FROM="Name" <a@b>` — which compose **refuses to parse** and aborts
  before starting anything. Quote the whole value instead:
  `SMTP_FROM='"Name" <a@b>'`.

**`docker run --env-file backend/.env <image>` does not behave this way.** It
strips nothing: `"true"` arrives as the five characters `"true"`, `\n` stays two
characters, and `"secret"` keeps its quotes. The application then fails its own
env validation (`ALLOW_DEMO_SEED`) or authenticates with a quoted password.
Compose is the supported path; if you must run the image directly, pass `-e`
flags explicitly (`-e` wins over `--env-file`).

---

## 5. Start in dependency order

The order matters for one concrete reason: nginx cannot start with a
`ssl_certificate` pointing at a file that does not exist yet, and the API cannot
start with a non-https `APP_URL`.

```bash
cp deploy/nginx/conf.d/site.conf deploy/nginx/conf.d/site.conf.bootstrap   # keep the original
sed -i "s/REPLACE_WITH_DOMAIN/topos.tondomaine.ma/" deploy/nginx/conf.d/site.conf
mkdir -p deploy/letsencrypt deploy/certbot-www

docker compose -f docker-compose.prod.yml up -d nginx      # HTTP only, ACME path
docker run --rm \
  -v "$PWD/deploy/letsencrypt:/etc/letsencrypt" \
  -v "$PWD/deploy/certbot-www:/var/www/certbot" \
  certbot/certbot certonly --webroot -w /var/www/certbot \
  -d topos.tondomaine.ma --email <you>@example.ma --agree-tos -n
```

Now install the TLS config and reload:

```bash
sed -i "s/REPLACE_WITH_DOMAIN/topos.tondomaine.ma/" deploy/nginx/tls.conf
cp deploy/nginx/tls.conf deploy/nginx/conf.d/site.conf
docker compose -f docker-compose.prod.yml exec nginx nginx -t
docker compose -f docker-compose.prod.yml exec nginx nginx -s reload
```

Then build, migrate, run:

```bash
./deploy.sh          # or, step by step:
# docker compose -f docker-compose.prod.yml build
# docker compose -f docker-compose.prod.yml run --rm migrate
# docker compose -f docker-compose.prod.yml up -d
```

`chmod +x deploy.sh deploy/backup-db.sh` once, after the clone.

---

## 6. Verify

```bash
curl -f https://<domain>/api/health
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend
```

Through the browser, in this order:

1. `/` loads over https with a valid certificate.
2. Sign-up and sign-in work (PASETO cookies, CSRF).
3. A password-reset request arrives, and the link opens on the real domain
   (this is what `APP_URL` drives).
4. An avatar upload succeeds and survives `docker compose restart backend`
   (that proves the `uploads` volume is real, not the container filesystem).

---

## 7. Operations

| Task | Command |
|---|---|
| Update | `./deploy.sh` |
| Backups | `crontab -e` → `0 3 * * * /home/deploy/topos/deploy/backup-db.sh >> /var/log/topos-backup.log 2>&1` |
| Logs | `docker compose -f docker-compose.prod.yml logs -f --tail=100 backend` |
| Restart one service | `docker compose -f docker-compose.prod.yml restart backend` |
| Certificate renewal | `docker run --rm -v "$PWD/deploy/letsencrypt:/etc/letsencrypt" -v "$PWD/deploy/certbot-www:/var/www/certbot" certbot/certbot renew --webroot -w /var/www/certbot` then reload nginx |
| Disk check | `docker system df` — image build cache is the usual culprit on 80 GB |

### Restore from `deploy/backup-db.sh`

```bash
docker compose -f docker-compose.prod.yml stop backend frontend
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U postgres -d app-starter --clean --if-exists < ~/backups/app-starter-<stamp>.dump
docker compose -f docker-compose.prod.yml start backend frontend
```

---

## 8. Known limits — read before promising anything

1. **`NEXT_PUBLIC_*` is frozen at build time.** Changing the domain means
   `docker compose build frontend`, not a restart. This is a Next.js constraint,
   not a choice made here.
2. **One instance.** Scaling to two frontends needs sticky sessions or external
   session storage, plus the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` — the repo
   supports it, this guide does not set it up.
3. **Rate limiting is per client, signed by Next.js.** The address-keyed limiters
   key on a client identity the Next.js server signs with `INTERNAL_ACTION_SECRET`
   (`x-client-ip` + signature, 120 s window), so a forged `X-Forwarded-For` buys
   nothing and each client gets its own bucket. This superseded the platform-wide
   bucket described in `threat_model.md` §1.3 — first because every address-keyed
   limiter had degenerated to a single bucket (`"[object Object]"`, corrected in
   Turn 333), then with a 10/hour per-client budget on the password-reset pair
   (Turn 357). **The remaining dependency is the ingress**: the address Next.js
   signs comes from `x-real-ip`, so a proxy that does not set it makes every
   caller share the Next.js server's address. Verify that header before trusting
   per-client limits.
4. **No CI.** Builds happen on the box (`./deploy.sh`) or wherever you run it.
   There is no image registry and no zero-downtime swap.
5. **Postgres and Redis are containers on the app host.** Correct at this size,
   wrong the moment the database must outlive a rebuild: then move to a managed
   instance and change `DATABASE_URL` only.
6. **No object storage.** `public/uploads` is a Docker volume on this disk. Back
   it up (step 7) or the avatars go with the VM.
7. **Sentry is integrated but off.** The code is complete on both sides — `init`,
   the error handler, the three Next.js configs, and `beforeSend` redaction that
   drops cookies, the bearer token, the internal action secret, the CSRF token and
   the signed client identity. `Sentry.init({ dsn: '' })` is the SDK's off switch,
   so nothing is reported until credentials are supplied. The stack does **not**
   need them to run; see section 10 when you want it on.

---

## 10. Turning Sentry on

Five values, and they are not interchangeable. Backend and frontend read
different ones, and the frontend reads two.

| Variable | File | Purpose |
|---|---|---|
| `SENTRY_DSN` | `backend/.env` | where the API reports |
| `NEXT_PUBLIC_SENTRY_DSN` | `frontend/.env.local` (or the build args) | where the **browser** reports |
| `SENTRY_DSN` | `frontend/.env.local` | where the Next.js server and edge runtime report |
| `SENTRY_ORG` | build environment | source-map upload |
| `SENTRY_PROJECT` | build environment | source-map upload |
| `SENTRY_AUTH_TOKEN` | build environment | source-map upload |

**Set `SENTRY_ORG`, `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` together.** Setting
the token alone — the one name that looks like the only secret needed — points the
upload at the placeholders in `frontend/next.config.mjs`, an organisation and a
project that do not exist. Locally `silent` hides that; in CI it fails the build.
`next.config.mjs` now refuses to build in that state and names the missing
variable. Setting org and project *without* a token is fine: the upload is skipped.

The DSN is not a secret in the same sense — it identifies a project and is exposed
to browsers by design — but `SENTRY_AUTH_TOKEN` is: it must stay in the build
environment and never reach a `NEXT_PUBLIC_*` variable.

### The `/monitoring` path must stay out of the session gate

The browser SDK does not post errors straight to Sentry. `tunnelRoute: "/monitoring"`
in `frontend/next.config.mjs` makes it post them to **this application**, which the
generated rewrite then proxies to Sentry server-side. Two consequences:

1. **`/monitoring` must not be gated by authentication middleware.** It matched the
   matcher in `frontend/proxy.js` at first, so every frontend event was answered
   `307 Location: /auth/login` — and a 307 preserves the method, so the browser
   re-posted the envelope to the login page and **no browser event ever arrived**.
   The fix is the `monitoring(?:/|$)` alternative in that matcher; it is asserted by
   `frontend/__tests__/app/sentry-tunnel-matcher.test.js`. If that exclusion is ever
   dropped, Sentry goes silent for the browser with nothing in any log to say why.
2. **A proxy in front of the frontend must forward the path**, and `next start`
   must be the process serving it — the rewrite exists only in the built server.

Verify after the first deploy by triggering one handled error and confirming it
arrives with no `authorization` header attached. Delivery was confirmed for both
projects on 2026-11-23, but two privacy checks are still open: cookie redaction is
**partial** (filtering matches cookie *names* by substring, so a cookie whose name
contains no sensitive term such as `auth`, `token` or `csrf` is left in clear), and
the redaction of custom credential headers has **not** been verified against an
event that actually carries them. `/threat-model` therefore records the control as
unmet until both are closed; do not flip it on the strength of delivery alone.

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| API container exits immediately, log says `APP_URL` | not https, or points at localhost | fix `PUBLIC_ORIGIN` in root `.env` |
| API exits with `RATE_LIMIT_KEY_SECRET` | placeholder value in production | generate a real 48-byte secret |
| 502 from nginx | frontend/backend not up | `docker compose ps`, then logs |
| 503 from nginx | still the bootstrap config | install `tls.conf` (step 5) |
| Login works, password reset e-mail never arrives | SMTP blocked or wrong | test port 587 from the VM; check SPF/DKIM |
| Build killed (exit 137) | out of memory | swap enabled? build with the stack stopped |
| `prisma` error during migrate | Postgres not healthy yet | `docker compose ps`, wait, rerun |
| `docker compose` refuses to start: `unexpected character "\"" in variable name` | `backend/.env` has a value that starts with a double quote, typically a display name: `SMTP_FROM="Name" <a@b>"` | dotenv is stricter than the app's own parser. Wrap the **whole** value in single quotes, exactly as `backend/.env.example` does: `SMTP_FROM='"Name" <a@b>'` |
| API exits with a Zod error naming `ALLOW_DEMO_SEED` (or SMTP auth fails with an obviously correct password) | the image was started with `docker run --env-file backend/.env`, which keeps the quotes that compose strips — see §4 | run it through `docker compose`; if you need `docker run`, pass `-e ALLOW_DEMO_SEED=false` and the rest explicitly |
| API exits with `ERR_MODULE_NOT_FOUND` for a file under `/app/prisma/` | `src` imports from outside itself; the image must carry that file | already handled in `backend/Dockerfile`; re-check it if a new cross-directory import is added |
| Frontend build fails mentioning `SENTRY_AUTH_TOKEN` and a missing org or project | only the token was set — see §10 | set `SENTRY_ORG` and `SENTRY_PROJECT` too, or unset the token |
| Sentry receives no events although the DSNs are set | the DSN reached the image as a build arg, not runtime | `NEXT_PUBLIC_*` is frozen at build time (§8.1): rebuild the frontend image |

## 11. Staging and test accounts

Approved 2026-12-06. The rule this section exists to enforce: **staging never
holds real student personal data.**

### Separate everything

Staging is its own stack, not a mode of production:

- its own database (`topos_staging`), its own volume, its own `ALLOW_DEMO_SEED`;
- its own `APP_URL` and its own hostname — never the production origin, because
  `APP_URL` is what the suspension-appeal and password-reset links are built from
  and a shared value would mail production users staging links;
- its own `CSRF_SECRET`, `AUTH_PEPPER`, `INTERNAL_ACTION_SECRET`,
  `RATE_LIMIT_KEY_SECRET` and PASETO keypair. **Never copy production secrets
  into staging**; a staging leak must not be a production leak.

### Creating accounts

Two ways, both deliberate:

1. **Demo accounts** — `ALLOW_DEMO_SEED=true` on a one-shot `npm run seed:demo`,
   then set it back to `false`. It is `false` by default and the app refuses to
   start in production with demo seeding enabled. These accounts have generated
   names and `@example.com` addresses that cannot receive mail.
2. **Invitations** — the ordinary invitation flow, sent to a mailbox you control.
   This is the only path that exercises real sign-in, and it is the one to use
   when verifying anything auth-related.

**Never** copy a production database dump into staging to "have realistic data".
Grades, enrollments and appeal threads are personal data; a copy makes staging a
second place to breach, and it is not covered by the retention rules that apply
to production.

### Fixtures

Generate them. Roster imports in staging use synthetic CSVs built from a name
list, not an export from the school. If a defect only reproduces against real
data, reproduce it against a **minimised, anonymised extract** agreed with the
data owner — and delete it when the investigation closes.

### Test routes

`ENABLE_TEST_ROUTES` stays `false` everywhere except a local development
machine. When it is `true` the app exposes seeding endpoints under
`/api/auth/test/*`, and they are reachable only when `NODE_ENV !== 'production'`.
A staging box that sets it is a staging box anyone can seed; that is acceptable
only if nothing real is in it — which the rules above guarantee.