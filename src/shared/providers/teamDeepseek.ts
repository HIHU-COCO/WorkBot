// Also loaded directly by the Node packaging script. Keep this module dependency-free.
export const TEAM_DEEPSEEK_FILENAME = 'workbot-team-deepseek.json';
export const TEAM_DEEPSEEK_MODEL_ID = 'deepseek-v4.1-flash';

export interface TeamDeepseekConfig {
  baseUrl: string;
  apiKey: string;
}

export function parseTeamDeepseekConfig(raw: string): TeamDeepseekConfig {
  // Neither a URL parser error nor a JSON syntax error should expose input in build logs.
  const invalid = new Error('Invalid WorkBot team configuration. Expected baseUrl and apiKey.');
  let value: unknown;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw invalid;
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2
    || !('baseUrl' in value) || typeof value.baseUrl !== 'string'
    || !('apiKey' in value) || typeof value.apiKey !== 'string') {
    throw invalid;
  }
  const baseUrl = value.baseUrl.trim().replace(/\/+$/, '');
  const apiKey = value.apiKey.trim();
  if (!/^https?:\/\/[^/]/i.test(baseUrl) || /[\s\\?#]/.test(baseUrl)
    || !URL.canParse(baseUrl) || !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw invalid;
  }
  const url = new URL(baseUrl);
  if (url.username || url.password || !url.hostname) throw invalid;
  return { baseUrl, apiKey };
}
