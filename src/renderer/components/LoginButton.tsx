import { ArrowPathIcon, QuestionMarkCircleIcon } from '@heroicons/react/24/outline';
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useSelector } from 'react-redux';

import { FeedbackUiEvent } from '../../shared/feedback/constants';
import logoutIconUrl from '../assets/icons/logout.svg';
import { EnterpriseAccountMenu } from '../features/enterpriseAccount/components/EnterpriseAccountMenu';
import { selectEnterpriseAccountContext } from '../features/enterpriseAccount/selectors';
import { authService } from '../services/auth';
import { BrowserLoginStatus } from '../services/browserLoginSession';
import { i18nService } from '../services/i18n';
import { LogReporterAction, reportYdAnalyzer } from '../services/logReporter';
import { RootState } from '../store';
import { AccountConnectionNotice } from './AccountConnectionNotice';
import { AccountConnectionState, getAccountConnectionState } from './accountConnectionState';
import {
  type AccountPlanAnalyticsContext,
  getAccountMenuDisplayName,
  getAccountPlanPresentation,
} from './accountMenuState';
import UserAvatarIcon from './icons/UserAvatarIcon';
import BrowserLoginStatusCard from './login/BrowserLoginStatusCard';
import FirstRunLoginIntroduction from './login/FirstRunLoginIntroduction';
import { useBrowserLoginSession } from './login/useBrowserLoginSession';
import LogoutConfirmDialog from './LogoutConfirmDialog';

const ACCOUNT_MENU_ANALYTICS_SOURCE = 'home_account_menu';
const reportAccountMenuAction = (
  actionType: string,
  options: {
    accountMode?: AccountPlanAnalyticsContext['accountMode'];
    creditItemCount?: number;
    canUpgrade?: boolean;
    errorCode?: string;
    hasCredits?: boolean;
    hasSubscriptionPlan?: boolean;
    isLoggedIn?: boolean;
    planTier?: AccountPlanAnalyticsContext['planTier'];
    result?: 'success' | 'failed';
    subscriptionStatus?: string;
  } = {},
): void => {
  console.debug('[LoginButton] reporting account menu analytics');
  void reportYdAnalyzer({
    action: LogReporterAction.AccountMenuAction,
    source: ACCOUNT_MENU_ANALYTICS_SOURCE,
    actionType,
    accountMode: options.accountMode,
    canUpgrade: options.canUpgrade,
    errorCode: options.errorCode,
    result: options.result,
    isLoggedIn: options.isLoggedIn ?? true,
    hasCredits: options.hasCredits,
    hasSubscriptionPlan: options.hasSubscriptionPlan,
    creditItemCount: options.creditItemCount,
    planTier: options.planTier,
    subscriptionStatus: options.subscriptionStatus,
  });
};

const writeAccountMenuRendererLog = (
  level: 'debug' | 'warn',
  message: string,
): void => {
  try {
    window.electron?.log?.fromRenderer?.(level, 'LoginButton', message);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.debug(`[LoginButton] renderer log unavailable: ${errorMessage}`);
  }
};

const formatDate = (dateStr: string | null): string => {
  if (!dateStr) return '';
  const dateMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) return dateStr;
  return `${dateMatch[1]}.${dateMatch[2]}.${dateMatch[3]}`;
};

interface AccountMenuActionProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void | Promise<void>;
  danger?: boolean;
}

const AccountMenuAction: React.FC<AccountMenuActionProps> = ({
  icon,
  label,
  onClick,
  danger = false,
}) => (
  <button
    type="button"
    onClick={() => void onClick()}
    className={`mx-2 flex w-[calc(100%-1rem)] cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] transition-colors hover:bg-surface-raised ${
      danger ? 'text-red-500' : 'text-foreground'
    }`}
  >
    {icon}
    <span className="min-w-0 flex-1 truncate">{label}</span>
  </button>
);

const AccountMenuSeparator: React.FC = () => (
  <div role="separator" className="mx-4 h-px bg-border" />
);

const DiamondSparkleIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="3 3 18 18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-4 w-4 shrink-0 text-[#111111] dark:text-white"
    aria-hidden="true"
  >
    <path d="M12 4.75 14.15 9.85 19.25 12 14.15 14.15 12 19.25 9.85 14.15 4.75 12 9.85 9.85 12 4.75Z" />
  </svg>
);

interface AccountPlanSummaryProps {
  label: string;
  expiresAt: string | null;
}

