// Runs before the page is drawn: sets the theme, accent and pane widths that the main process put in the
// address, so the first frame already has the right look. A separate file, not an inline script, because
// the Content Security Policy allows scripts from the app only.
(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var doc = document.documentElement;
    doc.className = 'wr';
    doc.dataset.theme = params.get('theme') || 'dark';
    doc.dataset.accent = params.get('accent') || 'yellow';
    doc.style.setProperty('--sidew', (params.get('sidebarWidth') || '248') + 'px');
    doc.style.setProperty('--listw', (params.get('listWidth') || '320') + 'px');
  } catch (_) {}
})();
