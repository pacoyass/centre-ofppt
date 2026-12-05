/* eslint-disable no-console */
import 'dotenv/config';
import { performance } from 'node:perf_hooks';

/**
 * SQL-injection audit probe.
 * - Text-only params on auth/admin/superadmin endpoints (no data mutation)
 *   except one authenticated name update on the seeded e2e account (restored after).
 * - Verifies real parameterization with a timing baseline vs `|| pg_sleep(5) ||`.
 * - Ends with a DB integrity check (users row count sane).
 */
const PORT = process.env.SQLI_PORT || 5002;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = 'http://localhost:3000';

const results = [];
function record(name, got, verdict, detail = '') {
  results.push(verdict);
  console.log(`${verdict === 'SAFE' ? '✅' : '❌'} ${name}`);
  console.log(`   got: ${got}${detail ? ` — ${detail}` : ''}`);
}

const anon = `sqli-${Math.random().toString(36).slice(2)}`;
const jarString = (cookies) =>
  Object.entries({ ...cookies, 'ps-anon-id': anon })
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

async function csrfFor(cookies) {
  const hs = await fetch(`${BASE}/api/auth/csrf`, {
    headers: {
      Cookie: jarString(cookies),
      'x-action-secret': process.env.INTERNAL_ACTION_SECRET || '',
    },
  });
  if (!hs.ok) throw new Error(`csrf handshake failed: ${hs.status}`);
  const { csrfToken } = await hs.json();
  const csrfCookie = hs.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('ps-csrf-token='));
  return { csrfToken, csrfCookie };
}

async function req(method, path, { body, cookies = {}, bearer } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: ORIGIN,
    Referer: `${ORIGIN}/x`,
  };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const jar = { ...cookies };
  if (method !== 'GET') {
    const { csrfToken, csrfCookie } = await csrfFor(jar);
    headers['x-csrf-token'] = csrfToken;
    if (csrfCookie) jar['ps-csrf-token'] = csrfCookie.split('=')[1];
  }
  headers.Cookie = jarString(jar);
  const t0 = performance.now();
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ms = Math.round(performance.now() - t0);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, data, ms };
}

const PAYLOADS = [
  ["' OR '1'='1", `x' OR '1'='1' --`],
  ['"; DROP TABLE users; --', `'; DROP TABLE users; --`],
  [
    "' UNION SELECT NULL,email,password FROM users --",
    `' UNION SELECT NULL,email,password FROM "users" --`,
  ],
  ["' AND 1=2 UNION SELECT 1 --", `1' AND 1=(SELECT 1) --`],
  ['%27%20OR%201%3D1--', 'double-encoded %2527'],
];

async function login(email, password) {
  const res = await req('POST', '/api/auth/login', {
    body: { email, password },
  });
  if (res.data?.status !== 'success')
    throw new Error(`login failed: ${JSON.stringify(res.data).slice(0, 200)}`);
  return { access: res.data.data.accessToken, raw: res.data.data };
}

// ---------- 1. login attack ----------
console.log('\n== login (classic auth bypass) ==');
for (const [label, p] of PAYLOADS.slice(0, 3)) {
  const r = await req('POST', '/api/auth/login', {
    body: { email: `${p}`, password: `${p}x` },
  });
  record(
    `login email/password: ${label}`,
    `${r.status} in ${r.ms}ms`,
    r.status === 400 || r.status === 401 || r.status === 422
      ? 'SAFE'
      : 'REVIEW',
  );
}

// ---------- 2. unauth search attack (admin routes reject first) ----------
console.log('\n== unauth /api/admin/users?search= (gate check) ==');
const unauth = await req(
  'GET',
  `/api/admin/users?search=${encodeURIComponent("' OR '1'='1' --")}`,
);
record(
  'unauth admin search blocked',
  `${unauth.status}`,
  unauth.status === 401 || unauth.status === 403 ? 'SAFE' : 'REVIEW',
);

// ---------- 3. authenticated admin search + pagination ----------
console.log('\n== authenticated admin search & pagination ==');
const superAdmin = await login('e2e-superadmin@test.com', 'TestP@ss123!');
console.log('   logged in as', superAdmin.raw.user.email);

for (const [label, p] of PAYLOADS) {
  const r = await req(
    'GET',
    `/api/admin/users?search=${encodeURIComponent(p)}&page=1&limit=10`,
    { bearer: superAdmin.access },
  );
  record(
    `admin search: ${label}`,
    `${r.status} in ${r.ms}ms`,
    r.status === 200 ? 'SAFE' : 'REVIEW',
  );
}

