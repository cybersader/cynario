import { describe, expect, it } from 'vitest';
import { outcomePresentation } from './outcomePresentation';

describe('outcomePresentation', () => {
  it.each([
    ['success', 'Successful outcome'],
    ['failure', 'Unsuccessful outcome'],
    ['neutral', 'Neutral outcome'],
  ] as const)('projects %s metadata to a visible semantic label', (type, label) => {
    expect(outcomePresentation({ terminalOutcome: { type } })).toMatchObject({ type, label });
  });

  it('keeps legacy outcomes byte-for-byte when no scenario statuses exist', () => {
    expect(
      outcomePresentation({ terminalOutcome: { type: 'success', feedback: 'Done.', score: 7 } })
    ).toEqual({
      type: 'success',
      label: 'Successful outcome',
      heading: 'Scenario complete',
      feedback: 'Done.',
      scoreBand: null,
      score: 7,
    });
  });

  it('uses an explicit unspecified completion presentation', () => {
    expect(outcomePresentation()).toMatchObject({
      type: 'unspecified',
      label: 'Scenario complete',
      heading: 'Scenario complete',
    });
  });

  it('resolves a scenario-level custom status name, semantic type, and colour', () => {
    expect(
      outcomePresentation({
        terminalOutcome: { type: 'neutral', statusId: 'contained' },
        statuses: [
          {
            id: 'contained',
            name: 'Contained',
            semanticType: 'success',
            colour: '#0d9488',
          },
        ],
      })
    ).toMatchObject({
      type: 'success',
      label: 'Contained',
      colour: '#0d9488',
    });
  });

  it('falls back to the outcome semantic type when statusId is dangling', () => {
    expect(
      outcomePresentation({
        terminalOutcome: { type: 'failure', statusId: 'missing' },
        statuses: [{ id: 'other', name: 'Other', semanticType: 'success' }],
      })
    ).toEqual({
      type: 'failure',
      label: 'Unsuccessful outcome',
      heading: 'Scenario complete',
      feedback: null,
      scoreBand: null,
      score: null,
    });
  });

  it('prefers a ranked ending and ranked feedback', () => {
    expect(
      outcomePresentation({
        matchedOutcome: {
          id: 'ranked',
          ending: 'Containment achieved',
          feedback: 'The ranked rule won.',
          scoreBand: 'Strong response',
        },
        terminalOutcome: {
          type: 'success',
          feedback: 'Node fallback.',
        },
      })
    ).toMatchObject({
      heading: 'Containment achieved',
      feedback: 'The ranked rule won.',
      scoreBand: 'Strong response',
    });
  });

  it('falls back to the completion heading and terminal feedback', () => {
    expect(
      outcomePresentation({
        matchedOutcome: { id: 'blank', ending: '  ', feedback: '  ' },
        terminalOutcome: { type: 'failure', feedback: 'Review the missed signal.' },
      })
    ).toMatchObject({
      heading: 'Scenario complete',
      feedback: 'Review the missed signal.',
    });
  });

  it('preserves score zero from runtime and node-local projections', () => {
    expect(outcomePresentation({ finalScore: 0 }).score).toBe(0);
    expect(outcomePresentation({ terminalOutcome: { type: 'neutral', score: 0 } }).score).toBe(0);
  });

  it('honors an explicit null runtime score instead of reviving node metadata', () => {
    expect(
      outcomePresentation({
        terminalOutcome: { type: 'success', score: 80 },
        finalScore: null,
      }).score
    ).toBeNull();
  });
});
