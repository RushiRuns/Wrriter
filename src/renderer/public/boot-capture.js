// Runs before the page is drawn: sets the theme and accent from the address (see boot-main.js).
(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var doc = document.documentElement;
    doc.className = 'wr';
    doc.dataset.theme = params.get('theme') || 'dark';
    doc.dataset.accent = params.get('accent') || 'yellow';
  } catch (_) {}
})();
