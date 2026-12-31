// Public WorkBot builds may still read anonymous catalogs. Do not send
// account, quota, telemetry or updater requests to the legacy service.
export function blockLegacyService(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url) return true;
  const host = url.hostname.replace(/\.$/, '');
  if (host === 'rlogs.youdao.com') return true;
  if (/^lobsterai-server(?:-dev|-test)?(?:\.inner)?\.youdao\.com$/.test(host)) return true;
  if (host === 'lobsterai.youdao.com' || host === 'lobsterai.inner.youdao.com') {
    return /^\/(?:portal|login|api)(?:\/|$)/i.test(url.pathname);
  }
  return host === 'api-overmind.youdao.com'
    && /\/lobsterai\/(?:prod|test)\/(?:login-url|update(?:-manual)?)\/?$/i.test(url.pathname);
}
