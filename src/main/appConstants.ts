export const APP_NAME = 'WorkBot';
// New profiles never open the former shared directory. Legacy paths are for explicit backup imports only.
export const APP_DATA_DIR_NAME = 'WorkBot';
export const LEGACY_ARCHIVE_ROOT = 'LobsterAI';
export const APP_ID = 'lobsterai';
declare const __WORKBOT_PUBLIC_ACCOUNT_ORIGIN__: string | null;

// The public Windows build uses email sign-in and owns its installer identity.
export const IS_PUBLIC_WINDOWS = process.platform === 'win32'
  && typeof __WORKBOT_PUBLIC_ACCOUNT_ORIGIN__ === 'string';
export const APP_USER_MODEL_ID = IS_PUBLIC_WINDOWS ? 'com.hihucoco.workbot' : 'com.lobsterai.app';
export const APP_ATTENTION_BADGE_COLOR = '#FF3B30';
export const DB_FILENAME = 'lobsterai.sqlite';
export const APP_UPDATE_DOWNLOAD_DIR_NAME = 'updates';
