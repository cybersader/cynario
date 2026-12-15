import { describe, expect, it } from 'vitest';
import { Scorm12Adapter } from './adapter';
import { Scorm12HostEmulator } from './emulator';

function checkpoint(location = 's1:node-2', resume = '{"v":1}') {
  return { location, resume, elapsedMs: 3_661_999 };
}

describe('strict SCORM 1.2 adapter lifecycle', () => {
  it('initializes once, reads launch context, and preserves an existing terminal LMS status', () => {
    const host = new Scorm12HostEmulator({
      values: {
        'cmi.core.student_id': 'learner-7',
        'cmi.core.student_name': 'Ada',
        'cmi.core.entry': 'resume',
        'cmi.core.lesson_status': 'passed',
        'cmi.core.lesson_location': 's1:end',
        'cmi.suspend_data': '{"v":1}',
      },
    });
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize()).toEqual({
      ok: true,
      value: {
        learnerId: 'learner-7',
        learnerName: 'Ada',
        entry: 'resume',
        lessonMode: 'normal',
        lessonStatus: 'passed',
        location: 's1:end',
        resumeData: '{"v":1}',
      },
    });
    expect(host.calls.filter((call) => call.method === 'LMSInitialize')).toHaveLength(1);
    expect(host.calls).not.toContainEqual({
      method: 'LMSSetValue',
      args: ['cmi.core.lesson_status', 'incomplete'],
    });
    expect(adapter.initialize()).toMatchObject({ ok: false, error: { code: 'invalid-lifecycle' } });
  });

  it('sets and commits incomplete only for an uninitialized status', () => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize()).toMatchObject({ ok: true, value: { lessonStatus: 'incomplete' } });
    expect(host.committedValues()['cmi.core.lesson_status']).toBe('incomplete');
  });

  it('treats only exact string true as success and immediately collects LMS diagnostics', () => {
    const host = new Scorm12HostEmulator({
      failures: [{ method: 'LMSInitialize', returnValue: 'TRUE', errorCode: '101' }],
    });
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize()).toMatchObject({
      ok: false,
      error: { code: 'scorm-operation-failed', recoverable: false },
    });
    expect(host.calls.slice(1, 4).map((call) => call.method)).toEqual([
      'LMSGetLastError',
      'LMSGetErrorString',
      'LMSGetDiagnostic',
    ]);
  });

  it('cleans up with LMSFinish when initialization fails after LMSInitialize succeeds', () => {
    const host = new Scorm12HostEmulator({
      failures: [{ method: 'LMSGetValue', element: 'cmi.core.student_id', errorCode: '101' }],
    });
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize()).toMatchObject({ ok: false });
    expect(host.calls.filter((call) => call.method === 'LMSFinish')).toHaveLength(1);
    expect(adapter.checkpoint(checkpoint())).toMatchObject({
      ok: false,
      error: { code: 'invalid-lifecycle' },
    });
  });

  it('commits location and complete resume as one semantic checkpoint', () => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize().ok).toBe(true);
    host.resetTrace();
    expect(adapter.checkpoint(checkpoint())).toEqual({ ok: true, value: undefined });
    expect(host.committedValues()).toMatchObject({
      'cmi.core.lesson_location': 's1:node-2',
      'cmi.suspend_data': '{"v":1}',
    });
    expect(host.calls.at(-1)).toEqual({ method: 'LMSCommit', args: [''] });
  });

  it.each([4095, 4096])('accepts an exact %i-character ASCII suspend_data value', (length) => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    expect(adapter.checkpoint(checkpoint('s1:boundary', 'x'.repeat(length)))).toEqual({
      ok: true,
      value: undefined,
    });
    expect(host.committedValues()['cmi.suspend_data']).toHaveLength(length);
  });

  it('retains the prior verified checkpoint at the exact 4097-character rejection boundary', () => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    expect(adapter.checkpoint(checkpoint('s1:good', 'good')).ok).toBe(true);
    host.resetTrace();
    expect(adapter.checkpoint(checkpoint('s1:new', 'x'.repeat(4097)))).toMatchObject({
      ok: false,
      error: { code: 'resume-too-large' },
    });
    expect(host.committedValues()).toMatchObject({
      'cmi.core.lesson_location': 's1:good',
      'cmi.suspend_data': 'good',
    });
    expect(host.calls).toEqual([]);
  });

  it('rolls location and suspend data back after a failed candidate commit', () => {
    const host = new Scorm12HostEmulator({
      failures: [{ method: 'LMSCommit', occurrence: 3, errorCode: '101' }],
    });
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize(); // commit 1 (initial incomplete)
    expect(adapter.checkpoint(checkpoint('s1:good', 'good')).ok).toBe(true); // commit 2
    expect(adapter.checkpoint(checkpoint('s1:bad', 'bad'))).toMatchObject({ ok: false }); // commit 3, rollback 4
    expect(host.committedValues()).toMatchObject({
      'cmi.core.lesson_location': 's1:good',
      'cmi.suspend_data': 'good',
    });
  });

  it('marks LMS state indeterminate when rollback also fails', () => {
    const host = new Scorm12HostEmulator({
      failures: [
        { method: 'LMSCommit', occurrence: 3, errorCode: '101' },
        {
          method: 'LMSSetValue',
          element: 'cmi.core.lesson_location',
          occurrence: 3,
          errorCode: '101',
        },
      ],
    });
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    adapter.checkpoint(checkpoint('s1:good', 'good'));
    expect(adapter.checkpoint(checkpoint('s1:bad', 'bad')).ok).toBe(false);
    expect(adapter.diagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'host-indeterminate', severity: 'error' }),
      ])
    );
    expect(adapter.checkpoint(checkpoint('s1:later', 'later'))).toMatchObject({
      ok: false,
      error: { code: 'host-indeterminate' },
    });
  });

  it('writes declared score, completion status, current-session time, exit, and commit', () => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    expect(
      adapter.complete({
        ...checkpoint('s1:end', 'final'),
        status: 'passed',
        score: { raw: 87.5, min: 0, max: 100 },
      })
    ).toEqual({ ok: true, value: undefined });
    expect(host.committedValues()).toMatchObject({
      'cmi.core.lesson_status': 'passed',
      'cmi.core.score.raw': '87.5',
      'cmi.core.score.min': '0',
      'cmi.core.score.max': '100',
      'cmi.core.session_time': '0001:01:01',
      'cmi.core.exit': '',
    });
  });

  it('rolls every completion field back when a semantic write or commit fails', () => {
    for (const failures of [
      [{ method: 'LMSSetValue' as const, element: 'cmi.core.score.raw', errorCode: '101' }],
      [{ method: 'LMSCommit' as const, occurrence: 1, errorCode: '101' }],
    ]) {
      const host = new Scorm12HostEmulator({
        values: {
          'cmi.core.lesson_status': 'incomplete',
          'cmi.core.lesson_location': 's1:good',
          'cmi.suspend_data': 'good',
          'cmi.core.score.raw': '12',
          'cmi.core.score.min': '0',
          'cmi.core.score.max': '100',
          'cmi.core.session_time': '',
          'cmi.core.exit': '',
        },
        failures,
      });
      const adapter = new Scorm12Adapter({ api: host });
      expect(adapter.initialize().ok).toBe(true);
      expect(
        adapter.complete({
          ...checkpoint('s1:end', 'final'),
          status: 'passed',
          score: { raw: 87.5, min: 0, max: 100 },
        }).ok
      ).toBe(false);
      expect(host.committedValues()).toMatchObject({
        'cmi.core.lesson_status': 'incomplete',
        'cmi.core.lesson_location': 's1:good',
        'cmi.suspend_data': 'good',
        'cmi.core.score.raw': '12',
        'cmi.core.score.min': '0',
        'cmi.core.score.max': '100',
        'cmi.core.session_time': '0000:00:00',
        'cmi.core.exit': '',
      });
    }
  });

  it('does not overwrite an existing terminal status during review completion', () => {
    const host = new Scorm12HostEmulator({
      values: { 'cmi.core.lesson_status': 'failed' },
    });
    const adapter = new Scorm12Adapter({ api: host });
    expect(adapter.initialize().ok).toBe(true);
    expect(adapter.complete({ ...checkpoint('s1:end', 'final'), status: 'passed' }).ok).toBe(true);
    expect(host.committedValues()['cmi.core.lesson_status']).toBe('failed');
  });

  it('does not recommit session time and exit during finish after suspend or completion', () => {
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    host.resetTrace();
    expect(adapter.suspend(checkpoint()).ok).toBe(true);
    expect(adapter.finish('suspend').ok).toBe(true);
    expect(
      host.calls.filter(
        (call) =>
          call.method === 'LMSSetValue' &&
          (call.args[0] === 'cmi.core.session_time' || call.args[0] === 'cmi.core.exit')
      )
    ).toHaveLength(2);
    expect(host.calls.filter((call) => call.method === 'LMSCommit')).toHaveLength(1);
  });

  it('never retries LMSFinish after its once-only attempt fails', () => {
    const host = new Scorm12HostEmulator({
      failures: [{ method: 'LMSFinish', errorCode: '101' }],
    });
    const adapter = new Scorm12Adapter({ api: host });
    adapter.initialize();
    const first = adapter.finish('exit');
    expect(first).toMatchObject({ ok: false });
    expect(adapter.finish('exit')).toEqual(first);
    expect(host.calls.filter((call) => call.method === 'LMSFinish')).toHaveLength(1);
  });

  it('finishes once, reports monotonic session duration, and refuses later ordinary calls', () => {
    let now = 100;
    const host = new Scorm12HostEmulator();
    const adapter = new Scorm12Adapter({ api: host, clock: { now: () => now } });
    adapter.initialize();
    now = 5_200;
    expect(adapter.finish('suspend')).toEqual({ ok: true, value: undefined });
    expect(adapter.finish('suspend')).toEqual({ ok: true, value: undefined });
    expect(host.calls.filter((call) => call.method === 'LMSFinish')).toHaveLength(1);
    expect(host.committedValues()).toMatchObject({
      'cmi.core.session_time': '0000:00:05',
      'cmi.core.exit': 'suspend',
    });
    expect(adapter.checkpoint(checkpoint())).toMatchObject({
      ok: false,
      error: { code: 'invalid-lifecycle' },
    });
  });
});
