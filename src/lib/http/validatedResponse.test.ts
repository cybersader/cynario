import { describe, expect, it, vi } from 'vitest';
import { noteValidatedResponse, validatedResponse } from './validatedResponse';

describe('per-response validation evidence', () => {
  const bytes = new Uint8Array([123, 125]);
  it('does not read an inherited observer (including getters)', () => {
    class Untagged extends Response {
      get [validatedResponse]() {
        throw new Error('inherited observer accessed');
      }
    }
    expect(() => noteValidatedResponse(new Untagged(), 'deploy-config', bytes)).not.toThrow();
  });
  it('notifies only the specific response carrying an own observer', () => {
    const observer = vi.fn();
    const tagged = Object.defineProperty(new Response(), validatedResponse, { value: observer });
    noteValidatedResponse(new Response(), 'deploy-config', bytes);
    expect(observer).not.toHaveBeenCalled();
    noteValidatedResponse(tagged, 'deploy-config', bytes);
    expect(observer).toHaveBeenCalledExactlyOnceWith('deploy-config', bytes);
  });
});
