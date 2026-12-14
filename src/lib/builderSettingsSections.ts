import type { SettingsIconName } from '@/components/SettingsIcon.svelte';

export const settingsSections = [
  {
    id: 'details',
    group: 'This scenario',
    label: 'Scenario details',
    icon: 'info',
    description: 'Set the version shown in run reports and run data.',
    keywords: 'version release number content version run report export',
  },
  {
    id: 'theme',
    group: 'This scenario',
    label: 'Scenario theme',
    icon: 'palette',
    description: 'Choose how this scenario looks in the Player and in previews.',
    keywords: 'preset default slate warm high contrast style colors',
  },
  {
    id: 'cover',
    group: 'This scenario',
    label: 'Scenario cover',
    icon: 'image',
    description: 'Change the image used to identify this scenario.',
    keywords: 'upload remove image focal point horizontal vertical center crop thumbnail artwork',
  },
  {
    id: 'scenario-presentation',
    group: 'This scenario',
    label: 'Scenario presentation',
    icon: 'screen',
    description: 'Set shared presentation defaults that Scenes can override.',
    keywords:
      'player preset decision width narrow comfortable wide density compact relaxed choice placement reading text scale line spacing media fit crop height back navigation',
  },
  {
    id: 'facilitation',
    group: 'This scenario',
    label: 'Facilitation',
    icon: 'book',
    description: 'Manage reference material and the default for sharing runtime information.',
    keywords:
      'embedded support documents markdown world building reference edit pin scene facilitator sharing participant visible full runtime',
  },
  {
    id: 'appearance',
    group: 'This browser',
    label: 'App appearance',
    icon: 'sun',
    description: 'Choose the colors for your workspace.',
    keywords: 'theme light dark soft dusk high contrast system colors',
  },
  {
    id: 'presence',
    group: 'This browser',
    label: 'Your presence',
    icon: 'user',
    description: 'Choose how collaborators see you in a live session.',
    keywords: 'display name avatar color identity name collaboration',
  },
  {
    id: 'player-defaults',
    group: 'This browser',
    label: 'Player defaults',
    icon: 'screen',
    description: 'Set authoring defaults for the Player on this browser.',
    keywords:
      'width narrow comfortable wide density compact relaxed choice placement inline after content decision',
  },
  {
    id: 'participant-comfort',
    group: 'This browser',
    label: 'Participant comfort',
    icon: 'sliders',
    description: 'Set optional width and density overrides for playing on this browser.',
    keywords:
      'enable overrides width narrow comfortable wide density compact relaxed decision authored',
  },
  {
    id: 'canvas',
    group: 'This browser',
    label: 'Canvas',
    icon: 'grid',
    description: 'Choose what appears around your scenario graph.',
    keywords: 'minimap follow new node edge labels grid style dots lines cross pattern',
  },
  {
    id: 'behavior',
    group: 'This browser',
    label: 'Behavior',
    icon: 'flow',
    description: 'Choose how the Builder arranges scenes and panels.',
    keywords:
      'layout direction top to bottom left to right dagre elk engine arrange mobile mode lightweight full editor mobile layout expanded bottom tabs desktop docking preview tab center stage 3-pane split rail',
  },
  {
    id: 'editor',
    group: 'This browser',
    label: 'Editor',
    icon: 'edit',
    description: 'Choose how Scene writing tools behave.',
    keywords: 'nested condition groups and or live preview logic markup source',
  },
  {
    id: 'privacy',
    group: 'This browser',
    label: 'Privacy',
    icon: 'shield',
    description: 'Choose when the Player connects to remote video hosts.',
    keywords: 'remote video loading ask first auto load click to load external tracking media',
  },
  {
    id: 'lab',
    group: 'This browser',
    label: 'Lab',
    icon: 'flask',
    description: 'Try experimental Builder and editor controls.',
    keywords:
      'experimental markup engine legacy markdoc remark state-aware preview lens edit preview placement scene tab overflow logic chip click focus action narrow outcome chip middle truncate two lines collaborative text merge crdt',
  },
  {
    id: 'help',
    group: 'This browser',
    label: 'Help',
    icon: 'help',
    description: 'Control onboarding hints or replay the Builder tour.',
    keywords: 'onboarding tips hints replay tour walkthrough guide tutorial',
  },
] as const satisfies readonly {
  id: string;
  group: string;
  label: string;
  icon: SettingsIconName;
  description: string;
  keywords: string;
}[];

export type SettingsSection = (typeof settingsSections)[number]['id'];
export const settingsGroups = ['This scenario', 'This browser'] as const;

export function findSettingsSections(query: string) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return settingsSections.filter(({ group, label, description, keywords }) => {
    const text = `${label} ${description} ${keywords} ${group}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
