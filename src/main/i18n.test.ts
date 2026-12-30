import { afterEach, describe, expect, test } from 'vitest';

import { getLanguage, lookupTranslation, setLanguage, t } from './i18n';

describe('main i18n lookupTranslation', () => {
  const initialLanguage = getLanguage();

  afterEach(() => {
    setLanguage(initialLanguage);
  });

  test.each(['zh', 'en'] as const)('desktop prompts identify WorkBot and quota errors avoid external links in %s', language => {
    setLanguage(language);
    for (const key of ['trayShowWindow', 'trayCompletedTaskTooltip', 'appQuitConfirmTitle',
      'browserCredentialApprovalSubtitle', 'browserCredentialSelectionSubtitle', 'dataMigrationBackupDialogTitle',
      'dataMigrationRestoreDialogTitle', 'dataMigrationBackupArchiveFilter', 'coworkGatewaySessionSyncTimeout']) {
      expect(t(key), key).toContain('WorkBot');
    }
    for (const key of ['coworkErrorFreeQuotaExhausted', 'coworkErrorQuotaExhausted']) {
      expect(lookupTranslation(key)).toBeTruthy();
      expect(t(key)).not.toMatch(/https?:|lobsterai|youdao/i);
    }
  });

  test('returns translated copy for known keys in the active language', () => {
    setLanguage('zh');
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toBe(t('coworkErrorOAuthInvalid'));

    setLanguage('en');
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toBe(t('coworkErrorOAuthInvalid'));
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toContain('OAuth');
  });

  test('returns undefined for missing or prototype keys instead of echoing the raw key', () => {
    expect(lookupTranslation('nonExistentTranslationKey')).toBeUndefined();
    expect(lookupTranslation('toString')).toBeUndefined();
    expect(lookupTranslation('constructor')).toBeUndefined();
    expect(t('nonExistentTranslationKey')).toBe('nonExistentTranslationKey');
  });
});
