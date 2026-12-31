import { CheckIcon, ChevronRightIcon, FilmIcon, NoSymbolIcon, PhotoIcon, SparklesIcon } from '@heroicons/react/24/outline';
import { type MediaPreference, MediaPreferenceMode, MediaType } from '@shared/media/defaultPolicy';
import { WORKBOT_IMAGE_MODEL_ID, WORKBOT_IMAGE_MODEL_NAME, WORKBOT_VIDEO_MODEL_ID } from '@shared/workbotMedia';
import { useLayoutEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';

import { i18nService } from '../../../services/i18n';
import { isMediaAccountScopeCurrent, setMediaPreference } from '../../../services/mediaPreferences';
import type { AppDispatch, RootState } from '../../../store';
import { PROMPT_MENU_ROW_CLASS, type PromptMenuItemControl, PromptSubmenuSide } from '../../common/promptSubmenu';
import MagicIcon from '../../icons/MagicIcon';
import { resolveMediaTypeChoice } from '../mediaTypeChoice';
import { resolvePopoverClipBounds } from '../popoverPlacement';

export const workBotMediaModels = {
  image: [{ modelId: WORKBOT_IMAGE_MODEL_ID, displayName: WORKBOT_IMAGE_MODEL_NAME }],
  video: [{ modelId: WORKBOT_VIDEO_MODEL_ID, displayName: 'Wan 2.1' }],
};

const focusClass = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--lobster-primary)]';

