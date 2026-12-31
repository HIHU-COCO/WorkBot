import { ArrowTopRightOnSquareIcon, ChevronRightIcon, FilmIcon, PhotoIcon } from '@heroicons/react/24/outline';
import { MediaKind } from '@shared/workbotMedia';
import { useRef } from 'react';

import { i18nService } from '../../../services/i18n';
import { PROMPT_MENU_ROW_CLASS, PROMPT_SUBMENU_POSITION_CLASS, type PromptMenuItemControl } from '../../common/promptSubmenu';
import MagicIcon from '../../icons/MagicIcon';

const actions = [
  { kind: MediaKind.Image, title: 'studioImage', Icon: PhotoIcon },
  { kind: MediaKind.Video, title: 'studioVideo', Icon: FilmIcon },
];

export default function WorkBotMediaMenu({ menuItem, disabled, onSelect, onOpenMain }: {
  menuItem: PromptMenuItemControl;
  disabled?: boolean;
  onSelect: (kind: MediaKind) => void;
  onOpenMain?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = () => { if (!disabled) menuItem.onOpenChange(true); };
  const title = i18nService.t('mediaGenerationMenuItem');
  // The generation bridge is deliberately limited to the main window.
  if (onOpenMain) {
    return (
      <button type="button" role="menuitem" disabled={disabled} onClick={onOpenMain}
        onMouseEnter={() => menuItem.onOpenChange(false)} onFocus={() => menuItem.onOpenChange(false)}
        className={PROMPT_MENU_ROW_CLASS + ' hover:bg-surface-raised'}>
        <MagicIcon className="h-5 w-5 shrink-0 text-secondary" />
        <span className="min-w-0 flex-1">
          {title}<span className="block text-xs text-secondary">{i18nService.t('desktopCompanionResultOpenMain')}</span>
        </span>
        <ArrowTopRightOnSquareIcon className="h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
      </button>
    );
  }
  return (
    <>
      <button type="button" ref={trigger} role="menuitem" disabled={disabled}
        aria-haspopup="menu" aria-expanded={menuItem.open} onClick={open} onMouseEnter={open} onFocus={open}
        onKeyDown={event => {
          if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          open();
          requestAnimationFrame(() => menu.current?.querySelector('button')?.focus());
        }}
        className={`${PROMPT_MENU_ROW_CLASS} ${menuItem.open ? 'bg-surface-raised' : 'hover:bg-surface-raised'}`}>
        <MagicIcon className="h-5 w-5 shrink-0 text-secondary" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-secondary" />
      </button>
      {menuItem.open && <div ref={menu} role="menu" aria-label={title}
        className={`${PROMPT_SUBMENU_POSITION_CLASS[menuItem.side]} z-[60] w-48 rounded-xl border border-border bg-surface py-1 shadow-popover max-[411px]:bottom-full max-[411px]:left-0 max-[411px]:right-auto`}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            trigger.current?.focus();
            menuItem.onOpenChange(false);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const buttons = menu.current?.querySelectorAll('button');
            if (buttons) buttons[document.activeElement === buttons[0] ? 1 : 0]?.focus();
          }
        }}>
        {actions.map(({ kind, title: label, Icon }) => (
          <button key={kind} type="button" disabled={disabled} role="menuitem" aria-haspopup="dialog"
            className={`${PROMPT_MENU_ROW_CLASS} hover:bg-surface-raised focus-visible:bg-surface-raised focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--lobster-primary)]`} onClick={() => onSelect(kind)}>
            <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-secondary" />{i18nService.t(label)}
          </button>
        ))}
      </div>}
    </>
  );
}
