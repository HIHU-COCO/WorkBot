import React from 'react';

import { getWorkBotServiceTermsUrl } from '../../services/endpoints';
import { i18nService } from '../../services/i18n';

const WorkBotAgreementNotice: React.FC<{ className: string }> = ({ className }) => {
  const url = getWorkBotServiceTermsUrl();
  if (!url) return null;

  const [before, after] = i18nService.t('welcomeAgreementNotice').split('{link}');
  return (
    <p className={className}>
      {before}
      <button type="button" onClick={() => { void window.electron.shell.openExternal(url); }}>
        {i18nService.t('welcomeAgreementLinkText')}
      </button>
      {after}
    </p>
  );
};

export default WorkBotAgreementNotice;
