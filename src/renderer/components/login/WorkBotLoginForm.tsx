import { EyeIcon, EyeSlashIcon, ShieldCheckIcon } from '@heroicons/react/24/outline';
import { WorkBotAuthError } from '@shared/auth/workbotAccount';
import React, { useState } from 'react';

import { authService } from '../../services/auth';
import { i18nService } from '../../services/i18n';

const errorText = {
  [WorkBotAuthError.Invalid]: 'wbInvalid',
  [WorkBotAuthError.Credentials]: 'wbCredentials',
  [WorkBotAuthError.Duplicate]: 'wbDuplicate',
  [WorkBotAuthError.Busy]: 'wbRetryLater',
  [WorkBotAuthError.Unavailable]: 'wbUnavailable',
  [WorkBotAuthError.Session]: 'wbUnavailable',
  [WorkBotAuthError.Cancelled]: 'wbBack',
} as const;

interface Props {
  origin: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}

export default function WorkBotLoginForm({ origin, busy, setBusy }: Props) {
  const t = i18nService.t.bind(i18nService);
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const service = new URL(origin);
  const changeMode = (next: boolean) => {
    if (next === register || busy) return;
    setRegister(next);
    setError('');
    setPassword('');
    setVisible(false);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (register && !name.trim()) { setError('wbBadName'); return; }
    if (password.length < 10) { setError('wbInvalid'); return; }
    setError('');
    setVisible(false);
    setBusy(true);
    const result = await authService.signInWorkBot({ email, password, register, name: register ? name : undefined });
    if (!result.success) {
      setError(errorText[result.error]);
      if (result.error === WorkBotAuthError.Credentials) setPassword('');
    }
    setBusy(false);
  };

  return (
    <>
      <div className="wb-modes" role="group" aria-label={t('wbWelcome')}>
        <button type="button" aria-pressed={!register} disabled={busy} onClick={() => changeMode(false)}>{t('wbEmailLogin')}</button>
        <button type="button" aria-pressed={register} disabled={busy} onClick={() => changeMode(true)}>{t('wbRegister')}</button>
      </div>
      <form className="wb-form" onSubmit={submit} aria-busy={busy} onInput={() => setError('')}>
        {register && <label>{t('wbName')}
          <input name="name" required autoComplete="nickname" maxLength={36} value={name} disabled={busy}
            placeholder={t('wbNameHint')} onChange={event => setName(event.target.value)} />
        </label>}
        <label>{t('wbEmail')}
          <input name="email" type="email" required maxLength={254} autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={email} placeholder={t('wbEmailHint')} disabled={busy} onChange={event => setEmail(event.target.value)} />
        </label>
        <div className="wb-password">
          <label>{t('wbPassword')}
            <input type={visible ? 'text' : 'password'} name="password" required maxLength={128}
              autoComplete={register ? 'new-password' : 'current-password'} spellCheck={false} autoCapitalize="none"
              value={password} placeholder={t(register ? 'wbPasswordNew' : 'wbPasswordHint')} disabled={busy}
              onChange={event => setPassword(event.target.value)} />
          </label>
          <button type="button" className="wb-show" aria-label={t(visible ? 'wbHidePassword' : 'wbShowPassword')}
            disabled={busy} onClick={() => setVisible(value => !value)}>
            {visible ? <EyeSlashIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
          </button>
        </div>
        {error ? <p role="alert" className="wb-error">{t(error)}</p> : (
          <p className="wb-server" title={origin}>
            <ShieldCheckIcon aria-hidden="true" />
            {service.hostname === '127.0.0.1' ? t('wbLoopback') : t('wbServer').replace('{host}', service.host)}
          </p>
        )}
        <button type="submit" className="login-first-run-primary" disabled={busy}>
          {busy && <span className="login-first-run-spinner" aria-hidden="true" />}
          {t(busy ? (register ? 'wbCreating' : 'wbBusy') : (register ? 'wbSignUpAndGo' : 'wbSubmit'))}
        </button>
      </form>
    </>
  );
}
