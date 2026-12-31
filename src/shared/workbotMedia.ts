// For routing the picker only. The main process verifies the signed-in session.
export function isWorkBotUserId(value: unknown): boolean {
  return typeof value === 'string' && /^workbot-[a-f0-9]{20}-[1-9]\d*$/.test(value);
}

export const MediaKind = { Image: 'image', Video: 'video' } as const;
export const WORKBOT_IMAGE_MODEL_ID = 'workbot-flux-2-klein-4b';
export const WORKBOT_IMAGE_MODEL_NAME = 'FLUX.2 Klein 4B';
export const WORKBOT_VIDEO_MODEL_ID = 'workbot-wan-2.1';
export const WORKBOT_MEDIA_POLICY_VERSION = 'workbot-media-v2';
export type MediaKind = typeof MediaKind[keyof typeof MediaKind];
export const MediaRatio = { Square: 'square', Landscape: 'landscape', Portrait: 'portrait' } as const;
export type MediaRatio = typeof MediaRatio[keyof typeof MediaRatio];
export const MediaStatus = {
  Queued: 'queued', Running: 'running', Succeeded: 'succeeded', Failed: 'failed', Cancelled: 'cancelled',
} as const;
export type MediaStatus = typeof MediaStatus[keyof typeof MediaStatus];

export const WorkBotMediaError = {
  Auth: 'auth', Invalid: 'invalid', Missing: 'missing', Busy: 'busy',
  Rate: 'rate', Unavailable: 'unavailable', Cancelled: 'cancelled',
} as const;
export type WorkBotMediaError = typeof WorkBotMediaError[keyof typeof WorkBotMediaError];

interface MediaFields {
  ratio: MediaRatio;
  prompt: string;
}
export type WorkBotMediaInput = MediaFields & { requestId: string } & (
  | { kind: typeof MediaKind.Image; narration?: never }
  | { kind: typeof MediaKind.Video; narration?: string }
);
export interface WorkBotMediaJob extends MediaFields {
  kind: MediaKind;
  id: string;
  status: MediaStatus;
  createdAt: number;
  progress?: number;
}
export interface WorkBotMediaList {
  images: boolean;
  videos: boolean;
  jobs: WorkBotMediaJob[];
}
export type WorkBotMediaResult<T = object> = ({ ok: true } & T) | { ok: false; error: WorkBotMediaError };
export interface WorkBotMediaApi {
  list(): Promise<WorkBotMediaResult<WorkBotMediaList>>;
  create(input: WorkBotMediaInput): Promise<WorkBotMediaResult<{ job: WorkBotMediaJob }>>;
  cancel(id: string): Promise<WorkBotMediaResult<{ job: WorkBotMediaJob }>>;
  preview(id: string): Promise<WorkBotMediaResult<{ dataUrl: string }>>;
  save(id: string): Promise<WorkBotMediaResult>;
}
