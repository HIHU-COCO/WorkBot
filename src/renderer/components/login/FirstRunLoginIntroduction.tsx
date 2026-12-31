import './workbotLogin.css';

import { ArrowTopRightOnSquareIcon, ComputerDesktopIcon, KeyIcon } from '@heroicons/react/24/outline';
import { AuthGateReason } from '@shared/auth/constants';
import React, { useEffect, useState } from 'react';

import { authService } from '../../services/auth';
import { i18nService } from '../../services/i18n';
import { reportOnboardingAction } from '../../services/onboardingAnalytics';
import ChatLoginExperienceModal from '../cowork/ChatLoginExperienceModal';
import BrowserLoginWaitPanel from './BrowserLoginWaitPanel';
import { useBrowserLoginSession } from './useBrowserLoginSession';
import WorkBotAgreementNotice from './WorkBotAgreementNotice';
import WorkBotLoginForm from './WorkBotLoginForm';

interface FirstRunLoginIntroductionProps {
  onContinueAsGuest?: () => Promise<void>;
  onDismiss?: () => void;
  managedLogin?: boolean;
  forced?: boolean;
  gateReason?: AuthGateReason | null;
}

/**
 * Shared sign-in panel. A manual sign-in can be dismissed without changing onboarding.
 * - Legacy installations (`forced === false`) allow an explicit guest choice.
 * - New installations (`forced === true`) require verified sign-in.
 */