const AccountPlanSummary: React.FC<AccountPlanSummaryProps> = ({
  label,
  expiresAt,
}) => {
  const isEnglish = i18nService.getLanguage() === 'en';
  const expiryText = expiresAt
    ? i18nService.t('authPlanExpiresAt').replace('{date}', formatDate(expiresAt))
    : null;

  return (
    <div className="flex w-full items-center gap-2 px-4 py-2 text-left text-[13px] text-foreground">
      <DiamondSparkleIcon />
      {isEnglish ? (
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" title={label}>
            {label}
          </span>
          {expiryText && (
            <span className="mt-0.5 block truncate text-[9px] leading-3 text-secondary">
              {expiryText}
            </span>
          )}
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className={expiryText ? 'max-w-[64px] shrink-0 truncate font-medium' : 'min-w-0 flex-1 truncate font-medium'}
            title={label}
          >
            {label}
          </span>
          {expiryText && (
            <span className="shrink-0 whitespace-nowrap text-[9px] leading-4 text-secondary">
              {expiryText}
            </span>
          )}
        </span>
      )}
    </div>
  );
};

const PortalMenuIcon: React.FC<{ src: string; darkInvert?: boolean }> = ({
  src,
  darkInvert = false,
}) => (
  <img
    src={src}
    alt=""
    className={`h-4 w-4 shrink-0 ${darkInvert ? 'dark:invert' : ''}`}
    aria-hidden="true"
  />
);

const UserMenu: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const user = useSelector((state: RootState) => state.auth.user);
  const profileSummary = useSelector((state: RootState) => state.auth.profileSummary);
  const accessState = useSelector((state: RootState) => state.auth.accessState);
  const connectionState = useSelector((state: RootState) => getAccountConnectionState(state.auth));
  const isEn = i18nService.getLanguage() === 'en';
  useEffect(() => {
    if (!connectionState) void authService.recoverAccount();
  }, [connectionState]);

  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await authService.logout();
      reportAccountMenuAction('logout', {
        creditItemCount: creditItems.length,
        hasCredits,
        result: 'success',
      });
      onClose();
    } catch (error) {
      reportAccountMenuAction('logout', {
        creditItemCount: creditItems.length,
        hasCredits,
        result: 'failed',
      });
      throw error;
    } finally {
      setLoggingOut(false);
      setLogoutConfirmOpen(false);
    }
  };

  const creditItems = profileSummary?.creditItems ?? [];
  const hasCredits = creditItems.length > 0;
  const accountName = getAccountMenuDisplayName({
    fallback: i18nService.t('myAccount'),
    profileNickname: profileSummary?.nickname,
    userNickname: user?.nickname,
    userPhone: user?.phone,
  });
  const accountPlan = getAccountPlanPresentation(creditItems, isEn);
  const visibleAccountPlan = user?.accountMode === 'enterprise' ? null : accountPlan;
  const showFreePlan = (
    user?.accountMode !== 'enterprise'
    && profileSummary !== null
    && visibleAccountPlan === null
  );

  return (
    <div className="absolute bottom-full left-[-0.5rem] z-50 mb-1 max-h-[calc(100vh-4rem)] w-[14.5rem] overflow-x-hidden overflow-y-auto rounded-xl border border-border bg-surface shadow-popover popover-enter">
      {/* Account info */}
      <div className="border-b border-border px-4 py-3">
        <div className="truncate text-sm font-medium text-foreground">
          {accountName}
        </div>
        {connectionState && (
          <AccountConnectionNotice state={connectionState} className="mt-2 w-full text-xs" />
        )}
      </div>

      <div className="py-1">
        {visibleAccountPlan && (
          <AccountPlanSummary
            label={visibleAccountPlan.label}
            expiresAt={visibleAccountPlan.expiresAt}
          />
        )}
        {showFreePlan && (
          <AccountPlanSummary
            label={i18nService.t('planFree')}
            expiresAt={null}
          />
        )}
        <AccountMenuAction
          icon={<QuestionMarkCircleIcon className="h-4 w-4 shrink-0 text-[#111111] dark:text-white" aria-hidden="true" />}
          label={i18nService.t('feedbackTitle')}
          onClick={() => {
            onClose();
            window.dispatchEvent(new Event(FeedbackUiEvent.Open));
          }}
        />
      </div>

      <AccountMenuSeparator />

      {/* Session actions */}
      <div className="py-1">
        <AccountMenuAction
          icon={<PortalMenuIcon src={logoutIconUrl} darkInvert />}
          label={i18nService.t('authLogout')}
          onClick={() => setLogoutConfirmOpen(true)}
        />
      </div>
      {logoutConfirmOpen && (
        <LogoutConfirmDialog
          isLoggingOut={loggingOut}
          loginRequired={Boolean(accessState?.loginRequired)}
          onCancel={() => setLogoutConfirmOpen(false)}
          onConfirm={() => void handleLogout()}
        />
      )}
    </div>
  );
};

