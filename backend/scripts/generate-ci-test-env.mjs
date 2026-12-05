import crypto from 'node:crypto';
import fs from 'node:fs';

const githubEnv = process.env.GITHUB_ENV;

if (!githubEnv) {
  throw new Error('GITHUB_ENV is required when generating CI test secrets.');
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

const values = {
  AUTH_PEPPER: crypto.randomBytes(32).toString('hex'),
  CSRF_SECRET: crypto.randomBytes(32).toString('hex'),
  INTERNAL_ACTION_SECRET: crypto.randomBytes(32).toString('hex'),
  MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
  PASETO_PRIVATE_KEY: privateKey.trimEnd(),
  PASETO_PUBLIC_KEY: publicKey.trimEnd(),
};

const lines = [];
for (const [name, value] of Object.entries(values)) {
  if (value.includes('\n')) {
    lines.push(`${name}<<CI_SECRET`);
    lines.push(value);
    lines.push('CI_SECRET');
  } else {
    lines.push(`${name}=${value}`);
  }
}

fs.appendFileSync(githubEnv, `${lines.join('\n')}\n`, 'utf8');
