/** Refresh the visible selection when another tab changes the library or this page is restored. */
export function watchMarketplaceSavedCopies(refresh: () => void): () => void {
  function onStorage(event: StorageEvent): void {
    if (event.storageArea !== window.localStorage) return;
    // The family includes the library index, Scenario bodies, origins and revisions.
    if (
      event.key === null ||
      event.key === 'cynario_scenarios' ||
      event.key.startsWith('cynario_scenario_')
    ) {
      refresh();
    }
  }

  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', refresh);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', refresh);
  };
}
