export const WorkBotPhoneChannel = 'workbot:phone:control';
export const PhoneAction = {
  State: 'state', Open: 'open', Approve: 'approve', Close: 'close', Awake: 'awake',
} as const;
export type PhoneAction = typeof PhoneAction[keyof typeof PhoneAction];

export interface PhoneView {
  phase: 'off' | 'pair' | 'confirm' | 'connected' | 'expired' | 'unavailable' | 'signedOut';
  awake: boolean;
  name?: string;
  check?: string;
  url?: string;
  expires?: number;
  reconnecting?: boolean;
}

export type PhoneControl = (action: PhoneAction, check?: string) => Promise<PhoneView>;
