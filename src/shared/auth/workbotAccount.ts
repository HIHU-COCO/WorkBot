export const WorkBotAuthError = {
  Invalid: 'invalid',
  Credentials: 'credentials',
  Duplicate: 'duplicate',
  Busy: 'busy',
  Unavailable: 'unavailable',
  Cancelled: 'cancelled',
  Session: 'session',
} as const;
export type WorkBotAuthError = typeof WorkBotAuthError[keyof typeof WorkBotAuthError];

export interface WorkBotSignIn {
  email: string;
  password: string;
  register: boolean;
  name?: string;
}

export interface WorkBotProfile {
  yid: string;
  userId: string;
  nickname: string;
  avatarUrl: null;
  accountMode: 'personal';
}

export type WorkBotResult =
  | { success: true; user: WorkBotProfile }
  | { success: false; error: WorkBotAuthError };
