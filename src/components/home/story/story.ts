export const scenes = {
  note: {
    name: 'Ransom note',
    type: 'decision',
    strong: 'A hacker is encrypting your files.',
    sub: 'What do you do?',
    chips: ['Unplug the laptop', 'Call IT', 'Pay the ransom'],
  },
  spread: {
    name: 'Spread stopped',
    type: 'video',
    strong: 'The laptop is offline.',
    sub: 'The attack cannot spread any further.',
    chips: ['Continue'],
  },
  it: {
    name: 'IT takes over',
    type: 'slides',
    strong: 'IT takes over from here.',
    sub: 'They check the backups first.',
    chips: ['See what IT finds'],
  },
  ok: {
    name: 'Files restored',
    type: 'good',
    strong: 'Your files are restored.',
    sub: 'The backups were never touched.',
    end: 'ok',
    badge: 'Good ending',
  },
  more: {
    name: 'They want more',
    type: 'image',
    strong: 'They took the money.',
    sub: 'Now they want double.',
    chips: ['Pay again', 'Stop paying'],
  },
  gone: {
    name: 'Money gone',
    type: 'bad',
    strong: 'The money is gone.',
    sub: 'The files are still locked.',
    end: 'no',
    badge: 'Bad ending',
  },
} as const;
export type Scene = keyof typeof scenes;
export const sceneIds = Object.keys(scenes) as Scene[];
