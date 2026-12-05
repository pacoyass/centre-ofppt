/* eslint-disable no-console */
import 'dotenv/config';
/**
 * Audit verification driver v3 — limiter-light: NO registrations (verify-email
 * limiter exhausted by earlier probes). Uses seeded accounts only.
 * Claim 1 receipts already captured live in run #2 (see report).
 */
const BASE = process.env.AUDIT_BASE || 'http://localhost:5001';
const ORIGIN = 'http://localhost:3000';
const SUPER_EMAIL = 'e2e-superadmin@test.com';
const USER_EMAIL = 'e2e-existing@test.com';
const PW = 'TestP@ss123!';
const REGISTER = process.env.AUDIT_REGISTER === '1';

const results = [];
function record(name, expected, got, verdict) {
  results.push({ name, expected, got, verdict });
  console.log(`\n=== ${name} ===`);
  console.log(`  expected : ${expected}`);
  console.log(`  got      : ${got}`);
  console.log(`  VERDICT  : ${verdict}`);
}
const truth = (name, cond, expected, got) =>
  record(name, expected, got, cond ? 'CONFIRMED-BROKEN' : 'REFUTED');

const anon = 'audit-' + Math.random().toString(36).slice(2);

function jarString(cookies) {
  return Object.entries({ ...cookies, 'ps-anon-id': anon })
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function csrfFor(cookies) {
  const hs = await fetch(BASE + '/api/auth/csrf', {
    headers: { Cookie: jarString(cookies), 'x-action-secret': process.env.INTERNAL_ACTION_SECRET || '' },
  });
  if (!hs.ok) throw new Error('csrf handshake failed: ' + hs.status);
  const { csrfToken } = await hs.json();
  const csrfCookie = hs.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('ps-csrf-token='));
  return { csrfToken, csrfCookie };
}

async function req(method, path, { body, cookies = {}, bearer } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, Referer: ORIGIN + '/x' };
  if (bearer) headers['Authorization'] = 'Bearer ' + bearer;
  let jar = { ...cookies };
  if (method !== 'GET') {
    const { csrfToken, csrfCookie } = await csrfFor(jar);
    headers['x-csrf-token'] = csrfToken;
    if (csrfCookie) jar['ps-csrf-token'] = csrfCookie.split('=')[1];
  }
  headers['Cookie'] = jarString(jar);
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { /* none */ }
  return { status: res.status, data, setCookies: res.headers.getSetCookie ? res.headers.getSetCookie() : [] };
}

async function login(email, password) {
  const res = await req('POST', '/api/auth/login', { body: { email, password, fingerprint: 'audit-fp' } });
  if (res.data?.status !== 'success') throw new Error('login failed: ' + JSON.stringify(res.data));
  const jar = {};
  for (const c of res.setCookies) jar[c.split('=')[0]] = c.split('=')[1];
  return { access: res.data.data.accessToken, refresh: jar.refreshToken, raw: res.data.data };
}

const superAdmin = await login(SUPER_EMAIL, PW);
console.log('superadmin logged in, role =', superAdmin.raw.user.role);
const user = await login(USER_EMAIL, PW);
console.log('user logged in, role =', user.raw.user.role, 'id =', user.raw.user.id);

// CLAIM 2 — webhook creation gated by requireActiveSubscription
{
  const mk = await req('POST', '/api/webhooks', {
    bearer: superAdmin.access,
    body: { url: 'https://webhook.site/audit-probe', events: ['user.created'] },
  });
  const list = await req('GET', '/api/webhooks', { bearer: superAdmin.access });
  truth(
    '2 webhook creation (SUPERADMIN, no Subscription row)',
    mk.status === 402 && /subscription/i.test(mk.data?.message || ''),
    '402 "Active subscription required" -> creation impossible for everyone',
    `${mk.status} ${JSON.stringify(mk.data)} | GET list: ${JSON.stringify(list.data?.data || list.data)}`,
  );
}

// CLAIM 3 — push subscribe flat vs nested
{
  const flat = await req('POST', '/api/auth/mfa/push/subscribe', {
    bearer: superAdmin.access,
    body: { endpoint: 'https://fcm.googleapis.com/fcm/send/audit-probe', keys: { p256dh: 'BProbeP256dhKey', auth: 'AuditAuthKey' } },
  });
  const nested = await req('POST', '/api/auth/mfa/push/subscribe', {
    bearer: superAdmin.access,
    body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/audit-probe', keys: { p256dh: 'BProbeP256dhKey', auth: 'AuditAuthKey' } } },
  });
  truth(
    '3 push subscribe (flat schema shape)',
    flat.status === 400 && /Invalid subscription/i.test(flat.data?.message || ''),
    '400 "Invalid subscription object"',
    `${flat.status} ${JSON.stringify(flat.data)}`,
  );
  record(
    '3b push subscribe (nested controller shape)',
    nested.status === 400 ? '400 -> NO payload works' : 'unexpected',
    `${nested.status} ${JSON.stringify(nested.data)}`,
    nested.status === 400 ? 'CONFIRMED-BROKEN' : 'REFUTED',
  );
}

