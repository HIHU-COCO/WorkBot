'use strict';
// The QR fragment never enters the HTTP request. Only the native app may join a session.
const code = /^#([0-9]{8})$/.exec(location.hash)?.[1];
const openButton = document.getElementById('open');
if (location.hash) history.replaceState(null, '', location.pathname);
openButton.hidden = !code;
if (code) {
  document.getElementById('code').textContent = code;
  document.getElementById('pair').hidden = false;
  const deepLink = 'workbot://pair/' + code;
  openButton.href = /Android.*Chrome\//i.test(navigator.userAgent)
    ? 'intent://pair/' + code + '#Intent;scheme=workbot;package=com.hihucoco.workbot.mobile;end'
    : deepLink;
  // Some browsers require a user gesture. Keep both actions visible in that case.
  if (/Android/i.test(navigator.userAgent) && !/MicroMessenger/i.test(navigator.userAgent)) {
    window.addEventListener('load', () => { location.href = deepLink; }, { once: true });
  }
}
