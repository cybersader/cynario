/** Geometry only. Frame identity, opaque origin and document lifetime are checked by the caller. */
export function readSlideHeight(data: unknown, token: string): number | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const report = data as Record<string, unknown>;
  if (
    Object.keys(report).length !== 3 ||
    !['type', 'token', 'height'].every((key) => Object.hasOwn(report, key)) ||
    report.type !== 'cynario:slide-height' ||
    report.token !== token
  )
    return;
  const height = report.height;
  // The isolated runtime saturates legitimate long content at this bound.
  if (typeof height === 'number' && Number.isSafeInteger(height) && height > 0 && height <= 32768)
    return height;
}

/** A positive budget is a ceiling, never the target. No measurable budget (a
 * hidden frame, or chrome taller than the viewport) falls back to a short
 * scrollable surface; outer page scrolling remains available. */
export function fitTouchBriefing(width: number, available: number, intrinsic?: number) {
  const minimum = 120;
  const ceiling = Number.isFinite(available) && available >= 1 ? Math.floor(available) : minimum;
  const provisional = Number.isFinite(width) && width > 0 ? Math.ceil((width * 9) / 16) : minimum;
  return Math.min(ceiling, Math.max(minimum, intrinsic ?? provisional));
}
