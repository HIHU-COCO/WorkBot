'use strict';
// No login state, computer identity or authorization is delivered via the QR code.
const app = 'workbot://devices/';
const android = /Android/i.test(navigator.userAgent);
const openButton = document.getElementById('open');
if (location.hash) history.replaceState(null, '', location.pathname);
openButton.href = android && /Chrome\//i.test(navigator.userAgent)
  ? 'intent://devices/#Intent;scheme=workbot;package=com.hihucoco.workbot.mobile;end'
  : app;
if (android && !/MicroMessenger/i.test(navigator.userAgent)) {
  window.addEventListener('load', () => { location.href = app; }, { once: true });
}
