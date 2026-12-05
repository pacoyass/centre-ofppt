/* eslint-disable no-console */
import 'dotenv/config';
/**
 * Claims 1 & 6 verification against the ISOLATED server on :5001 (this repo's code).
 * Claim 1: account deletion — frontend payload vs schema.
 * Claim 6: refresh() high-risk branch — real IP change via IPv4/IPv6 loopback.
 */
const PORT = 5001;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = 'http://localhost:3000';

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
const jarString = (cookies) =>
  Object.entries({ ...cookies, 'ps-anon-id': anon }).map(([k, v]) => `${k}=${v}`).join('; ');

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
  const jar = { ...cookies };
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

async function login(email, password, fingerprint) {
  const res = await req('POST', '/api/auth/login', { body: { email, password, fingerprint } });
  if (res.data?.status !== 'success') throw new Error('login failed: ' + JSON.stringify(res.data));
  const jar = {};
  for (const c of res.setCookies) jar[c.split('=')[0]] = c.split('=')[1];
  return { access: res.data.data.accessToken, refresh: jar.refreshToken, raw: res.data.data };
}

const stamp = Date.now();
const probeEmail = `audit1-${stamp}@test.dev`;
const sacrificeEmail = `audit1b-${stamp}@test.dev`;
const pw = 'ProbeStr0ng!Pass99';

async function registerAndVerify(email) {
  const reg = await req('POST', '/api/auth/register', { body: { name: 'Audit', email, password: pw } });
  if (reg.status !== 201) throw new Error('register failed: ' + JSON.stringify(reg.data));
  const t = await fetch(BASE + `/api/auth/test/verification-token/${email}`).then((r) => r.json());
  const v = await req('POST', '/api/auth/verify-email', { body: { token: t.token } });
  if (v.status !== 200) throw new Error('verify failed: ' + JSON.stringify(v.data));
}

console.log('setup: registering 2 fresh accounts on :5001 ...');
await registerAndVerify(probeEmail);
await registerAndVerify(sacrificeEmail);
const user = await login(probeEmail, pw, 'fp-claim1');
const sacrifice = await login(sacrificeEmail, pw, 'fp-claim1b');

// ---------------- CLAIM 1 ----------------
{
  const probe = await req('DELETE', '/api/users/account', {
    bearer: user.access, cookies: { refreshToken: user.refresh },
    body: { password: pw }, // EXACT frontend payload (frontend/actions/auth.js deleteAccount)
  });
  truth(
    '1 account deletion w/ frontend payload {password} only',
    probe.status === 400 && /DELETE|confirm/i.test(probe.data?.message || ''),
    '400 confirmation-required (schema wants confirmation:"DELETE"; frontend never sends it)',
    `${probe.status} ${JSON.stringify(probe.data)}`,
  );
  const control = await req('DELETE', '/api/users/account', {
    bearer: sacrifice.access, cookies: { refreshToken: sacrifice.refresh },
    body: { password: pw, confirmation: 'DELETE' },
  });
  record(
    '1b control: correct payload on sacrificial account',
    control.status === 200 ? '200 (server logic OK; defect is frontend omission)' : 'inspect',
    `${control.status} ${JSON.stringify(control.data)}`,
    control.status === 200 ? 'CONFIRMED (server OK, frontend omits field)' : 'inspect: ' + control.status,
  );
  try {
    await login(sacrificeEmail, pw, 'fp-claim1c');
    record('1c deleted account rejected on re-login', 'rejected', 'login SUCCEEDED', 'INSPECT');
  } catch (e) {
    record('1c deleted account rejected on re-login', 'rejected (soft delete enforced)', String(e.message).slice(0, 120), 'OK');
  }
}

// ---------------- CLAIM 6 ----------------
{
  const http = await import('node:http');
  const post = (host, family, cookie, payload) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify(payload);
      const r = http.request(
        {
          host, port: PORT, path: '/api/auth/refresh', method: 'POST', family,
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

  const victim = await login(probeEmail, pw, 'fp-victim-A'); // fresh login after deletion probe user still valid? deleted? probeEmail was NOT deleted (only its session revoked attempt failed) -> still fine
  const hs = await csrfFor({ refreshToken: victim.refresh });
  const cookieA = `ps-anon-id=${anon}${hs.csrfCookie ? '; ' + hs.csrfCookie : ''}; refreshToken=${victim.refresh}`;

  const r1 = await post('127.0.0.1', 4, cookieA, { fingerprint: 'fp-victim-A', mode: 'rotate' });
  const r1data = JSON.parse(r1.text);
  console.log('\n[claim 6] step 1: rotate on IPv4/fp-A ->', r1.status, r1data?.status);
  if (!r1data?.data?.refreshToken) throw new Error('rotate failed: ' + r1.text.slice(0, 200));
  const fpA = r1data.data.refreshToken;

  // Step 2: fingerprint B from IPv6 loopback -> fingerprint AND ip both differ
  let r2;
  try {
    r2 = await post('::1', 6, `ps-anon-id=${anon}; refreshToken=${fpA}`, { fingerprint: 'fp-victim-B', mode: 'rotate' });
  } catch (e) {
    r2 = { status: 0, text: 'IPv6 transport failed: ' + e.message };
  }
  record(
    '6 refresh w/ fingerprint drift + real IP change (::1 vs 127.0.0.1)',
    r2.status === 500 ? '500 ReferenceError ("user is not defined") = bug confirmed' : r2.status === 401 ? '401 clean rejection = bug refuted' : 'inspect',
    `${r2.status} ${String(r2.text).slice(0, 220)}`,
    r2.status === 500 ? 'CONFIRMED' : r2.status === 401 ? 'REFUTED' : 'INCONCLUSIVE',
  );
  if (r2.status === 500) {
    const r3 = await req('POST', '/api/auth/refresh', { cookies: { refreshToken: fpA }, body: { fingerprint: 'fp-victim-B', mode: 'rotate' } });
    console.log('\n[claim 6 follow-up] replay of drift token after 500:', r3.status, JSON.stringify(r3.data));
  }
}

console.log('\n================ SUMMARY ================');
for (const r of results) console.log(`${r.verdict.padEnd(44)} | ${r.name} | ${r.got.slice(0, 100)}`);
