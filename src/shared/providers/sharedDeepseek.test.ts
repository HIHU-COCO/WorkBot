import { describe, expect, test } from 'vitest';

import { isSharedDeepseekEndpoint, sharedDeepseekEndpointForOrigin } from './sharedDeepseek';

describe('trusted WorkBot shared model service', () => {
  test('binds the route to the HTTPS origin chosen at build time', () => {
    const origin = 'https://workbot.example.test:8443';
    const endpoint = origin + '/api/workbot/v1/chat/completions';
    expect(sharedDeepseekEndpointForOrigin(origin)).toBe(endpoint);
    expect(isSharedDeepseekEndpoint(endpoint)).toBe(true);
    for (const extra of ['/', '/../a', '?token=a', '#app']) {
      expect(isSharedDeepseekEndpoint(endpoint + extra)).toBe(false);
    }
  });

  test.each([
    '', 'http://localhost', 'https://user@workbot.test', 'https://workbot.test/',
    'https://workbot.test/path', 'https://workbot.test?apiKey=value', 'https://workbot.test#key',
    'https://workbot.test\\@attacker.test', 'file:///server', 'blob:https://workbot.test/123',
  ])('rejects an invalid or non-canonical origin %s', origin => {
    expect(sharedDeepseekEndpointForOrigin(origin)).toBeNull();
    expect(isSharedDeepseekEndpoint(origin)).toBe(false);
  });
});
