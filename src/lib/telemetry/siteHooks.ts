import type * as milestones from './milestones';

// Shared storage, report and Player code also runs in standalone recovery and SCORM.
// Neither entry may import site config or adapters. Only site boot supplies these hooks.
export let siteHooks: typeof milestones | undefined;

export function attachSiteHooks(hooks: typeof milestones): void {
  siteHooks = hooks;
}
