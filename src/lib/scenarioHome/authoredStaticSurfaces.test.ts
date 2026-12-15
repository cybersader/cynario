import { expect, it } from 'vitest';
import { authoredStaticSurfaces } from './authoredStaticSurfaces';

it('keeps static text on both sides without selecting any conditional outcome', () => {
  expect(
    authoredStaticSurfaces([
      'Before {% if active %}left{% else %}right{% endif %} after. Score: {% $score %}.',
    ])
  ).toEqual([{ body: 'Before  after. Score: [run value].', varies: true }]);
});
it('tracks a nested, cross-slide conditional without exposing either branch', () => {
  expect(
    authoredStaticSurfaces([
      'First{% if ok %}secret',
      'secret {% if nested %}deep{% endif %}',
      'secret{% else %}other{% endif %}End',
      'Independent',
    ])
  ).toEqual([
    { body: 'First', varies: true },
    { body: '', varies: true },
    { body: 'End', varies: true },
    { body: 'Independent', varies: false },
  ]);
});
it.each([
  '{% if x %}unfinished',
  '{% IF x %}bad{% endif %}',
  '{% else %}no if',
  '{% if a %}{% else %}{% else %}{% endif %}',
  '{% $value',
])('refuses ambiguous input %s', (source) => {
  expect(authoredStaticSurfaces([source])).toBeNull();
});
