import {
  type MediaDefaultPolicy,
  MediaDefaultsProtocol,
  type MediaPreference,
  mediaPreferenceKey,
  MediaPreferenceMode,
  type MediaPreferences,
  type MediaPreferenceState,
  type MediaSelection,
  MediaSelectionMode,
  MediaSelectionSource,
  MediaType,
  migrateMediaPreferences,
  parseMediaDefaultPolicy,
  parseMediaPreference,
  resolveMediaPreferences,
} from '../shared/media/defaultPolicy';
import { WORKBOT_IMAGE_MODEL_ID, WORKBOT_IMAGE_MODEL_NAME, WORKBOT_MEDIA_POLICY_VERSION, WORKBOT_VIDEO_MODEL_ID } from '../shared/workbotMedia';
import { isMediaAccountScopeCurrent, isMediaAccountScopeSnapshotCurrent, type MediaAccountScope } from './mediaAccountIsolation';

const workbotPolicy = {
  schemaVersion: MediaDefaultsProtocol.SchemaVersion,
  policyVersion: WORKBOT_MEDIA_POLICY_VERSION,
  eligible: true,
  ttlSeconds: 3600,
  defaults: {
    image: { enabled: true, modelId: WORKBOT_IMAGE_MODEL_ID, modelName: WORKBOT_IMAGE_MODEL_NAME,
      params: { size: '1024x1024', n: 1 }, maxOutputsPerTurn: 1 },
    video: { enabled: true, modelId: WORKBOT_VIDEO_MODEL_ID, modelName: 'Wan 2.1',
      params: { resolution: '640x368', durationSeconds: 3 }, maxOutputsPerTurn: 1 },
  },
} satisfies MediaDefaultPolicy;

function workbotPreference(type: MediaType, preference: MediaPreference): MediaPreference {
  if (preference.mode !== MediaPreferenceMode.Selected) return preference;
  const { modelId, modelName } = workbotPolicy.defaults[type];
  if (preference.modelId !== modelId) return { mode: MediaPreferenceMode.Inherit };
  return { mode: MediaPreferenceMode.Selected, modelId, modelName };
}

function workbotSelection(preferences: MediaPreferences): MediaSelection {
  // The host also needs the issuer when both types are disabled or manually selected.
  return { ...resolveMediaPreferences(preferences, workbotPolicy), policyVersion: WORKBOT_MEDIA_POLICY_VERSION };
}

interface Dependencies {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  remove: (key: string) => void;
  scope: () => MediaAccountScope | null;
  entitled: () => boolean;
  workbot?: () => boolean;
  server: () => string;
  fetch: (url: string, options: RequestInit) => Promise<Response>;
  now?: () => number;
}

export class MediaDefaultPolicyManager {
  private readonly cache = new Map<string, { expires: number; policy?: MediaDefaultPolicy }>();
  private readonly pending = new Map<string, Promise<MediaDefaultPolicy | undefined>>();

  constructor(private readonly deps: Dependencies) {}

  private assertScope(scope: MediaAccountScope): void {
    if (!isMediaAccountScopeCurrent(scope, this.deps.scope())) throw new Error('Media account changed');
  }

  private read(owner: string, workbot = false): MediaPreferences {
    const key = mediaPreferenceKey(owner);
    const stored = this.deps.get(key);
    if (workbot) {
      // Legacy picks belong to a different issuer and may contain enterprise IDs.
      const preferences = migrateMediaPreferences(stored, undefined);
      for (const type of Object.values(MediaType)) {
        preferences[type] = workbotPreference(type, preferences[type]);
      }
      return preferences;
    }
    if (stored != null) return migrateMediaPreferences(stored, undefined);
    const scopedLegacy = this.deps.get(`${MediaDefaultsProtocol.LegacyKey}:${owner}`);
    const legacy = scopedLegacy ?? this.deps.get(MediaDefaultsProtocol.LegacyKey);
    const preferences = migrateMediaPreferences(stored, legacy);
    this.deps.set(key, preferences);
    if (scopedLegacy == null && legacy != null) {
      // Preserve an old-client mirror before consuming the unscoped legacy value.
      this.deps.set(`${MediaDefaultsProtocol.LegacyKey}:${owner}`, legacy);
      this.deps.remove(MediaDefaultsProtocol.LegacyKey);
    }
    return preferences;
  }

  migrateLegacyPreferences(keys: string[]): void {
    if (this.deps.workbot?.()) return;
    const prefix = MediaDefaultsProtocol.LegacyKey + ':';
    const owners = new Set(keys.filter(key => key.startsWith(prefix) && key.length > prefix.length)
      .map(key => key.slice(prefix.length)));
    const activeOwner = this.deps.scope()?.ownerAccountKey;
    if (activeOwner && this.deps.get(MediaDefaultsProtocol.LegacyKey) != null) owners.add(activeOwner);
    for (const owner of owners) {
      if (this.deps.get(mediaPreferenceKey(owner)) == null) this.read(owner);
    }
  }

