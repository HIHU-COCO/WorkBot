import { isIP } from 'node:net';

// Only an operator-provided, public HTTPS origin may be compiled into a release.
// Keep private deployments and loopback development on the runtime config path.
export function publicAccountOrigin(value) {
  const message = 'Set WORKBOT_PUBLIC_ACCOUNT_ORIGIN to the public HTTPS origin of the WorkBot account service';
  if (!value || !URL.canParse(value)) throw new Error(message);
  const url = new URL(value);
  const host = url.hostname;
  if (/(?:^|\.)youdao\.com$/.test(host)) throw new Error(message);
  const base = url.origin + (url.pathname === '/' ? '' : '/workbot');
  if (url.protocol !== 'https:' || (value !== base && value !== base + '/')
    || isIP(host) || host.length > 253 || !host.includes('.')
    || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    || /(?:^|\.)(?:localhost|local|internal|home\.arpa|example|invalid|test|example\.(?:com|org|net)|github\.(?:com|io))$/.test(host)) {
    throw new Error(message);
  }
  return base;
}
