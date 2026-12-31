import { extractFile } from '@electron/asar';

import { publicAccountOrigin } from './workbot-account-origin.mjs';

// Check what electron-builder actually packaged, not the Vite output or source map.
const origin = publicAccountOrigin(process.env.WORKBOT_PUBLIC_ACCOUNT_ORIGIN);
const main = extractFile('release/win-unpacked/resources/app.asar', 'dist-electron/main.js');
if (!main.includes(JSON.stringify(origin))) {
  throw new Error('The Windows package does not contain the configured WorkBot account origin');
}
