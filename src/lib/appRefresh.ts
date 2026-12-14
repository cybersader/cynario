export function isFreshnessSurface(path: string): boolean {
  return [
    '/builder',
    '/scenarios',
    '/scenarios/detail',
    '/create/with-ai',
    '/marketplace',
    '/protect',
  ].includes(path.replace(/\/$/, ''));
}

/** Unknown/missing library readiness fails closed. No refresh controls on other routes. */
export function libraryIsIdle(document: Document, path: string): boolean {
  if (path.replace(/\/$/, '') !== '/scenarios') return false;
  const ready = document.querySelector('[data-app-refresh-idle]');
  return (
    ready?.getAttribute('data-app-refresh-idle') === 'true' &&
    !document.querySelector('[role="dialog"], [aria-modal="true"], [aria-busy="true"]')
  );
}
