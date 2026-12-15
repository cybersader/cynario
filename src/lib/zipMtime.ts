const DOS_ZIP_MIN_YEAR = 1980;

/**
 * Return a deterministic ZIP timestamp whose local calendar year is always valid.
 *
 * fflate serializes dates with local-time getters. A UTC-midnight 1980 date becomes
 * December 31, 1979 west of UTC and is rejected by the DOS ZIP date boundary.
 * Constructing the date in local time keeps the archive fields stable in every zone.
 */
export function createDeterministicZipMtime(): Date {
  return new Date(DOS_ZIP_MIN_YEAR, 0, 1, 0, 0, 0, 0);
}
