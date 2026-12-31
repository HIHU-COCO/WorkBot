import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { RequestError } from './store.ts';

let active = 0;
export async function derive(password: string, salt = randomBytes(16).toString('hex')) {
  if (active >= 3) throw new RequestError('busy', 429);
  active++;
  try {
    const hash = await new Promise<Buffer>((resolve, reject) =>
      scrypt(
        password,
        salt,
        64,
        { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
        (err, key) => (err ? reject(err) : resolve(key)),
      ),
    );
    return salt + '.' + hash.toString('hex');
  } finally {
    active--;
  }
}
export async function verify(password: string, encoded?: string) {
  const actual = await derive(password, encoded?.split('.')[0]);
  if (!encoded || !timingSafeEqual(Buffer.from(actual), Buffer.from(encoded)))
    throw new RequestError('credentials', 401);
}

// Browser cookies are never a desktop credential. Check distinct headers because
// Node otherwise silently discards a second Authorization header.
export function desktopCredential(req: IncomingMessage) {
  const { authorization = [], 'x-workbot-session': sessions = [] } = req.headersDistinct;
  if (authorization.length + sessions.length !== 1) return null;
  if (sessions.length && /^[\w-]{43}$/.test(sessions[0])) return { session: sessions[0] };
  if (authorization.length && /^Bearer [\w.~+/-]+=*$/i.test(authorization[0]))
    return { authorization: authorization[0] };
  return null;
}

export function limiter(message = 'busy') {
  const hits = new Map<string, { count: number; until: number }>();
  return (key: string, cap: number) => {
    const now = Date.now();
    if (hits.size > 1000) for (const [id, slot] of hits) if (slot.until <= now) hits.delete(id);
    let bucket = hits.get(key);
    if (!bucket || bucket.until <= now) {
      bucket = { count: 0, until: now + 60000 };
      hits.set(key, bucket);
    }
    if (++bucket.count > cap) throw new RequestError(message, 429);
  };
}