interface LoginButtonProps {
  onActivate?: () => void;
  dismissMenu?: boolean;
  managedLogin?: boolean;
  loggedOutVariant?: 'default' | 'sidebarPromo';
}

const LoginButton: React.FC<LoginButtonProps> = ({
  onActivate,
  dismissMenu = false,
  managedLogin = false,
  loggedOutVariant = 'default',
}) => {
  const {
    accountGeneration,
    isLoggedIn,
    isLoading,
    sessionStatus,
    ownerAccountKey,
    profileSummary,
    user,
  } = useSelector((state: RootState) => state.auth);
  const connectionState = getAccountConnectionState({ isLoading, isLoggedIn, sessionStatus });
  const enterpriseAccountContext = useSelector(selectEnterpriseAccountContext);
  const [showMenu, setShowMenu] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [loginStarting, setLoginStarting] = useState(false);
  const loginStartingRef = useRef(false);
  const loginSession = useBrowserLoginSession();
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  useLayoutEffect(() => {
    if (!dismissMenu) return;
    setShowMenu(false);
  }, [dismissMenu]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target;
      const isEnterpriseAccountFlyout = target instanceof Element
        && target.closest('[data-enterprise-account-flyout="true"]') !== null;
      const isAccountMenuFlyout = target instanceof Element
        && target.closest('[data-account-menu-flyout="true"]') !== null;
      // Dialogs opened from the menu (e.g. the logout confirmation) are portaled
      // to <body>; clicks inside them must not dismiss the menu that owns them.
      const isInsideModal = target instanceof Element
        && target.closest('[data-app-modal]') !== null;
      if (
        containerRef.current
        && !containerRef.current.contains(target as Node)
        && !isEnterpriseAccountFlyout
        && !isAccountMenuFlyout
        && !isInsideModal
      ) {
        setShowMenu(false);
      }
    };
    if (showMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showMenu]);

  useEffect(() => {
    setShowMenu(false);
    if (isLoggedIn) setShowLogin(false);
  }, [ownerAccountKey, accountGeneration, isLoggedIn]);

  const handleClick = async () => {
    if (isLoading) return;
    onActivate?.();
    if (connectionState) {
      setShowMenu(current => !current);
      return;
    }
    if (isLoggedIn) {
      const creditItemCount = profileSummary?.creditItems?.length ?? 0;
      if (showMenu) {
        setShowMenu(false);
        reportAccountMenuAction('close_menu', {
          creditItemCount,
          hasCredits: creditItemCount > 0,
          isLoggedIn: true,
        });
        return;
      }
      reportAccountMenuAction('open_menu', {
        creditItemCount,
        hasCredits: creditItemCount > 0,
        isLoggedIn: true,
      });
      setShowMenu(true);
      return;
    }
    setShowMenu(false);
    if (managedLogin) await handleLogin();
    else setShowLogin(true);
  };

  const handleLogin = async () => {
    // The browser handoff can take a few seconds; repeat clicks would only
    // open extra login tabs.
    // The ref also catches clicks that land before the disabled state renders.
    if (loginStartingRef.current) return;
    loginStartingRef.current = true;
    const loginVariant = useSidebarPromoLogin ? 'sidebar_promo' : 'default';
    writeAccountMenuRendererLog('debug', `login requested variant=${loginVariant}`);
    setLoginStarting(true);
    try {
      const result = await authService.login();
      if (!result.success) {
        writeAccountMenuRendererLog(
          'warn',
          `login browser handoff failed variant=${loginVariant} reason=${result.reason ?? 'unknown'}`,
        );
      }
      reportAccountMenuAction('login', {
        isLoggedIn: false,
        result: result.success ? 'success' : 'failed',
        errorCode: result.success ? undefined : (result.reason ?? 'unknown'),
      });
    } catch (error) {
      writeAccountMenuRendererLog('warn', `login request failed variant=${loginVariant}`);
      reportAccountMenuAction('login', {
        isLoggedIn: false,
        result: 'failed',
      });
      throw error;
    } finally {
      loginStartingRef.current = false;
      if (mountedRef.current) setLoginStarting(false);
    }
  };

  const useSidebarPromoLogin = !isLoggedIn && !connectionState && loggedOutVariant === 'sidebarPromo';
  // The session also reflects logins started from other entry points.
  const loginSessionActive = !isLoggedIn && !connectionState && loginSession !== null;
  const loginOpening = loginStarting || (loginSessionActive && (
    loginSession.status === BrowserLoginStatus.Opening || loginSession.status === BrowserLoginStatus.Verifying
  ));
  const loginInProgress = loginOpening || (loginSessionActive && loginSession.status === BrowserLoginStatus.Waiting);
  const loginStatusCardVisible = loginSessionActive
    && (loginSession.status !== BrowserLoginStatus.Opening || loginSession.url !== null);
  const loginButtonTitle = (() => {
    if (connectionState) return i18nService.t(isLoading ? 'authRestoringSession' : 'authConnectionUnavailable');
    if (loginOpening) return i18nService.t('loginStarting');
    if (loginInProgress) return i18nService.t('browserLoginWaitingTitle');
    return undefined;
  })();

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleClick}
        disabled={isLoading || loginOpening}
        aria-busy={isLoading || loginInProgress}
        title={loginButtonTitle}
        className={
          useSidebarPromoLogin
            ? `peer sidebar-login-rainbow inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium leading-none transition-[filter,transform] ${loginInProgress ? 'min-w-[5.75rem]' : 'w-[5.75rem]'}`
            : 'inline-flex h-8 min-w-0 items-center justify-start gap-2 rounded-[10px] px-2 text-[length:var(--lobster-text-sidebarCompact)] font-medium text-foreground/90 transition-colors hover:bg-[var(--lobster-sidebar-item-hover)] hover:text-foreground cursor-pointer'
        }
      >
        {isLoggedIn || connectionState ? (
          <>
            {user?.avatarUrl ? (
              <img src={user.avatarUrl} alt="" className="h-5 w-5 shrink-0 rounded-full" />
            ) : (
              <UserAvatarIcon className="h-5 w-5 shrink-0" />
            )}
            <span className="truncate max-w-[120px]">{i18nService.t('myAccount')}</span>
            {connectionState === AccountConnectionState.Restoring && (
              <ArrowPathIcon className="h-3.5 w-3.5 shrink-0 animate-spin text-secondary" />
            )}
          </>
        ) : (
          useSidebarPromoLogin ? (
            loginInProgress ? (
              <>
                <ArrowPathIcon className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                {i18nService.t('browserLoginWaitingLabel')}
              </>
            ) : (
              i18nService.t('sidebarLoginNow')
            )
          ) : (
            <>
              {loginInProgress ? (
                <ArrowPathIcon className="h-4 w-4 shrink-0 animate-spin text-secondary" aria-hidden="true" />
              ) : (
                <UserAvatarIcon className="h-4 w-4 shrink-0" />
              )}
              {i18nService.t(loginInProgress ? 'browserLoginWaitingLabel' : 'login')}
            </>
          )
        )}
      </button>
      {showLogin && !isLoggedIn && (
        <FirstRunLoginIntroduction onDismiss={() => setShowLogin(false)} />
      )}
      {!showLogin && loginStatusCardVisible && (
        <BrowserLoginStatusCard
          session={loginSession}
          onRetry={() => void handleLogin()}
          onDismiss={() => { void authService.cancelLogin(); }}
        />
      )}
      {showMenu && !isLoggedIn && connectionState && (
        <div className="absolute bottom-full left-0 z-50 mb-1 w-64 rounded-xl border border-border bg-surface p-3 shadow-popover">
          <AccountConnectionNotice state={connectionState} className="w-full text-xs" />
        </div>
      )}
      {showMenu && isLoggedIn && (
        enterpriseAccountContext
          ? (
            <EnterpriseAccountMenu
              context={enterpriseAccountContext}
              onClose={() => setShowMenu(false)}
            />
          )
          : (
            <UserMenu onClose={() => setShowMenu(false)} />
          )
      )}
    </div>
  );
};

export default LoginButton;
