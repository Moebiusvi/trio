// Runs before the first paint, so the light look doesn't start with a dark flash. A file of its own
// because the app allows no inline scripts. useAppearance (src/lib/hooks.ts) takes over.
(() => {
  let theme = 'dark';
  try {
    theme = JSON.parse(localStorage.getItem('trio') ?? '{}').state?.theme ?? theme;
  } catch {
    // damaged or blocked: dark
  }
  if (theme === 'system')
    theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
})();
