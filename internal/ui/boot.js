/* Runs in the head of the portal and of the sign-in page, before the first
   paint: picks the theme and loads the web fonts without blocking on them. */
(function () {
  'use strict';
  var theme = null;
  try { theme = localStorage.getItem('gr-theme'); } catch (e) { /* storage unavailable */ }
  if (theme !== 'light' && theme !== 'dark') theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);

  // A stylesheet link in the markup would hold the first paint until the font
  // host answers; one added by a script does not.
  var fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap';
  document.head.appendChild(fonts);
})();
