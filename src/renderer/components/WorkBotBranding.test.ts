import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';

import { isDefaultAgentProfileName } from '../../shared/agent/constants';
import { WORKBOT_DOCS_URL, WORKBOT_HOME_URL } from '../../shared/workbot/links';
import { OPEN_SOURCE_FORK_URL, OPEN_SOURCE_LICENSE_URL, OPEN_SOURCE_REPO_URL, WORKBOT_GUIDE_URL, WORKBOT_ISSUES_URL } from '../constants/openSource';
import { getWorkBotServiceTermsUrl } from '../services/endpoints';
import { i18nService } from '../services/i18n';
import WorkBotAgreementNotice from './login/WorkBotAgreementNotice';
import { AboutOpenSourceRows, AboutOpenSourceStarPrompt } from './settings/AboutOpenSource';
import HelpFeedbackSettings from './settings/HelpFeedbackSettings';

afterEach(() => {
  vi.unstubAllEnvs();
  i18nService.setLanguage('zh', { persist: false });
});

test.each(['zh', 'en'] as const)('only configured WorkBot terms appear on the welcome screens in %s', language => {
  i18nService.setLanguage(language, { persist: false });
  const render = () => renderToStaticMarkup(React.createElement(WorkBotAgreementNotice, { className: 'notice' }));
  for (const url of [undefined, ' ', 'not a URL', 'http://example.org/', 'https://user:pass@example.org/', 'javascript:void(0)']) {
    vi.stubEnv('VITE_WORKBOT_SERVICE_TERMS_URL', url);
    expect(render()).toBe('');
  }
  vi.stubEnv('VITE_WORKBOT_SERVICE_TERMS_URL', ' https://example.org/workbot/terms ');
  expect(getWorkBotServiceTermsUrl()).toBe('https://example.org/workbot/terms');
  expect(render()).toContain(language === 'zh' ? '《WorkBot 服务协议》' : 'WorkBot Terms of Service');
});

test.each(['zh', 'en'] as const)('WorkBot links and settings are consistent in %s', language => {
  i18nService.setLanguage(language, { persist: false });
  const actions = { onAction: () => {} };
  const about = renderToStaticMarkup(React.createElement(AboutOpenSourceRows, actions))
    + renderToStaticMarkup(React.createElement(AboutOpenSourceStarPrompt, actions));
  const help = renderToStaticMarkup(React.createElement(HelpFeedbackSettings, { onOpenUserManual: () => {} }));
  expect(OPEN_SOURCE_REPO_URL).toBe('https://github.com/HIHU-COCO/WorkBot');
  expect(OPEN_SOURCE_FORK_URL).toBe(OPEN_SOURCE_REPO_URL + '/fork');
  expect(OPEN_SOURCE_LICENSE_URL).toBe(OPEN_SOURCE_REPO_URL + '/blob/main/THIRD_PARTY_NOTICES');
  expect(about).toContain(OPEN_SOURCE_REPO_URL);
  expect(about).toContain(WORKBOT_HOME_URL);
  expect(i18nService.t('coworkExportImageTagline')).not.toContain('LobsterAI');
  expect(i18nService.t('coworkExportImageDisclaimer')).toContain('AI');
  expect(WORKBOT_DOCS_URL).toBe('https://hihu-coco.github.io/WorkBot/docs/');
  expect(help).toContain(WORKBOT_DOCS_URL);
  expect(help).toContain(WORKBOT_GUIDE_URL);
  expect(help).toContain(WORKBOT_ISSUES_URL);
  expect(about + help).not.toMatch(/LobsterAI|NetEase|网易|有道|官方社群|Official Community|@rd\./i);
  for (const key of ['shortcutGroupCowork', 'shortcutDescNewChat', 'shortcutDescStopCurrentTask', 'shortcutDescFocusPrompt',
    'shortcutOpenCowork', 'shortcutDescOpenCowork', 'coworkPermissionDescription', 'dataMigrationErrorUnsupportedFormat',
    'browserBlockedHostnamesDescription', 'browserAddBlockedHostnameDescription']) {
    expect(i18nService.t(key)).toContain('WorkBot');
  }
});

test('the default assistant recognizes legacy names without renaming custom agents', () => {
  expect(isDefaultAgentProfileName({ id: 'main', name: 'LobsterAI' })).toBe(true);
  expect(isDefaultAgentProfileName({ id: 'main', name: 'WorkBot' })).toBe(true);
  expect(isDefaultAgentProfileName({ id: 'main', name: '写作搭档' })).toBe(false);
  expect(isDefaultAgentProfileName({ id: 'other', name: 'LobsterAI' })).toBe(false);
});
