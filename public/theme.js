// Wird synchron im <head> geladen, damit Design und Akzentfarbe schon vor dem ersten Zeichnen stimmen (kein Aufblitzen).
(function () {
  var root = document.documentElement;
  function read(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  function apply() {
    var theme = read('fp_theme', 'system');
    var dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.setAttribute('data-scheme', dark ? 'dark' : 'light');
    root.setAttribute('data-accent', read('fp_accent', 'teal'));
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0a0f1c' : '#f3f5f9');
  }
  apply();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  window.fpApplyTheme = apply;
})();
