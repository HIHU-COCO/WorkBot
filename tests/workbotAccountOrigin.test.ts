import { describe, expect, test } from 'vitest';

import { publicAccountOrigin } from '../scripts/workbot-account-origin.mjs';

describe('WorkBot public build configuration', () => {
  test('accepts only a canonical HTTPS origin with an optional trailing slash', () => {
    const origin = 'https://accounts.workbot-ci.com:8443';
    expect(publicAccountOrigin(origin + '/workbot/')).toBe(origin + '/workbot');
    expect(publicAccountOrigin(origin)).toBe(origin);
    expect(publicAccountOrigin(origin + '/')).toBe(origin);
  });

  test.each([
    undefined, '', 'bad url', 'http://127.0.0.1:4310', 'https://localhost',
    'https://accounts', 'https://192.168.0.10', 'https://[::1]', 'https://portal.local',
    'https://accounts.example.com', 'https://hihu-coco.github.io', 'https://github.com',
    'https://youdao.com', 'https://lobsterai-server.youdao.com', 'https://lobsterai.youdao.com/workbot',
    'https://github.com/HIHU-COCO/WorkBot/pull/18', 'https://user:pass@accounts.workbot-ci.com',
    'https://accounts.workbot-ci.com/login', 'https://accounts.workbot-ci.com?key=private',
    'https://accounts.workbot-ci.com/#login', 'https://accounts.workbot-ci.com/workbot/api',
    'https://accounts.workbot-ci.com/workbot?key=private', 'https://accounts.workbot-ci.com/a/../workbot',
  ])('rejects missing, private, static or malformed origins (%s)', (value) => {
    expect(() => publicAccountOrigin(value)).toThrow('WORKBOT_PUBLIC_ACCOUNT_ORIGIN');
  });
});