const FirstRunLoginIntroduction: React.FC<FirstRunLoginIntroductionProps> = ({
  onContinueAsGuest,
  onDismiss,
  managedLogin = false,
  forced = false,
  gateReason = AuthGateReason.FirstRun,
}) => {
  const browserSession = useBrowserLoginSession();
  const session = managedLogin ? browserSession : null;
  const [showGuest, setShowGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState<string | null | undefined>();
  const [originFailed, setOriginFailed] = useState(false);

  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (managedLogin) return;
    let current = true;
    void authService.workBotOrigin().then(value => {
      if (current) setOrigin(value);
    }).catch(() => {
      if (current) setOriginFailed(true);
    });
    return () => { current = false; };
  }, [managedLogin, retry]);
  const [continuing, setContinuing] = useState(false);
  const [continueFailed, setContinueFailed] = useState(false);
  const t = i18nService.t.bind(i18nService);
  const analyticsSource = forced ? 'forced_login_gate' : onDismiss ? 'home_account_menu' : 'first_run_gate';
  const authGateReason = onDismiss ? undefined : gateReason ?? AuthGateReason.FirstRun;

  useEffect(() => {
    reportOnboardingAction('login_introduction_exposure', {
      source: analyticsSource,
      authGateReason,
    });
    // Exposure alone must never persist a completed first-run choice.
  }, [analyticsSource, authGateReason]);

  useEffect(() => {
    if (forced && showGuest) {
      setShowGuest(false);
    }
  }, [forced, showGuest]);

  const start = () => {
    if (!managedLogin) return;
    reportOnboardingAction('guide_start_experience_click', {
      source: analyticsSource,
      authGateReason,
    });
    void authService.login().catch(() => {
      // The shared login session retains the inline error and retry action.
    });
  };

  const cancel = () => {
    reportOnboardingAction('login_cancel_click', {
      source: analyticsSource,
      authGateReason,
    });
    void authService.cancelLogin();
    setShowGuest(false);
  };

  const close = () => {
    if (continuing || busy) return;
    if (session) {
      cancel();
      return;
    }
    if (forced) return;
    if (onDismiss) return onDismiss();
    if (!onContinueAsGuest) return;
    setContinueFailed(false);
    setShowGuest(value => !value);
  };

  const continueAsGuest = async () => {
    if (forced || !onContinueAsGuest || continuing) return;
    setContinuing(true);
    setContinueFailed(false);
    try {
      await onContinueAsGuest();
      reportOnboardingAction('login_introduction_skip_click', { source: analyticsSource });
    } catch (error) {
      console.error('[Onboarding] failed to complete the guest choice:', error);
      setContinueFailed(true);
      setContinuing(false);
    }
  };

  const forcedNoticeKey = forced
    ? gateReason === AuthGateReason.SessionExpired
      ? 'forcedLoginSessionExpiredNotice'
      : gateReason === AuthGateReason.LoggedOut
        ? 'forcedLoginLoggedOutNotice'
        : null
    : null;

  const agreement = <WorkBotAgreementNotice className="login-first-run-agreement" />;

  return (
    <ChatLoginExperienceModal
      loginPending={session !== null}
      onStart={start}
      onClose={close}
      showcasePaused={session !== null || (!forced && showGuest)}
      hideClose
      dismissOnBackdrop={false}
      allowEscape={!busy && (!forced || session !== null)}
    >
      {session ? <BrowserLoginWaitPanel session={session} onRetry={start} onCancel={cancel} /> : !forced && showGuest ? (
        <div className="login-first-run-panel" data-testid="first-run-guest">
          <div>
            <p className="login-first-run-eyebrow">{t('firstRunGuestEyebrow')}</p>
            <h1 className="login-first-run-title">{t('firstRunGuestTitle')}</h1>
            <p className="login-first-run-description">{t('firstRunGuestDescription')}</p>
          </div>
          <div className="login-first-run-benefits">
            <p><ComputerDesktopIcon aria-hidden="true" />{t('firstRunGuestLocal')}</p>
            <p><KeyIcon aria-hidden="true" />{t('firstRunGuestModels')}</p>
            <p className="login-first-run-note">{t('firstRunGuestLimitations')}</p>
          </div>
          <div className="login-first-run-actions">
            <button type="button" className="login-first-run-secondary" disabled={continuing} onClick={() => { void continueAsGuest(); }}>
              {t(continuing ? 'loading' : 'firstRunGuestContinue')}
            </button>
            <button type="button" className="login-first-run-text" disabled={continuing} onClick={close}>{t('firstRunBackToLogin')}</button>
            {continueFailed && <p role="alert" className="login-first-run-note">{t('firstRunContinueFailed')}</p>}
          </div>
          {agreement}
        </div>
      ) : (
        <div className="login-first-run-panel" data-testid={forced ? 'forced-login-welcome' : 'first-run-welcome'}>
          <h1 className="wb-welcome">
            <img src="logo.png" alt="" width={36} height={36} draggable={false} />
            {t('wbWelcome')}
          </h1>
          {forcedNoticeKey && <p role="status" className="login-first-run-notice">{t(forcedNoticeKey)}</p>}
          {managedLogin ? (
            <button type="button" className="login-first-run-primary" onClick={start}>
              <ArrowTopRightOnSquareIcon aria-hidden="true" />{t('wbLegacyLogin')}
            </button>
          ) : originFailed || origin === null ? (
            <>
              <p role="alert" className="login-first-run-description">{t(originFailed ? 'wbUnavailable' : 'wbNoEndpoint')}</p>
              <button type="button" className="login-first-run-primary" onClick={() => {
                setOriginFailed(false);
                setOrigin(undefined);
                setRetry(value => value + 1);
              }}>
                {t('retry')}
              </button>
            </>
          ) : origin === undefined ? <p role="status" className="login-first-run-note">{t('loading')}</p> : (
            <WorkBotLoginForm origin={origin} busy={busy} setBusy={setBusy} />
          )}
          {!forced && onContinueAsGuest && (
            <button type="button" disabled={busy} className="login-first-run-text" onClick={close}>{t('wbGuest')}</button>
          )}
          {agreement}
          {!forced && onDismiss && (
            <button type="button" disabled={busy} className="login-first-run-text" onClick={close}>{t('cancel')}</button>
          )}
        </div>
      )}
    </ChatLoginExperienceModal>
  );
};

export default FirstRunLoginIntroduction;
