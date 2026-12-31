import { afterEach, describe, expect, test, vi } from 'vitest';

import { WorkBotAuthError } from '../../shared/auth/workbotAccount';
import { getWorkBotAccountOrigin, isWorkBotGrant, resolveWorkBotOrigin, WorkBotAccount } from './workbotAccount';

const site = 'http://127.0.0.1:4310';
const cookie = 's'.repeat(43);
const profile = { id: 7, name: 'Test User', email: 'hidden@example.test', drafts: ['private note'] };
const input = { register: false, email: 'qa@example.test', password: 'example-only-178' };

function mockCipher() {
  const values = new Map<string, string>();
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => {
      const key = String(values.size);
      values.set(key, value);
      return Buffer.from(key);
    },
    decryptString: (value: Buffer) => values.get(value.toString()) ?? '',
  };
}

function response() {
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': 'wb_session=' + cookie + '; HttpOnly; SameSite=Lax' } });
}

describe('WorkBot account origin at startup', () => {
  test('never uses a legacy login server as the WorkBot email issuer', () => {
    for (const host of ['youdao.com', 'lobsterai-server.youdao.com', 'LOBSTERAI.youdao.com']) {
      vi.stubGlobal('__WORKBOT_PUBLIC_ACCOUNT_ORIGIN__', 'https://' + host);
      vi.stubEnv('WORKBOT_ACCOUNT_ORIGIN', site);
      expect(getWorkBotAccountOrigin(true)).toBeNull();
      expect(resolveWorkBotOrigin('https://' + host + '/workbot')).toBeNull();
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test('uses the public issuer on a clean install and ignores inherited overrides', () => {
    const issuer = 'https://accounts.workbot.test';
    vi.stubGlobal('__WORKBOT_PUBLIC_ACCOUNT_ORIGIN__', issuer);
    vi.stubEnv('WORKBOT_ACCOUNT_ORIGIN', undefined);
    expect(getWorkBotAccountOrigin(true)).toBe(issuer);
    vi.stubEnv('WORKBOT_ACCOUNT_ORIGIN', site);
    expect(getWorkBotAccountOrigin(true)).toBe(issuer);
  });

  test('preserves private install and development defaults without a bundled issuer', () => {
    vi.stubEnv('WORKBOT_ACCOUNT_ORIGIN', undefined);
    expect(getWorkBotAccountOrigin(true)).toBeNull();
    expect(getWorkBotAccountOrigin(false)).toBe(site);
    const custom = 'https://private.workbot.test';
    vi.stubEnv('WORKBOT_ACCOUNT_ORIGIN', custom);
    expect(getWorkBotAccountOrigin(true)).toBe(custom);
    expect(getWorkBotAccountOrigin(false)).toBe(custom);
  });
});

describe('WorkBot desktop account service', () => {
  test.each([undefined, '', 'https://user@x.test', 'https://x.test:443/?code=1', 'https://x.test/portal',
    'https://x.test/#other', 'https://pages.github.io', 'http://192.168.0.2', 'http://127.0.0.1', 'file:///tmp'])(
    'rejects non-service origins %s', value => { expect(resolveWorkBotOrigin(value)).toBeNull(); },
  );
  test('accepts only configured origins, not an arbitrary login URL', () => {
    expect(resolveWorkBotOrigin(site)).toBe(site);
    expect(resolveWorkBotOrigin('https://workbot.example.test/')).toBe('https://workbot.example.test');
    expect(() => new WorkBotAccount('http://example.test', mockCipher())).toThrow();
  });
  test('keeps the mount path in requests and uses the HTTPS origin for POST', async () => {
    const host = 'https://workbot.example.test';
    const base = host + '/workbot';
    expect(resolveWorkBotOrigin(base + '/')).toBe(base);
    expect(resolveWorkBotOrigin(base + '/portal')).toBeNull();
    expect(resolveWorkBotOrigin(host + '/a/../workbot')).toBeNull();
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user: profile }));
    const client = new WorkBotAccount(base, mockCipher(), request);
    const { grant } = await client.signIn(input, new AbortController().signal);
    expect(request.mock.calls.map(([url]) => url)).toEqual([base + '/api/login', base + '/api/state']);
    expect(new Headers(request.mock.calls[0][1]?.headers).get('Origin')).toBe(host);
    expect(grant.origin).toBe(base);
  });
  test.each([false, true])('verifies state, isolates credentials and can restore then revoke (register=%s)', async register => {
    const cipher = mockCipher();
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user: profile }))
      .mockResolvedValueOnce(Response.json({ user: profile }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const client = new WorkBotAccount(site, cipher, request);
    const { grant, user } = await client.signIn({ ...input, name: 'QA', register }, new AbortController().signal);
    expect(request.mock.calls.map(([url]) => url)).toEqual([site + (register ? '/api/register' : '/api/login'), site + '/api/state']);
    expect(JSON.parse(request.mock.calls[0][1]!.body as string)).toEqual({
      email: input.email, password: input.password, ...(register ? { name: 'QA' } : {}),
    });
    expect(request.mock.calls[0][1]?.headers).toMatchObject({ Origin: site, 'X-WorkBot': '1' });
    expect(request.mock.calls[1][1]?.headers).toEqual({ Cookie: 'wb_session=' + cookie });
    expect(isWorkBotGrant(grant)).toBe(true);
    expect(isWorkBotGrant({ accessToken: 'legacy' })).toBe(false);
    expect(user.userId).toMatch(/^workbot-.*-7$/);
    for (const privateValue of [cookie, input.password, profile.email, profile.drafts[0]]) {
      expect(JSON.stringify({ grant, user })).not.toContain(privateValue);
    }
    await expect(client.restore(grant)).resolves.toEqual(user);
    await client.logout(grant);
    expect(request.mock.calls[3][0]).toBe(site + '/api/logout');
    for (const [, options] of request.mock.calls) expect(options?.redirect).toBe('error');
  });
  const issuers = ['https://accounts.workbot.test', 'https://accounts.workbot.test/workbot'];
  test.each(issuers)('binds shared chat to the verified issuer %s and current session only', async origin => {
    const endpoint = origin + '/api/workbot/v1/chat/completions';
    const signal = new AbortController().signal;
    const body = new TextEncoder().encode('{}');
    const cipher = mockCipher();
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user: profile, sharedDeepseek: true }))
      .mockResolvedValueOnce(Response.json({ choices: [] }))
      .mockResolvedValueOnce(Response.json({ user: profile, sharedDeepseek: true }))
      .mockResolvedValueOnce(Response.json({ user: profile }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const client = new WorkBotAccount(origin, cipher, request);
    const { grant } = await client.signIn(input, signal);
    expect(client.sharedEndpoint(grant)).toBe(endpoint);
    expect(client.sharedEndpoint({ ...grant, expires: 1 })).toBeNull();
    expect(client.sharedEndpoint({ ...grant, sealed: 'other' })).toBeNull();
    for (const target of [endpoint + '?redirect', endpoint.replace('accounts.', 'other.')]) {
      await expect(client.requestShared(grant, target, body, signal)).rejects.toThrow();
    }
    await client.requestShared(grant, endpoint, body, signal);
    expect(request.mock.calls[2]).toEqual([endpoint, {
      method: 'POST', redirect: 'error', credentials: 'omit', body, signal,
      headers: { 'Content-Type': 'application/json', 'X-WorkBot-Session': cookie },
    }]);
    const restarted = new WorkBotAccount(origin, cipher, request);
    expect(restarted.sharedEndpoint(grant)).toBeNull();
    await restarted.restore(grant);
    expect(restarted.sharedEndpoint(grant)).toBe(endpoint);
    await restarted.restore(grant);
    expect(restarted.sharedEndpoint(grant)).toBeNull();
    await client.logout(grant);
    await expect(client.requestShared(grant, endpoint, body, signal)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(6);
  });
  test.each([[site, true], ['https://workbot.test', undefined], ['https://workbot.test', 'true']] as const)(
    'requires an explicit capability over HTTPS at %s (%s)', async (origin, sharedDeepseek) => {
      const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
        .mockResolvedValueOnce(Response.json({ user: profile, sharedDeepseek }));
      const client = new WorkBotAccount(origin, mockCipher(), request);
      const { grant } = await client.signIn(input, new AbortController().signal);
      expect(client.sharedEndpoint(grant)).toBeNull();
    },
  );
  test('never presents a session from a different server or a modified expiry', async () => {
    const cipher = mockCipher();
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockResolvedValueOnce(Response.json({ user: profile }));
    const client = new WorkBotAccount(site, cipher, request);
    const { grant } = await client.signIn(input, new AbortController().signal);
    const other = new WorkBotAccount('https://other.example.test', cipher, request);
    await expect(other.restore(grant)).rejects.toThrow(WorkBotAuthError.Session);
    await expect(other.restore({ ...grant, origin: other.origin })).rejects.toThrow(WorkBotAuthError.Session);
    await expect(client.restore({ ...grant, expires: grant.expires + 1 })).rejects.toThrow(WorkBotAuthError.Session);
    await other.logout(grant);
    expect(request).toHaveBeenCalledTimes(2);
  });
  test('does not accept a success response on its own', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user: null })).mockResolvedValueOnce(Response.json({ ok: true }));
    const client = new WorkBotAccount(site, mockCipher(), request);
    await expect(client.signIn(input, new AbortController().signal)).rejects.toThrow(WorkBotAuthError.Session);
    expect(request.mock.calls[2][0]).toBe(site + '/api/logout');
  });
  test('refuses to send a password when OS protected storage is unavailable', async () => {
    const request = vi.fn<typeof fetch>();
    const client = new WorkBotAccount(site, { ...mockCipher(), isEncryptionAvailable: () => false }, request);
    await expect(client.signIn(input, new AbortController().signal)).rejects.toThrow(WorkBotAuthError.Unavailable);
    expect(request).not.toHaveBeenCalled();
  });
  test.each([[401, WorkBotAuthError.Credentials], [409, WorkBotAuthError.Duplicate], [429, WorkBotAuthError.Busy]] as const)(
    'maps status %i without displaying provider content', async (status, reason) => {
      const client = new WorkBotAccount(site, mockCipher(), async () => Response.json({ error: 'hidden' }, { status }));
      await expect(client.signIn(input, new AbortController().signal)).rejects.toThrow(reason);
    });
});
