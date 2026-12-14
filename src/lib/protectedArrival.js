/* global URL, URLSearchParams, document, location, history, addEventListener, sessionStorage, localStorage, crypto */
// The shipped document identifies its surface; the host may serve the very same
// bytes at a clean URL, an index.html alias, or behind a path prefix.
(() => {
  const { protectedPage, visitPrefix, visitTtl } = document.currentScript.dataset;
  const reference = (value) => (/^[a-zA-Z0-9_.-]{1,256}$/.test(value) ? value : '');
  // Test only whether reads are allowed. Never write a probe or touch app records.
  // An actual refusal to stage a participant visit is handled by checkpoint below.
  function canReadSiteStorage() {
    try {
      localStorage.getItem('cynario:protected-storage-check');
      sessionStorage.getItem('cynario:protected-storage-check');
      return true;
    } catch {
      return false;
    }
  }
  function checkpoint(raw) {
    if (!raw || raw.length > 2048) return 'unavailable';
    try {
      const source = new URL(raw);
      if (
        !['https:', 'http:'].includes(source.protocol) ||
        source.username ||
        source.password ||
        source.hash
      )
        return 'unavailable';
    } catch {
      return 'unavailable';
    }
    try {
      // Bound outstanding unsaved arrivals even if application hydration is blocked.
      const pending = Object.keys(sessionStorage)
        .filter((key) => key.startsWith(visitPrefix))
        .sort();
      for (const key of pending.slice(0, Math.max(0, pending.length - 7)))
        sessionStorage.removeItem(key);
      const visit = `${Date.now() + Number(visitTtl)}.${crypto.randomUUID()}`;
      // Write BEFORE removing the only copy in the visible URL. The history
      // entry gets only the opaque lookup key, never this raw address.
      sessionStorage.setItem(visitPrefix + visit, raw);
      return visit;
    } catch {
      // The live document can finish this visit even if the session refuses writes.
      // A symbol property is not an HTML attribute, history entry, or storage record.
      Reflect.set(document.documentElement, Symbol.for('cynario.protected-arrival'), raw);
      return 'memory-only';
    }
  }
  function captureCampaign() {
    const url = new URL(location.href);
    if (!url.search && !url.hash) return;
    const fragment = new URLSearchParams(url.hash.slice(1));
    const params = fragment.has('source') ? fragment : url.searchParams;
    const entry = fragment.get('entry') ?? params.get('entry');
    let coordinate;
    if (document.documentElement.hasAttribute('data-campaign-storage-blocked'))
      coordinate = { visit: 'unavailable' };
    else if (params.has('sourceId')) coordinate = { sourceId: reference(params.get('sourceId')) };
    else if (params.has('saved')) coordinate = { saved: reference(params.get('saved')) };
    else if (params.has('visit'))
      coordinate = { visit: reference(params.get('visit')), borrowed: true };
    else coordinate = { visit: checkpoint(params.get('source')) };
    history.replaceState({ campaign: { ...coordinate, entry } }, '', url.pathname);
  }
  if (protectedPage === 'campaign') {
    document.documentElement.toggleAttribute(
      'data-campaign-storage-blocked',
      !canReadSiteStorage()
    );
    captureCampaign();
    document.documentElement.toggleAttribute(
      'data-campaign-reopen',
      history.state?.campaign?.visit === 'memory-only' &&
        !Reflect.has(document.documentElement, Symbol.for('cynario.protected-arrival'))
    );
    addEventListener('hashchange', () => {
      // The new document captures the fragment itself; do not strand a volatile
      // checkpoint in the document about to be replaced.
      if (location.hash) location.reload();
    });
  } else if (protectedPage === 'player') {
    const url = new URL(location.href);
    if (
      !url.searchParams.getAll('origin').includes('protected') ||
      !url.searchParams.has('originSource')
    )
      return;
    url.searchParams.set('originVisit', checkpoint(url.searchParams.get('originSource')));
    url.searchParams.delete('originSource');
    const entry = url.searchParams.get('originEntry');
    url.searchParams.delete('originEntry');
    url.hash = entry ? new URLSearchParams({ entry }).toString() : '';
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
})();
