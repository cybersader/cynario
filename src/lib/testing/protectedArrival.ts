import script from '../protectedArrival.js?raw';
import { VISIT_PREFIX, VISIT_TTL_MS } from '../protectedNavigation';

/** Execute the actual parser-blocking artifact with the attributes supplied by Layout. */
export function runProtectedHead(page: 'campaign' | 'player'): void {
  const element = document.createElement('script');
  Object.assign(element.dataset, {
    protectedPage: page,
    visitPrefix: VISIT_PREFIX,
    visitTtl: String(VISIT_TTL_MS),
  });
  new Function('document', script)({
    currentScript: element,
    documentElement: document.documentElement,
  });
}