export default function WorkBotMediaMenu({ menuItem, disabled, draftKey, onDone }: {
  menuItem: PromptMenuItemControl;
  disabled?: boolean;
  draftKey: string;
  onDone: () => void;
}) {
  const dispatch = useDispatch<AppDispatch>();
  const ownerAccountKey = useSelector((state: RootState) => state.auth.ownerAccountKey);
  const accountGeneration = useSelector((state: RootState) => state.auth.accountGeneration);
  const selection = useSelector((state: RootState) => state.cowork.mediaSelection[draftKey]);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [type, setType] = useState<MediaType>(MediaType.Image);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const title = i18nService.t('mediaGenerationMenuItem');
  const model = workBotMediaModels[type][0];
  const choice = resolveMediaTypeChoice(selection, type);
  const image = type === MediaType.Image;
  const options = [
    { mode: MediaPreferenceMode.Inherit, Icon: SparklesIcon, label: i18nService.t('mediaSystemDefault') },
    { mode: MediaPreferenceMode.Selected, Icon: image ? PhotoIcon : FilmIcon, label: model.displayName },
    { mode: MediaPreferenceMode.Off, Icon: NoSymbolIcon, label: i18nService.t(image ? 'mediaDisableImage' : 'mediaDisableVideo') },
  ];

  // Align the first row of the flyout with its trigger. In a narrow companion
  // window, stack it above or below the trigger within the clipping boundary.
  useLayoutEffect(() => {
    const button = trigger.current;
    const panel = menu.current;
    if (!menuItem.open || !button || !panel) return;
    const position = () => {
      const anchor = button.getBoundingClientRect();
      const { horizontal, vertical } = resolvePopoverClipBounds(button);
      const left = horizontal.left + 8;
      const right = horizontal.right - 8;
      const top = vertical.top + 8;
      const bottom = vertical.bottom - 8;
      panel.style.maxWidth = `${Math.max(0, right - left)}px`;
      panel.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const fitsRight = right - anchor.right >= width;
      const fitsLeft = anchor.left - left >= width;
      const useLeft = fitsLeft && (!fitsRight || menuItem.side === PromptSubmenuSide.Left);
      const stacked = !fitsLeft && !fitsRight;
      // offsetWidth stays stable while the add menu is scaling in from its corner.
      const x = stacked ? Math.max(left, Math.min(anchor.left, right - width)) - anchor.left : useLeft ? -width : button.offsetWidth;
      const y = !stacked ? anchor.top : anchor.top - top >= height ? anchor.top - height : anchor.bottom;
      panel.style.left = `${Math.round(x)}px`;
      panel.style.top = `${Math.round(Math.max(top, Math.min(y, bottom - height)) - anchor.top)}px`;
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [menuItem.open, menuItem.side, error, type]);

  const open = () => { if (!disabled) menuItem.onOpenChange(true); };
  const apply = async (mode: MediaPreference['mode']) => {
    if (saving || disabled || !ownerAccountKey) return;
    if (mode === choice.preference && (mode !== MediaPreferenceMode.Selected || model.modelId === choice.modelId)) {
      onDone();
      return;
    }
    setSaving(true);
    setError(false);
    const saved = await setMediaPreference(dispatch, { draftKey, ownerAccountKey, accountGeneration }, type,
      mode === MediaPreferenceMode.Selected ? { mode, modelId: model.modelId, modelName: model.displayName } : { mode });
    setSaving(false);
    if (!menu.current || !isMediaAccountScopeCurrent(ownerAccountKey, accountGeneration)) return;
    if (saved) onDone();
    else setError(true);
  };

  return (
    <div className="relative">
      <button type="button" ref={trigger} role="menuitem" disabled={disabled}
        aria-haspopup="menu" aria-expanded={menuItem.open} onClick={open} onMouseEnter={open} onFocus={open}
        onKeyDown={event => {
          if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          open();
          requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
        }}
        className={`${PROMPT_MENU_ROW_CLASS} ${focusClass} ${menuItem.open ? 'bg-surface-raised' : 'hover:bg-surface-raised'}`}>
        <MagicIcon className="h-5 w-5 shrink-0 text-secondary" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-secondary" />
      </button>
      {menuItem.open && <div ref={menu} role="menu" aria-label={title} aria-busy={saving}
        className="absolute z-[60] w-72 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface text-foreground shadow-popover"
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' && !(event.target as HTMLElement).closest('[role="tab"]')) {
            event.preventDefault();
            trigger.current?.focus();
            menuItem.onOpenChange(false);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === 'ArrowDown' ? index + 1 : (index < 0 ? 0 : index) - 1;
            buttons[(next + buttons.length) % buttons.length]?.focus();
          }
        }}>
        <div className="border-b border-border/60 p-2">
          <div className="flex rounded-lg bg-surface-raised p-0.5" role="tablist" aria-label={title}>
            {[MediaType.Image, MediaType.Video].map(tab => (
              <button key={tab} type="button" role="tab" aria-selected={tab === type} tabIndex={tab === type ? 0 : -1}
                disabled={saving} onClick={() => { setType(tab); setError(false); }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const next = menu.current?.querySelector<HTMLButtonElement>('[aria-selected="false"]');
                  next?.click();
                  next?.focus();
                }}
                className={`min-w-0 flex-1 rounded-md px-2 py-1.5 text-xs font-medium leading-4 transition-colors ${focusClass} ${tab === type
                  ? 'bg-surface text-foreground shadow-sm' : 'text-secondary hover:text-foreground'}`}>
                {i18nService.t(tab === MediaType.Image ? 'mediaImage' : 'mediaVideo')}
              </button>
            ))}
          </div>
        </div>
        {(error || !ownerAccountKey) && <p role="alert" className="px-3 pt-2 text-xs text-red-600 dark:text-red-400">
          {i18nService.t('mediaPreferencesUnavailable')}
        </p>}
        {options.map(({ mode, Icon, label }) => {
          const selected = choice.preference === mode && (mode !== MediaPreferenceMode.Selected || choice.modelId === model.modelId);
          return (
            <div key={mode} className="mx-1.5 border-b border-border/60 py-1 last:border-b-0">
              <button type="button" role="menuitemradio" aria-checked={selected} disabled={disabled || saving || !ownerAccountKey}
                onClick={() => void apply(mode)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] leading-5 transition-colors disabled:opacity-60 ${focusClass} ${selected
                  ? 'bg-surface-raised font-medium' : 'hover:bg-surface-raised'}`}>
                <Icon aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 ${selected ? 'text-foreground' : 'text-secondary'}`} />
                <span className="min-w-0">{label}</span>
                {mode === MediaPreferenceMode.Inherit && <span className="ml-auto min-w-0 text-right text-xs font-normal text-secondary">{model.displayName}</span>}
                <span className={`h-4 w-4 shrink-0 ${mode === MediaPreferenceMode.Inherit ? '' : 'ml-auto'}`}>
                  {selected && <CheckIcon aria-hidden="true" className="h-4 w-4 text-primary" strokeWidth={2.5} />}
                </span>
              </button>
            </div>
          );
        })}
      </div>}
    </div>
  );
}
