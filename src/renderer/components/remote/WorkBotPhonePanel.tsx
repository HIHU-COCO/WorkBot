import { CheckCircleIcon, DevicePhoneMobileIcon } from '@heroicons/react/24/outline';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';

import { PhoneAction, type PhoneView } from '../../../shared/workbotPhone/constants';
import { i18nService } from '../../services/i18n';
import SettingsSwitch from '../settings/SettingsSwitch';

const t = (key: string) => i18nService.t(key);
const actionStyle = 'rounded-lg px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50';

export function WorkBotPhonePanel({ onLogin }: { onLogin: () => void }) {
  const [state, setState] = useState<PhoneView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const serial = useRef(0);
  const locked = useRef(false);
  async function update(action: PhoneAction, check?: string) {
    if (locked.current) return;
    const change = action !== PhoneAction.State;
    const seq = ++serial.current;
    if (change) { locked.current = true; setBusy(true); }
    try {
      const next = await window.electron.workbotPhone(action, check);
      if (seq === serial.current) { setState(next); setError(false); }
    } catch {
      if (seq === serial.current) setError(true);
    } finally {
      if (change) { locked.current = false; setBusy(false); }
    }
  }
  useEffect(() => {
    void update(PhoneAction.State);
    const timer = window.setInterval(() => void update(PhoneAction.State), 1000);
    return () => { window.clearInterval(timer); serial.current += 1; };
  }, []);
  const active = state?.phase === 'pair' || state?.phase === 'confirm' || state?.phase === 'connected';
  const seconds = Math.max(0, Math.ceil(((state?.expires ?? 0) - Date.now()) / 1000));
  const title = state?.phase === 'pair' ? 'wbPhoneScan' : state?.phase === 'confirm' ? 'wbPhoneVerify'
    : state?.phase === 'connected' ? 'wbPhoneOnline' : state?.phase === 'expired' ? 'wbPhoneExpired'
      : state?.phase === 'unavailable' || error ? 'wbPhoneUnavailable'
        : state?.phase === 'signedOut' ? 'remoteSignedOut' : state ? 'wbPhoneEnable' : 'remoteLoading';
  return (
    <div className="mx-auto max-w-md text-[13px]">
      <div className="flex flex-col items-center gap-2 px-5 py-4 text-center">
        {state?.phase === 'pair' && state.url ? (
          <div className="rounded-xl bg-white p-1.5 shadow-sm ring-1 ring-black/5">
            <QRCodeSVG value={state.url} title={t('wbPhoneScan')} size={168} marginSize={4} />
          </div>
        ) : state?.phase === 'connected' ? (
          <CheckCircleIcon className="h-9 w-9 text-emerald-600" aria-hidden="true" />
        ) : <DevicePhoneMobileIcon className="h-8 w-8 text-primary" aria-hidden="true" />}
        <p role="status" className="font-medium text-foreground">{t(title)}</p>
        {state?.phase === 'pair' && (
          <>
            <p className="leading-5 text-secondary">{t('wbPhoneAppCode')}</p>
            <p className="select-text text-[22px] font-semibold tabular-nums tracking-widest">{state.code?.slice(0, 4)} {state.code?.slice(4)}</p>
            <p className="text-xs text-secondary">{t('wbPhoneExpires').replace('{n}', String(seconds))}</p>
          </>
        )}
        {state?.phase === 'confirm' && (
          <>
            <strong className="text-[26px] tabular-nums tracking-widest">{state.check}</strong>
            <p className="text-xs leading-5 text-secondary">{t('wbPhoneConsent')}</p>
            <div className="flex w-full gap-2">
              <button type="button" className={actionStyle + ' flex-1 border border-border hover:bg-foreground/5'} disabled={busy}
                onClick={() => void update(PhoneAction.Close)}>{t('wbPhoneReject')}</button>
              <button type="button" className={actionStyle + ' flex-1 bg-foreground text-surface hover:opacity-90'} disabled={busy || !seconds || state.reconnecting}
                onClick={() => void update(PhoneAction.Approve, state.check)}>{t('wbPhoneApprove')}</button>
            </div>
          </>
        )}
        {state?.phase === 'connected' && <p className="text-xs leading-5 text-secondary">{t('wbPhoneActive')}</p>}
        {state?.phase === 'off' && <p className="leading-5 text-secondary">{t('wbPhoneHelp')}</p>}
        {state?.phase === 'signedOut' && <button className={actionStyle + ' text-primary'} onClick={onLogin}>{t('wbPhoneLogin')}</button>}
        {state?.phase === 'expired' && <button className={actionStyle + ' text-primary'} onClick={() => void update(PhoneAction.Open)} disabled={busy}>{t('wbPhoneAgain')}</button>}
        {(error || state?.reconnecting) && <p role="alert" className="text-xs text-secondary">{t('wbPhoneReconnect')}</p>}
      </div>
      <div className="divide-y divide-border border-t border-border px-5 py-1">
        <div className="flex min-h-12 items-center justify-between gap-4">
          {t('remoteAllowConnection')}
          <SettingsSwitch compact checked={active} label={t('remoteAllowConnection')}
            disabled={busy || !state || state.phase === 'signedOut'}
            onClick={() => void update(active ? PhoneAction.Close : PhoneAction.Open)} />
        </div>
        <div className="flex min-h-12 items-center justify-between gap-4">
          {t('remoteKeepAwake')}
          <SettingsSwitch compact checked={!!state?.awake} label={t('remoteKeepAwake')} disabled={busy || !active}
            onClick={() => void update(PhoneAction.Awake)} />
        </div>
      </div>
    </div>
  );
}
