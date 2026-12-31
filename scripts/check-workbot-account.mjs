import { lookup } from 'node:dns';
import { once } from 'node:events';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

import { publicAccountOrigin } from './workbot-account-origin.mjs';

const blocked = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [address, prefix] = cidr.split('/');
  blocked.addSubnet(address, Number(prefix), isIP(address) === 6 ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function isPublic({ address, family }) {
  if (family === 4) return isIP(address) === 4 && !blocked.check(address);
  return family === 6 && isIP(address) === 6
    && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

// Validate the actual connection's DNS answers without a second resolution.
function publicLookup(host, options, done) {
  lookup(host, { all: true, order: 'ipv4first' }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(isPublic)) {
      return done(new Error('Account DNS must resolve only to public addresses'));
    }
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
}

async function probe(origin, path, status, accepts) {
  const post = path !== '/api/state';
  const signal = AbortSignal.timeout(12_000);
  // Native HTTPS does not follow redirects or retain cookies between probes.
  const req = request(origin + path, {
    method: post ? 'POST' : 'GET',
    headers: post ? { Origin: new URL(origin).origin, 'X-WorkBot': '1', 'Content-Type': 'application/json' } : {},
    lookup: publicLookup, agent: false, rejectUnauthorized: true, signal,
  });
  const response = once(req, 'response');
  req.end(post ? '{}' : undefined);
  const [res] = await response;
  req.once('error', () => res.destroy(new Error('Account response interrupted')));
  try {
    if (res.statusCode !== status || res.headers.location
        || res.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return false;
    }
    let body = '';
    res.setEncoding('utf8');
    for await (const chunk of res) {
      body += chunk;
      if (body.length > 1024 * 1024) return false;
    }
    const cookies = res.headers['set-cookie'] ?? [];
    if (new URL(origin).pathname === '/workbot' && path === '/api/logout'
        && (cookies.length !== 1 || !/;\s*Path=\/workbot\/(?:;|$)/.test(cookies[0]) || /;\s*Domain=/i.test(cookies[0]))) {
      return false;
    }
    return accepts(JSON.parse(body), cookies);
  } finally {
    res.destroy();
  }
}

const invalidForm = (body, cookies) => body?.error === 'invalid' && !body.ok && !cookies.length;
const checks = [
  ['/api/state', 200, (body, cookies) => body?.user === null && !body.error && typeof body.model === 'string'
    && Array.isArray(body.releases) && !cookies.length],
  ['/api/login', 400, invalidForm],
  ['/api/register', 400, invalidForm],
  ['/api/logout', 200, (body, cookies) => body?.ok === true && !body.error && cookies.length === 1
    && /^wb_session=;/i.test(cookies[0]) && /;\s*Max-Age=0(?:;|$)/i.test(cookies[0])
    && /;\s*Secure(?:;|$)/i.test(cookies[0]) && /;\s*HttpOnly(?:;|$)/i.test(cookies[0])],
];

export async function checkWorkBotAccount(value) {
  let step = 'WORKBOT_PUBLIC_ACCOUNT_ORIGIN';
  try {
    const origin = publicAccountOrigin(value);
    if (!origin?.startsWith('https://')) throw new Error();
    for (const [path, status, accepts] of checks) {
      step = path;
      if (!await probe(origin, path, status, accepts)) throw new Error();
    }
  } catch {
    // Configuration, transport errors and response bodies may contain sensitive data.
    throw new Error(`WorkBot account preflight failed at ${step}`);
  }
}

if (import.meta.main) {
  try {
    await checkWorkBotAccount(process.env.WORKBOT_PUBLIC_ACCOUNT_ORIGIN);
    console.log('WorkBot public account preflight passed.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
