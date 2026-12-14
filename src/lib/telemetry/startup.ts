import * as milestones from './milestones';
import { installPassiveDiagnosticListeners } from './ringBuffer';
import { attachSiteHooks } from './siteHooks';

export function installSiteTelemetry(): void {
  if (typeof window === 'undefined') return;
  attachSiteHooks(milestones);
  installPassiveDiagnosticListeners();
}
