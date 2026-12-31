import { describe, expect, test } from 'vitest';

import { isSharedDeepseekEndpoint, sharedDeepseekEndpointForOrigin } from './sharedDeepseek';

describe('trusted WorkBot shared model service', () => {
  const services = ['https://workbot.example.test:8443', 'https://workbot.example.test/workbot'];
  test.each(services)('binds the route to the configured WorkBot service %s', origin => {
    const endpoint = origin + '/api/workbot/v1/chat/completions';
    expect(sharedDeepseekEndpointForOrigin(origin)).toBe(endpoint);
    expect(isSharedDeepseekEndpoint(endpoint)).toBe(true);
    for (const extra of ['/', '/../a', '?token=a', '#app']) {
      expect(isSharedDeepseekEndpoint(endpoint + extra)).toBe(false);
    }
  });

  test.each([
    'https://workbot.test/workbot/', 'https://workbot.test/other/../workbot',
    'https://workbot.test/workbot?redirect=1', 'https://workbot.test/workbot/workbot',
    'https://user@workbot.test/workbot', 'http://workbot.test/workbot',
    '', 'http://localhost', 'https://user@workbot.test', 'https://workbot.test/',
    'https://workbot.test/path', 'https://workbot.test?apiKey=value', 'https://workbot.test#key',
    'https://workbot.test\\@attacker.test', 'file:///server', 'blob:https://workbot.test/123',
  ])('rejects an invalid or non-canonical origin %s', origin => {
    expect(sharedDeepseekEndpointForOrigin(origin)).toBeNull();
    expect(isSharedDeepseekEndpoint(origin)).toBe(false);
    expect(isSharedDeepseekEndpoint(origin + '/api/workbot/v1/chat/completions')).toBe(false);
  });
});
