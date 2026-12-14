/**
 * One-shot display intent handed from the review router to the presented-run review, so the
 * address can keep exactly the parameters the audit review validates.
 */
let openExport = false;
export function setOpenExportIntent(value: boolean): void {
  openExport = value;
}
export function takeOpenExportIntent(): boolean {
  const value = openExport;
  openExport = false;
  return value;
}
