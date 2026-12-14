import {
  readBoundedResponse,
  readBoundedResponseText,
  type BoundedResponseLimits,
} from './readBoundedResponse.ts';

/** Optional, per-Response observer used by browser tests. Native Responses have no observer.
 * Call only after bounded EOF, strict decoding and the consumer's own validation. Never
 * substitutes a body, decides validity, changes a fetch, or publishes a global event.
 * Test evidence only, not a trust boundary. Ignore inherited properties. */
export const validatedResponse = Symbol.for('cynario.validatedResponse');
export type ResponsePurpose = 'build-identity' | 'deploy-config' | 'source-index';
export function noteValidatedResponse(
  response: Response,
  purpose: ResponsePurpose,
  bytes: Uint8Array<ArrayBuffer>
): void {
  if (!Object.hasOwn(response, validatedResponse)) return;
  const observed = response as Response & {
    [validatedResponse]?: (purpose: ResponsePurpose, bytes: Uint8Array<ArrayBuffer>) => void;
  };
  observed[validatedResponse]?.(purpose, bytes);
}

/** Keep the ordinary consumer's original reader promise (including its scheduling).
 * Only a gate-tagged Response needs to retain the exact bytes for a receipt. */
export function readValidationInput(response: Response, limits: BoundedResponseLimits) {
  return Object.hasOwn(response, validatedResponse)
    ? readBoundedResponse(response, limits)
    : readBoundedResponseText(response, limits);
}
