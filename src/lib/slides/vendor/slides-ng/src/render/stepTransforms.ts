import { applyElementAnnotations } from "../parser/annotations";
import { applyClickReveals } from "./clickReveals";

/** Convert rendered markdown to fragment markup. Consumers must sanitize untrusted HTML. */
export function applyStepTransforms(html: string): string {
  return applyClickReveals(applyElementAnnotations(html));
}
