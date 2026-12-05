import http from 'node:http';

/**
 * E2E fixture for the A-1-i honest-failure check.
 *
 * Proxies every request to the real backend so authentication, profile loading
 * and cookies keep working, but returns 503 for the three security collections.
 * Pointing a second frontend instance at this proxy lets the browser test the
 * "security data unavailable" state without breaking the real backend.
 */
const UPSTREAM = process.env.E2E_BACKEND_ORIGIN || 'http://127.0.0.1:5401';
const PORT = Number(process.env.DEGRADED_API_PORT || 5100);
const FAILING = [
  '/api/auth/devices',
  '/api/auth/passkeys',
  '/api/auth/activity',
];

const server = http.createServer(async (req, res) => {
  if (FAILING.some((path) => req.url.startsWith(path))) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        message: 'Security subsystem unavailable (E2E fixture)',
      }),
    );
    return;
  }

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);

    const upstream = await fetch(`${UPSTREAM}${req.url}`, {
      method: req.method,
      headers: { ...req.headers, host: new URL(UPSTREAM).host },
      body: ['GET', 'HEAD'].includes(req.method)
        ? undefined
        : Buffer.concat(chunks),
    });

    // Set-Cookie must be forwarded as a list: Headers.entries() joins multiple
    // cookies into one comma-separated value, which silently drops every cookie
    // but the last and breaks the CSRF/anon-id handshake at sign-in.
    const headers = {};
    for (const [name, value] of upstream.headers.entries()) {
      if (name.toLowerCase() !== 'set-cookie') headers[name] = value;
    }
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length > 0) headers['set-cookie'] = cookies;

    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: error.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[degraded-api] listening on http://127.0.0.1:${PORT}`);
});
