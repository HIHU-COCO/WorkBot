import { describe, expect, test } from 'vitest';

import { AgentId, DefaultAgentProfile, isDefaultAgentProfileName } from './constants';

describe('main agent branding', () => {
  test('uses WorkBot for new default profiles', () => {
    expect(DefaultAgentProfile.Name).toBe('WorkBot');
  });

  test.each([undefined, '', 'Main', ' LobsterAI ', 'WorkBot'])('recognizes default name %s', name => {
    expect(isDefaultAgentProfileName({ id: AgentId.Main, name })).toBe(true);
  });

  test('preserves custom main names and non-main profiles', () => {
    expect(isDefaultAgentProfileName({ id: AgentId.Main, name: '小助理' })).toBe(false);
    expect(isDefaultAgentProfileName({ id: 'designer', name: 'LobsterAI' })).toBe(false);
    expect(isDefaultAgentProfileName({ id: 'designer', name: 'WorkBot' })).toBe(false);
  });
});
