/** Plain-language formatting shared by the readable report, the export area and run history. */

export function validTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function runDateText(value: string | null | undefined): string {
  const date = validTime(value);
  return date
    ? new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(date)
    : 'Not recorded';
}

export function shortDateText(value: string | null | undefined): string {
  const date = validTime(value);
  return date
    ? new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(date)
    : 'Not recorded';
}

export function clockText(value: string | null | undefined): string {
  const date = validTime(value);
  return date
    ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
    : 'Not recorded';
}

export function timeRangeText(start: string | null, end: string | null): string | null {
  if (!validTime(start)) return null;
  return validTime(end) ? `${clockText(start)} to ${clockText(end)}` : `From ${clockText(start)}`;
}

/** Whole minutes for people: "47 min", "1 h 5 min", "under 1 min". */
export function minutesText(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return 'Not recorded';
  if (seconds < 60) return 'under 1 min';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

const MODE_LABELS: Readonly<Record<string, string>> = {
  decision: 'Decision',
  slides: 'Slides',
  quiz: 'Quiz',
  video: 'Video',
  image: 'Image',
  custom: 'Custom',
};
export function sceneModeText(mode: string | null | undefined): string {
  return mode ? (MODE_LABELS[mode] ?? mode) : 'Mode not recorded';
}

/** First 8 hex characters of a sha256 value, for a header; the full value sits in About this record. */
export function shortChecksum(value: string | null | undefined): string | null {
  const hex = value?.replace(/^sha256-/, '') ?? '';
  return /^[0-9a-f]{8,}$/i.test(hex) ? hex.slice(0, 8) : null;
}

/** Escape a value for a CSS string, so authored text can label printed pages without injection. */
export function cssString(value: string): string {
  let out = '"';
  for (const char of value.slice(0, 160)) {
    out += /[A-Za-z0-9 .,:()]/.test(char) ? char : `\\${char.codePointAt(0)!.toString(16)} `;
  }
  return `${out}"`;
}