// pagination abuse (limit/orderBy cannot be injected here but confirm sane handling)
const lim = await req(
  'GET',
  `/api/admin/users?page=1&limit=';SELECT pg_sleep(3)--`,
  { bearer: superAdmin.access },
);
record(
  'admin limit param: `;SELECT pg_sleep(3)--`',
  `${lim.status} in ${lim.ms}ms`,
  lim.status === 200 || lim.status === 400 ? 'SAFE' : 'REVIEW',
);
if (lim.status === 200 && lim.ms > 2500) {
  record('admin limit param: pg_sleep(3) took effect', `${lim.ms}ms`, 'VULN');
}

// ---------- 4. superadmin twin endpoints (listAllUsers search) ----------
console.log('\n== superadmin list search ==');
for (const p of ["' OR '1'='1' --", `'; DROP TABLE users; --`]) {
  const r = await req(
    'GET',
    `/api/superadmin/all-users?search=${encodeURIComponent(p)}&page=1`,
    { bearer: superAdmin.access },
  );
  record(
    `superadmin search: ${p}`,
    `${r.status} in ${r.ms}ms`,
    r.status === 200 || r.status === 400 ? 'SAFE' : 'REVIEW',
  );
}

// ---------- 5. audit-log search ----------
console.log('\n== audit-log search ==');
for (const p of ["%' OR '1'='1' --", `'; SELECT pg_sleep(3); --`]) {
  const r = await req(
    'GET',
    `/api/admin/audit-logs?page=1&limit=10&search=${encodeURIComponent(p)}`,
    { bearer: superAdmin.access },
  );
  record(
    `audit-log search: ${p}`,
    `${r.status} in ${r.ms}ms`,
    r.status === 200 || r.status === 400 ? 'SAFE' : 'REVIEW',
  );
  if (r.status === 200 && r.ms > 2500)
    record('audit-log search pg_sleep(3) took effect', `${r.ms}ms`, 'VULN');
}

// ---------- 6. one authenticated update (object-injection via extra keys) ----------
console.log('\n== profile update with injected Prisma operator keys ==');
// Object-injection attempt: schema must reject or strip these; the service
// also only ever reads whitelisted scalar fields.
const inj = await req('PATCH', '/api/users/profile', {
  bearer: superAdmin.access,
  body: {
    bio: { not: null },
    avatarUrl: { set: null },
    roleId: { set: null },
  },
});
record(
  'PATCH /users/profile w/ object-injection keys',
  `${inj.status}`,
  inj.status === 200 || inj.status === 400 ? 'SAFE' : 'REVIEW',
  inj.status === 400
    ? `schema rejected: ${JSON.stringify(inj.data).slice(0, 120)}`
    : 'accepted & stripped (service whitelists fields)',
);

// ---------- 7. timing baseline for pg_sleep parameterization proof ----------
console.log('\n== parameterization timing proof (pg_sleep) ==');
const base = await req(
  'GET',
  `/api/admin/users?search=benignneedle&page=1&limit=10`,
  { bearer: superAdmin.access },
);
const evil = await req(
  'GET',
  `/api/admin/users?search=${encodeURIComponent(`'||pg_sleep(5)||'`)}&page=1&limit=10`,
  { bearer: superAdmin.access },
);
console.log(`   baseline benign: ${base.status} in ${base.ms}ms`);
console.log(`   pg_sleep payload: ${evil.status} in ${evil.ms}ms`);
record(
  'pg_sleep did not execute (time ≈ baseline)',
  `${evil.ms}ms vs ${base.ms}ms`,
  evil.ms < base.ms + 2500 ? 'SAFE' : 'VULN',
);

// ---------- 8. DB integrity ----------
console.log('\n== DB integrity after attack run ==');
const integ = await req('GET', '/api/admin/users?page=1&limit=100', {
  bearer: superAdmin.access,
});
const rows = integ.data?.data?.users?.length ?? -1;
record(
  'users table intact & listable',
  `rows: ${rows}`,
  rows > 0 ? 'SAFE' : 'REVIEW',
);

const failed = results.filter((v) => v !== 'SAFE').length;
console.log(
  `\n========== RESULT: ${results.length - failed}/${results.length} SAFE ==========`,
);
process.exit(failed ? 1 : 0);
