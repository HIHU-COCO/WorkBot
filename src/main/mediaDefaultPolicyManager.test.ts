import {
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import {
  MediaDefaultsProtocol,
  mediaPreferenceKey,
  MediaPreferenceMode,
  MediaSelectionMode,
  MediaSelectionSource,
  MediaType,
  migrateMediaPreferences,
} from '../shared/media/defaultPolicy';
import { WORKBOT_IMAGE_MODEL_ID, WORKBOT_MEDIA_POLICY_VERSION, WORKBOT_VIDEO_MODEL_ID } from '../shared/workbotMedia';
import { MediaDefaultPolicyManager } from './mediaDefaultPolicyManager';

const owner = 'personal:71';
const policy = {
  schemaVersion: 1, policyVersion: 'test', eligible: true, ttlSeconds: 60,
  defaults: {
    image: { enabled: true, modelId: 'default-image', modelName: 'Image', params: { size: '2K', n: 1 }, maxOutputsPerTurn: 1 },
    video: { enabled: true, modelId: 'default-video', modelName: 'Video', params: { resolution: '720p', durationSeconds: 5 },
      maxOutputsPerTurn: 1, confirmation: MediaDefaultsProtocol.EverySubmission },
  },
};
const response = () => new Response(JSON.stringify({ code: 0, data: policy }));
const fixture = () => {
  const values = new Map<string, unknown>();
  const context = { scope: { ownerAccountKey: owner, accountGeneration: 1 }, entitled: true, now: 0 };
  const deps = {
    get: vi.fn((key: string) => values.get(key)),
    set: vi.fn((key: string, value: unknown) => { values.set(key, value); }),
    remove: vi.fn((key: string) => { values.delete(key); }),
    scope: () => context.scope, entitled: () => context.entitled, now: () => context.now,
    server: () => 'https://test.invalid', fetch: vi.fn(async () => response()),
  };
  return { values, context, deps, manager: new MediaDefaultPolicyManager(deps) };
};

describe('WorkBot email media preferences', () => {
  const account = 'personal:workbot-0123456789abcdef1234-71';
  const other = 'personal:workbot-0123456789abcdef1234-72';
  const disabled = { mode: MediaPreferenceMode.Off };
  const selected = (modelId: string) => ({ mode: MediaPreferenceMode.Selected, modelId, modelName: 'untrusted' });
  const workbot = () => {
    const f = fixture();
    f.context.scope.ownerAccountKey = account;
    const deps = { ...f.deps, workbot: () => true, entitled: vi.fn(() => false), server: vi.fn(f.deps.server) };
    return { ...f, deps, manager: new MediaDefaultPolicyManager(deps) };
  };

  test('enables both native models in ordinary chat without querying subscription or policy services', async () => {
    const { manager, deps } = workbot();
    const turn = await manager.turn({ isPlan: false });
    expect(turn).toMatchObject({
      mode: MediaSelectionMode.Auto, policyVersion: WORKBOT_MEDIA_POLICY_VERSION,
      imageModelId: WORKBOT_IMAGE_MODEL_ID, imageSource: MediaSelectionSource.Default,
      videoModelId: WORKBOT_VIDEO_MODEL_ID, videoSource: MediaSelectionSource.Default,
      imageDefault: { modelName: 'FLUX.2 Klein 4B', params: { n: 1 } },
      videoDefault: { modelName: 'Wan 2.1' },
    });
    expect(turn.videoDefault?.confirmation).toBeUndefined();
    expect((await manager.prepareImTurn(vi.fn())).mediaSelection).toEqual(turn);
    expect(await manager.turn({ isPlan: true, selection: turn })).toEqual({ mode: MediaSelectionMode.None });
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(deps.server).not.toHaveBeenCalled();
    expect(deps.entitled).not.toHaveBeenCalled();
  });

  test('persists each choice independently, including both off, across restarts and account changes', async () => {
    const { manager, deps, context } = workbot();
    const picked = await manager.update(account, MediaType.Image, selected(WORKBOT_IMAGE_MODEL_ID));
    expect(picked.preferences.image).toMatchObject({ modelName: 'FLUX.2 Klein 4B' });
    const images = await manager.update(account, MediaType.Video, disabled);
    expect(images.selection).toMatchObject({
      mode: MediaSelectionMode.Image, imageSource: MediaSelectionSource.User, policyVersion: WORKBOT_MEDIA_POLICY_VERSION,
    });
    await manager.update(account, MediaType.Image, disabled);
    const restarted = new MediaDefaultPolicyManager(deps);
    const off = await restarted.turn({ isPlan: false, selection: picked.selection });
    expect(off).toMatchObject({
      mode: MediaSelectionMode.None, policyVersion: WORKBOT_MEDIA_POLICY_VERSION,
      imagePreference: MediaPreferenceMode.Off, videoPreference: MediaPreferenceMode.Off,
    });
    expect(off.imageModelId).toBeUndefined();
    expect(off.videoModelId).toBeUndefined();
    const videos = await restarted.update(account, MediaType.Video, selected(WORKBOT_VIDEO_MODEL_ID));
    expect(videos.selection).toMatchObject({
      mode: MediaSelectionMode.Video, videoSource: MediaSelectionSource.User, modelName: 'Wan 2.1',
    });
    context.scope = { ownerAccountKey: other, accountGeneration: 2 };
    expect((await restarted.state(other)).selection.mode).toBe(MediaSelectionMode.Auto);
    await expect(restarted.update(account, MediaType.Video, disabled)).rejects.toThrow('Media account changed');
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  test('replaces a retired SDXL pick with the Klein default and keeps video disabled', async () => {
    const { manager, values } = workbot();
    values.set(mediaPreferenceKey(account), {
      ...migrateMediaPreferences(null, null), image: selected('workbot-sdxl'), video: disabled,
    });
    const { selection } = await manager.state(account);
    expect(selection).toMatchObject({
      imageModelId: 'workbot-flux-2-klein-4b', imagePreference: MediaPreferenceMode.Inherit,
      imageDefault: { modelName: 'FLUX.2 Klein 4B' }, videoPreference: MediaPreferenceMode.Off,
    });
    expect(selection.videoModelId).toBeUndefined();
  });

  test('never consumes legacy choices, mirrors picks to another issuer, or exposes stale model IDs', async () => {
    const { manager, values, deps } = workbot();
    const foreign = 'private-enterprise-model';
    const legacy = { image: { modelId: foreign, modelName: 'private' } };
    const legacyKey = MediaDefaultsProtocol.LegacyKey;
    values.set(legacyKey, legacy);
    values.set(legacyKey + ':' + account, legacy);
    values.set(legacyKey + ':enterprise:71:9', legacy);
    manager.migrateLegacyPreferences([...values.keys()]);
    expect(deps.set).not.toHaveBeenCalled();
    expect(deps.remove).not.toHaveBeenCalled();
    expect((await manager.state(account)).selection.imageModelId).toBe(WORKBOT_IMAGE_MODEL_ID);
    values.set(mediaPreferenceKey(account), {
      ...migrateMediaPreferences(null, null), image: selected(foreign), video: disabled,
    });
    const state = await manager.state(account);
    expect(JSON.stringify(state)).not.toContain(foreign);
    expect(state.selection.mode).toBe(MediaSelectionMode.Image);
    const turn = await manager.turn({
      isPlan: false, selection: { mode: MediaSelectionMode.Video, modelId: foreign, videoModelId: foreign },
    });
    expect(turn).toEqual(state.selection);
    await expect(manager.update(account, MediaType.Video, selected(foreign))).rejects.toThrow('Invalid WorkBot media model');
    await expect(manager.update(account, MediaType.Image, selected(WORKBOT_VIDEO_MODEL_ID))).rejects.toThrow();
    await manager.update(account, MediaType.Video, { mode: MediaPreferenceMode.Inherit });
    expect(values.get(legacyKey)).toBe(legacy);
    expect(values.get(legacyKey + ':' + account)).toBe(legacy);
    expect(deps.get.mock.calls.every(([key]) => key === mediaPreferenceKey(account))).toBe(true);
  });

  test('honors single-turn off and explicit skills without re-enabling another provider', async () => {
    const { manager, deps } = workbot();
    const off = await manager.turn({ isPlan: false, selection: { mode: MediaSelectionMode.None } });
    expect(off).toEqual({ mode: MediaSelectionMode.None, policyVersion: WORKBOT_MEDIA_POLICY_VERSION });
    const skills = ['seedream', 'seedance'];
    const hidden = await manager.turn({ isPlan: false, explicitSkillIds: skills });
    expect(hidden).toMatchObject({ mode: MediaSelectionMode.None, policyVersion: WORKBOT_MEDIA_POLICY_VERSION });
    const inherited = await manager.turn({ isPlan: false, explicitSkillIds: skills, inheritedSkillIds: skills });
    expect(inherited.mode).toBe(MediaSelectionMode.Auto);
    await manager.update(account, MediaType.Video, selected(WORKBOT_VIDEO_MODEL_ID));
    const mixed = await manager.turn({ isPlan: false, explicitSkillIds: skills });
    expect(mixed.mode).toBe(MediaSelectionMode.Video);
    expect(mixed.videoModelId).toBe(WORKBOT_VIDEO_MODEL_ID);
    expect(deps.fetch).not.toHaveBeenCalled();
  });
});

describe('MediaDefaultPolicyManager', () => {
  test('avoids legacy lookups after migration, including the check after the policy request', async () => {
    const f = fixture();
    f.values.set(mediaPreferenceKey(owner), migrateMediaPreferences(null, null));
    await f.manager.state(owner);
    expect(f.deps.get.mock.calls).toEqual([[mediaPreferenceKey(owner)], [mediaPreferenceKey(owner)]]);
  });

  test('binds the same default selection at IM dispatch and rejects a later login', async () => {
    const { manager, context } = fixture();
    const bind = vi.fn();
    const turn = await manager.prepareImTurn(bind);
    expect(turn.mediaSelection.imageModelId).toBe('default-image');
    expect(bind).not.toHaveBeenCalled();
    turn.bindMediaTurn();
    expect(bind).toHaveBeenCalledExactlyOnceWith(context.scope, turn.mediaSelection);
    context.scope = { ...context.scope, accountGeneration: context.scope.accountGeneration + 1 };
    expect(turn.bindMediaTurn).toThrow('Media account changed');
    expect(bind).toHaveBeenCalledTimes(1);
  });

  test('respects an explicitly disabled image preference on IM', async () => {
    const { manager } = fixture();
    await manager.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Off });
    const { mediaSelection } = await manager.prepareImTurn(vi.fn());
    expect(mediaSelection.imageModelId).toBeUndefined();
    expect(mediaSelection.mode).toBe(MediaSelectionMode.Video);
  });

  test('imports scoped preferences before either account opens the picker and preserves later edits', () => {
    const f = fixture();
    const other = 'enterprise:71:9';
    const legacyKey = MediaDefaultsProtocol.LegacyKey + ':' + other;
    f.values.set(legacyKey, { image: { modelId: 'old', modelName: 'Old' } });
    f.values.set(MediaDefaultsProtocol.LegacyKey, {});
    f.manager.migrateLegacyPreferences([legacyKey]);
    expect(f.values.get(mediaPreferenceKey(other))).toMatchObject({ image: { modelId: 'old' } });
    expect(f.values.get(mediaPreferenceKey(owner))).toMatchObject({ image: { mode: MediaPreferenceMode.Off } });
    const edited = migrateMediaPreferences(undefined, {});
    f.values.set(mediaPreferenceKey(other), edited);
    f.manager.migrateLegacyPreferences([legacyKey]);
    expect(f.values.get(mediaPreferenceKey(other))).toBe(edited);
  });
  test('migrates legacy data once and consumes the global value only for its first owner', async () => {
    const f = fixture();
    f.values.set(MediaDefaultsProtocol.LegacyKey, { image: { modelId: 'old', modelName: 'Old' } });
    const a = await f.manager.state(owner);
    expect(a.selection.imageModelId).toBe('old');
    expect(a.selection.videoModelId).toBeUndefined();
    expect(f.values.has(MediaDefaultsProtocol.LegacyKey)).toBe(false);
    f.context.scope = { ownerAccountKey: 'personal:72', accountGeneration: 2 };
    expect((await f.manager.state('personal:72')).selection.imageModelId).toBe('default-image');
    expect(f.values.get(mediaPreferenceKey(owner))).toEqual(a.preferences);
  });

  test('a preference click during a policy fetch wins over the delayed result', async () => {
    const f = fixture();
    let deliver!: (value: Response) => void;
    f.deps.fetch.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const load = f.manager.state(owner);
    const clicked = f.manager.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Off });
    deliver(response());
    const [a, b] = await Promise.all([load, clicked]);
    expect(a.selection.imageModelId).toBeUndefined();
    expect(b.selection.imageModelId).toBeUndefined();
    expect(a.preferences.revision).toBe(1);
    expect(f.deps.fetch).toHaveBeenCalledTimes(1);
  });

  test('switching accounts during a request rejects its result and cannot populate the new owner', async () => {
    const f = fixture();
    let deliver!: (value: Response) => void;
    f.deps.fetch.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const load = f.manager.state(owner);
    f.context.scope = { ownerAccountKey: 'personal:72', accountGeneration: 2 };
    deliver(response());
    await expect(load).rejects.toThrow('Media account changed');
    await expect(f.manager.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Off })).rejects.toThrow();
    expect(f.values.has(mediaPreferenceKey('personal:72'))).toBe(false);
  });

  test('an old server and unavailable defaults preserve manual models without fallback', async () => {
    const f = fixture();
    f.deps.fetch.mockResolvedValue(new Response('', { status: 404 }));
    f.values.set(MediaDefaultsProtocol.LegacyKey, { video: { modelId: 'user-video', modelName: 'Video' } });
    const state = await f.manager.state(owner);
    expect(state.selection.videoModelId).toBe('user-video');
    expect(state.selection.imageModelId).toBeUndefined();
  });

  test('expired policy failure cannot reuse automatic defaults', async () => {
    const f = fixture();
    expect((await f.manager.state(owner)).selection.mode).toBe(MediaSelectionMode.Auto);
    f.context.now = 61_000;
    f.deps.fetch.mockResolvedValue(new Response('', { status: 503 }));
    expect((await f.manager.state(owner)).selection.mode).toBe(MediaSelectionMode.None);
  });

  test('storage failures are not treated as never configured', async () => {
    const f = fixture();
    f.deps.get.mockImplementation(() => { throw new Error('storage failure'); });
    await expect(f.manager.state(owner)).rejects.toThrow('storage failure');
    expect((await f.manager.turn({ isPlan: false })).mode).toBe(MediaSelectionMode.None);
    expect(f.deps.fetch).not.toHaveBeenCalled();
    expect(f.deps.set).not.toHaveBeenCalled();
  });

  test('off survives restart; restore defaults does not persist server models as user choices', async () => {
    const f = fixture();
    await f.manager.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Off });
    const restarted = new MediaDefaultPolicyManager(f.deps);
    expect((await restarted.state(owner)).selection.imageModelId).toBeUndefined();
    const restored = await restarted.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Inherit });
    expect(restored.selection.imageSource).toBe(MediaSelectionSource.Default);
    expect(restored.preferences.image).toEqual({ mode: MediaPreferenceMode.Inherit });
    expect(f.values.get(`${MediaDefaultsProtocol.LegacyKey}:${owner}`)).toEqual({});
  });

  test('plan mode and loss of entitlement disable execution without rewriting preferences', async () => {
    const f = fixture();
    const preferences = migrateMediaPreferences(undefined, undefined);
    f.values.set(mediaPreferenceKey(owner), preferences);
    expect((await f.manager.turn({ isPlan: true })).mode).toBe(MediaSelectionMode.None);
    f.context.entitled = false;
    expect((await f.manager.turn({ isPlan: false })).mode).toBe(MediaSelectionMode.None);
    expect(f.deps.fetch).not.toHaveBeenCalled();
    expect(f.values.get(mediaPreferenceKey(owner))).toBe(preferences);
  });

  test('explicit per-turn off wins; a direct BYOK skill suppresses only its automatic media type', async () => {
    const f = fixture();
    expect((await f.manager.turn({ selection: { mode: MediaSelectionMode.None }, isPlan: false })).mode)
      .toBe(MediaSelectionMode.None);
    const result = await f.manager.turn({ isPlan: false, explicitSkillIds: ['seedream'] });
    expect(result.imageModelId).toBeUndefined();
    expect(result.videoModelId).toBe('default-video');
    const next = await f.manager.turn({ isPlan: false });
    expect(next.imageModelId).toBe('default-image');
  });

  test('expert-provided media skills keep defaults while a separately selected skill still wins', async () => {
    const f = fixture();
    const inherited = await f.manager.turn({
      isPlan: false, explicitSkillIds: ['seedream', 'seedance'], inheritedSkillIds: ['seedream', 'seedance'],
    });
    expect(inherited.imageModelId).toBe('default-image');
    expect(inherited.videoModelId).toBe('default-video');
    const mixed = await f.manager.turn({
      isPlan: false, explicitSkillIds: ['seedream', 'seedance'], inheritedSkillIds: ['seedream'],
    });
    expect(mixed.imageModelId).toBe('default-image');
    expect(mixed.videoModelId).toBeUndefined();
    await f.manager.update(owner, MediaType.Image, { mode: MediaPreferenceMode.Off });
    expect((await f.manager.turn({
      isPlan: false, explicitSkillIds: ['seedream'], inheritedSkillIds: ['seedream'],
    })).imageModelId).toBeUndefined();
  });
});
