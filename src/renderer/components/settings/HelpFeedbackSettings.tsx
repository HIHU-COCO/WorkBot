import { ArrowUpRightIcon } from '@heroicons/react/20/solid';
import React from 'react';

import { WORKBOT_DOCS_URL } from '../../../shared/workbot/links';
import { WORKBOT_GUIDE_URL, WORKBOT_ISSUES_URL } from '../../constants/openSource';
import { i18nService } from '../../services/i18n';
import { SETTINGS_DESCRIPTION_TEXT, SETTINGS_ITEM_TITLE_TEXT } from './settingsTypography';

interface HelpFeedbackSettingsProps {
  onOpenUserManual: () => void;
}

const rowClassName = 'flex w-full items-center gap-4 px-4 py-3.5 text-left';
const actionRowClassName = `${rowClassName} group transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-surface-raised focus:outline-none focus-visible:bg-surface-raised`;
const trailingIconClassName = 'h-4 w-4 shrink-0 text-muted transition-colors group-hover:text-foreground';

const RowText: React.FC<{ title: string; description: string }> = ({ title, description }) => (
  <div className="min-w-0 flex-1">
    <div className={`${SETTINGS_ITEM_TITLE_TEXT} font-medium text-foreground`}>{title}</div>
    <div className={`mt-0.5 truncate ${SETTINGS_DESCRIPTION_TEXT} text-secondary`}>{description}</div>
  </div>
);

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2.5">
    <h4 className="px-1 text-xs font-semibold uppercase tracking-wider text-secondary">{title}</h4>
    <div className="divide-y divide-border rounded-xl border border-border bg-surface">{children}</div>
  </section>
);

const ActionRow: React.FC<{
  title: string;
  description: string;
  external: string;
  onClick: () => void;
}> = ({ title, description, external, onClick }) => (
  <button type="button" title={external} onClick={onClick} className={actionRowClassName}>
    <RowText title={title} description={description} />
    <ArrowUpRightIcon className={trailingIconClassName} aria-hidden="true" />
  </button>
);

const HelpFeedbackSettings: React.FC<HelpFeedbackSettingsProps> = ({ onOpenUserManual }) => (
  <div className="space-y-8">
    <Group title={i18nService.t('helpGroupResources')}>
      <ActionRow
        title={i18nService.t('workbotDocs')}
        description={i18nService.t('workbotDocsDescription')}
        external={WORKBOT_DOCS_URL}
        onClick={() => { void window.electron.shell.openExternal(WORKBOT_DOCS_URL); }}
      />
      <ActionRow
        title={i18nService.t('aboutUserManual')}
        description={i18nService.t('helpUserManualDescription')}
        external={WORKBOT_GUIDE_URL}
        onClick={onOpenUserManual}
      />
    </Group>

    <Group title={i18nService.t('helpGroupContact')}>
      <ActionRow
        title={i18nService.t('feedbackTitle')}
        description={i18nService.t('feedbackSubtitle')}
        external={WORKBOT_ISSUES_URL}
        onClick={() => { void window.electron.shell.openExternal(WORKBOT_ISSUES_URL); }}
      />
    </Group>
  </div>
);

export default HelpFeedbackSettings;