// CLAIM 4 — admin role change (roleId vs role enum) + superadmin twin
{
  const roleId = await req('PATCH', `/api/admin/users/${user.raw.user.id}/role`, {
    bearer: superAdmin.access, body: { roleId: '00000000-0000-0000-0000-000000000000' },
  });
  record(
    '4a admin role change w/ {roleId} (what frontend/controllers send)',
    roleId.status === 400 && /Role must be/i.test(roleId.data?.message || '') ? '400 schema mismatch' : 'inspect',
    `${roleId.status} ${JSON.stringify(roleId.data)}`,
    roleId.status === 400 && /Role must be/i.test(roleId.data?.message || '') ? 'CONFIRMED-BROKEN' : 'REFUTED',
  );
  const roles = await req('GET', '/api/superadmin/roles', { bearer: superAdmin.access });
  const adminRole = (roles.data?.data || []).find((r) => r.name === 'ADMIN');
  const twin = adminRole
    ? await req('PATCH', `/api/superadmin/users/${user.raw.user.id}/role`, { bearer: superAdmin.access, body: { roleId: adminRole.id } })
    : null;
  record(
    '4b superadmin twin /superadmin/users/:id/role w/ {roleId}',
    twin && twin.status === 200 ? '200 (wired endpoint works)' : 'inspect',
    twin ? `${twin.status} ${JSON.stringify(twin.data).slice(0, 140)}` : 'role not found',
    twin && twin.status === 200 ? 'CONFIRMED (twin works; admin twin dead)' : 'REFUTED',
  );
}

// CLAIM 5 — revoke all other sessions
{
  const probe = await req('DELETE', '/api/auth/devices', {
    bearer: user.access, cookies: { refreshToken: user.refresh }, body: {},
  });
  truth(
    '5 revoke-all-other-devices (frontend payload {})',
    probe.status === 400 && /session id/i.test(probe.data?.message || ''),
    '400 "At least one session ID is required"',
    `${probe.status} ${JSON.stringify(probe.data)}`,
  );
  const alt = await req('DELETE', '/api/auth/sessions', {
    bearer: user.access, cookies: { refreshToken: user.refresh },
  });
  record(
    '5b revoke-all via DELETE /api/auth/sessions (unwired surface)',
    alt.status === 200 ? '200 N revoked' : 'inspect',
    `${alt.status} ${JSON.stringify(alt.data).slice(0, 140)}`,
    alt.status === 200 ? 'CONFIRMED (working endpoint unused by frontend)' : 'REFUTED',
  );
}

// CLAIM 6 — refresh() high-risk branch: fingerprint drift + REAL IP change via IPv4/IPv6 loopback
{
  const http = await import('node:http');
  const post = (host, family, cookie, payload) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify(payload);
      const r = http.request(
        {
          host, port: 5000, path: '/api/auth/refresh', method: 'POST', family,
          headers: {
            'Content-Type': 'application/json', Origin: ORIGIN, Referer: ORIGIN + '/x',
            Cookie: cookie, 'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, text: b })); },
      );
      r.on('error', reject);
      r.write(body);
      r.end();
    });

  // rotate once from IPv4 loopback with fingerprint A
  const hs = await csrfFor({ refreshToken: user.refresh });
  const cookieA = `ps-anon-id=${anon}; ps-csrf-token=${hs.csrfCookie ? hs.csrfCookie.split('=')[1] : ''}; refreshToken=${user.refresh}`;
  const r1 = await post('127.0.0.1', 4, cookieA, { fingerprint: 'fp-device-A', mode: 'rotate' });
  const r1data = JSON.parse(r1.text);
  console.log('\n[claim 6] rotate on IPv4/fp-A:', r1.status, r1data?.status);
  if (!r1data?.data?.refreshToken) throw new Error('rotate failed: ' + r1.text.slice(0, 200));
  const fpA = r1data.data.refreshToken;

  // now from IPv6 loopback (::1) with fingerprint B -> fingerprint AND ip both change
  let r2;
  try {
    r2 = await post('::1', 6, `ps-anon-id=${anon}; refreshToken=${fpA}`, { fingerprint: 'fp-device-B', mode: 'rotate' });
  } catch (e) {
    r2 = { status: 0, text: 'IPv6 transport failed: ' + e.message };
  }
  record(
    '6 refresh w/ fingerprint drift + real IP change (::1 vs 127.0.0.1)',
    r2.status === 500 ? '500 = ReferenceError confirmed' : r2.status === 401 ? '401 = clean high-risk rejection (bug refuted)' : 'inspect',
    `${r2.status} ${String(r2.text).slice(0, 220)}`,
    r2.status === 500 ? 'CONFIRMED' : r2.status === 401 ? 'REFUTED' : 'INCONCLUSIVE',
  );
  if (r2.status === 500) {
    const r3 = await req('POST', '/api/auth/refresh', { cookies: { refreshToken: fpA }, body: { fingerprint: 'fp-device-B', mode: 'rotate' } });
    console.log('\n[claim 6 follow-up] replay of drift token after 500:', r3.status, JSON.stringify(r3.data));
  }
}

console.log('\n================ SUMMARY ================');
for (const r of results) console.log(`${r.verdict.padEnd(46)} | ${r.name} | ${r.got.slice(0, 100)}`);
const nBroken = results.filter((r) => r.verdict.startsWith('CONFIRMED')).length;
console.log(`\n${nBroken}/${results.length} probes CONFIRMED broken`);