  private async policy(scope: MediaAccountScope): Promise<MediaDefaultPolicy | undefined> {
    if (!this.deps.entitled()) return undefined;
    const server = this.deps.server();
    const key = `${scope.ownerAccountKey}:${scope.accountGeneration}:${server}`;
    const now = this.deps.now ?? Date.now;
    const cached = this.cache.get(key);
    if (cached && cached.expires > now()) return cached.policy;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const load = (async () => {
      let policy: MediaDefaultPolicy | undefined;
      try {
        const response = await this.deps.fetch(server + MediaDefaultsProtocol.Endpoint, {
          headers: { [MediaDefaultsProtocol.CapabilityHeader]: MediaDefaultsProtocol.Capability },
          signal: AbortSignal.timeout(8_000),
        });
        if (response.ok) {
          const body = await response.json() as { code?: number; data?: unknown };
          if (body.code === 0) policy = parseMediaDefaultPolicy(body.data);
        }
      } catch (error) {
        console.warn('[MediaDefaults] Policy fetch failed; automatic defaults unavailable.', error);
      }
      this.assertScope(scope);
      if (this.deps.server() !== server) throw new Error('Media server changed');
      // Never execute an expired default when an old server or a refresh fails.
      if (this.cache.size > 16) this.cache.clear();
      this.cache.set(key, { expires: now() + (policy?.ttlSeconds ?? 60) * 1_000, policy });
      return policy;
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, load);
    return load;
  }

  async state(owner: string): Promise<MediaPreferenceState> {
    const scope = this.deps.scope();
    if (!scope || scope.ownerAccountKey !== owner) throw new Error('Media account changed');
    if (this.deps.workbot?.()) {
      const preferences = this.read(owner, true);
      return { ownerAccountKey: owner, preferences, selection: workbotSelection(preferences),
        policyVersion: WORKBOT_MEDIA_POLICY_VERSION };
    }
    // Read before network access: a storage error must never look like a fresh account.
    this.read(owner);
    const policy = await this.policy(scope);
    this.assertScope(scope);
    const preferences = this.read(owner); // A click during the fetch wins.
    return { ownerAccountKey: owner, preferences,
      selection: this.deps.entitled() ? resolveMediaPreferences(preferences, policy) : {
        mode: MediaSelectionMode.None, preferencesRevision: preferences.revision,
        imagePreference: preferences.image.mode, videoPreference: preferences.video.mode,
      },
      policyVersion: policy?.policyVersion };
  }

  async update(owner: string, type: MediaType, value: unknown): Promise<MediaPreferenceState> {
    const scope = this.deps.scope();
    if (!scope || scope.ownerAccountKey !== owner) throw new Error('Media account changed');
    if (type !== MediaType.Image && type !== MediaType.Video) throw new Error('Invalid media type');
    const workbot = this.deps.workbot?.() === true;
    const parsed = parseMediaPreference(value);
    const preference = workbot ? workbotPreference(type, parsed) : parsed;
    if (preference.mode !== parsed.mode) throw new Error('Invalid WorkBot media model');
    const previous = this.read(owner, workbot);
    const preferences = { ...previous, revision: previous.revision + 1, [type]: preference };
    this.deps.set(mediaPreferenceKey(owner), preferences);
    if (workbot) return this.state(owner);
    // A downgraded client must not mistake system defaults for an explicit selection.
    const legacy: Record<string, unknown> = {};
    for (const kind of Object.values(MediaType)) {
      const entry = preferences[kind];
      if (entry.mode === MediaPreferenceMode.Selected) legacy[kind] = { modelId: entry.modelId, modelName: entry.modelName };
    }
    this.deps.set(`${MediaDefaultsProtocol.LegacyKey}:${owner}`, legacy);
    return this.state(owner);
  }

  async prepareImTurn(bind: (scope: MediaAccountScope | null, selection: MediaSelection) => void) {
    const scope = this.deps.scope();
    const mediaSelection = await this.turn({ isPlan: false });
    return {
      mediaSelection,
      bindMediaTurn: () => {
        if (!isMediaAccountScopeSnapshotCurrent(scope, this.deps.scope())) throw new Error('Media account changed');
        bind(scope, mediaSelection);
      },
    };
  }

  async turn(input: { selection?: MediaSelection; isPlan: boolean; explicitSkillIds?: string[]; inheritedSkillIds?: string[] }): Promise<MediaSelection> {
    const workbot = this.deps.workbot?.() === true;
    if (input.isPlan || (!workbot && !this.deps.entitled())) return { mode: MediaSelectionMode.None };
    const scope = this.deps.scope();
    if (!scope) return { mode: MediaSelectionMode.None };
    const off: MediaSelection = workbot
      ? { mode: MediaSelectionMode.None, policyVersion: WORKBOT_MEDIA_POLICY_VERSION }
      : { mode: MediaSelectionMode.None };
    let selection: MediaSelection;
    if (workbot && input.selection?.mode === MediaSelectionMode.None && input.selection.preferencesRevision === undefined) {
      return off;
    }
    if (!workbot && input.selection && input.selection.preferencesRevision === undefined) {
      // Preserve explicit per-turn choices from existing callers (including an off sentinel).
      selection = { ...input.selection, imageDefault: undefined, videoDefault: undefined };
    } else {
      try {
        selection = (await this.state(scope.ownerAccountKey)).selection;
      } catch (error) {
        this.assertScope(scope);
        console.warn('[MediaDefaults] Preferences unavailable; media disabled for this turn.', error);
        return off;
      }
    }
    this.assertScope(scope);
    // Only direct skill selection overrides defaults; an expert's available skills do not.
    const skills = (input.explicitSkillIds ?? []).filter(id => !input.inheritedSkillIds?.includes(id));
    const suppressImage = skills.includes('seedream') && selection.imageSource === MediaSelectionSource.Default;
    const suppressVideo = skills.includes('seedance') && selection.videoSource === MediaSelectionSource.Default;
    if (suppressImage || suppressVideo) {
      const state = await this.state(scope.ownerAccountKey);
      const preferences = { ...state.preferences };
      if (suppressImage) preferences.image = { mode: MediaPreferenceMode.Off };
      if (suppressVideo) preferences.video = { mode: MediaPreferenceMode.Off };
      selection = workbot ? workbotSelection(preferences) : resolveMediaPreferences(preferences, await this.policy(scope));
      this.assertScope(scope);
    }
    return selection;
  }
}
