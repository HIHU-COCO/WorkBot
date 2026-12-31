export const Platform = {
  win: 'Windows x64',
  arm: 'macOS · Apple Silicon',
  intel: 'macOS · Intel',
} as const;
export type PlatformKey = keyof typeof Platform;
export const Reason = {
  signup: 'signup',
  trial: 'trial',
  redeem: 'redeem',
  model: 'model',
  refund: 'refund',
} as const;
export const Api = {
  state: '/api/state',
  releases: '/api/releases',
  register: '/api/register',
  login: '/api/login',
  logout: '/api/logout',
  profile: '/api/profile',
  password: '/api/password',
  trial: '/api/trial',
  redeem: '/api/redeem',
  draft: '/api/draft',
  remove: '/api/remove',
  run: '/api/run',
  console: '/api/admin',
  issue: '/api/admin/issue',
  visibility: '/api/admin/visibility',
} as const;
export type Release = {
  id: number;
  version: string;
  platform: PlatformKey;
  size: number;
  sha: string;
  zh: string;
  en: string;
  created: number;
  visible: number;
};
export type Account = {
  id: number;
  name: string;
  email: string;
  credits: number;
  trial: number;
  until: number;
  admin: number;
  created: number;
  ledger: { id: number; reason: keyof typeof Reason; delta: number; created: number }[];
  drafts: { id: number; text: string; created: number }[];
};
export type State = { user: Account | null; model: string; releases: Release[]; sharedDeepseek?: true };
export type Admin = {
  users: Pick<Account, 'id' | 'name' | 'email' | 'credits' | 'until'>[];
  releases: Release[];
  unused: number;
};
export const day = 86400000;
export const maxText = 4000;
export const welcomeCredits = 20;
export const trialCredits = 100;
export const trialDays = 7;
