// Deterministic TLE / CDM input parsing. No physics here: only format validation
// and the uncertainty-mode decision (TLE => assumed ellipsoid, CDM covariance => cdm_covariance).
import type { TleObject, UncertaintyMode } from '@/types/ephemra';

export type TleRole = TleObject['role'];

const TLE_LINE_LENGTH = 69;

/** Standard TLE modulo-10 checksum over columns 1-68: digits add their value, '-' adds 1, all else 0. */
export function computeTleChecksum(line: string): number {
  let sum = 0;
  for (const ch of line.slice(0, TLE_LINE_LENGTH - 1)) {
    if (ch >= '0' && ch <= '9') sum += ch.charCodeAt(0) - 48;
    else if (ch === '-') sum += 1;
  }
  return sum % 10;
}

export function isTleChecksumValid(line: string): boolean {
  const expected = line.charAt(TLE_LINE_LENGTH - 1);
  return /^\d$/.test(expected) && computeTleChecksum(line) === Number(expected);
}

function validateLine(line: string, lineNo: 1 | 2, label: string): void {
  if (line.length !== TLE_LINE_LENGTH) {
    throw new Error(`${label}: line ${lineNo} must be ${TLE_LINE_LENGTH} characters, got ${line.length}.`);
  }
  if (!line.startsWith(`${lineNo} `)) {
    throw new Error(`${label}: line ${lineNo} must start with "${lineNo} ", got "${line.slice(0, 2)}".`);
  }
  if (!isTleChecksumValid(line)) {
    throw new Error(
      `${label}: line ${lineNo} checksum mismatch (column 69 is "${line.charAt(68)}", computed ${computeTleChecksum(line)}).`,
    );
  }
}

/** Validates one L1/L2 pair and builds a TleObject. Throws an actionable Error on any defect. */
export function buildTleObject(line1: string, line2: string, name: string | undefined, role: TleRole): TleObject {
  const l1 = line1.trimEnd();
  const l2 = line2.trimEnd();
  const label = name ? `TLE "${name}"` : 'TLE';
  validateLine(l1, 1, label);
  validateLine(l2, 2, label);
  const id1 = l1.slice(2, 7).trim();
  const id2 = l2.slice(2, 7).trim();
  if (id1 !== id2) {
    throw new Error(`${label}: NORAD catalog number mismatch between line 1 (${id1}) and line 2 (${id2}).`);
  }
  return { noradId: id1, name: name?.trim() || `NORAD ${id1}`, line1: l1, line2: l2, role };
}

/**
 * Parses a 2-line or 3-line (name + L1 + L2) TLE block, or a catalog of many such blocks.
 * The first object gets `defaultRole`; when that is 'primary', later objects are 'secondary_debris'.
 */
export function parseTleBlock(rawText: string, defaultRole: TleRole = 'primary'): TleObject[] {
  const lines = rawText.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
  const objects: TleObject[] = [];
  let i = 0;
  while (i < lines.length) {
    let name: string | undefined;
    if (!lines[i].startsWith('1 ')) {
      // A 3-line block starts with a name line (optionally prefixed "0 ").
      name = lines[i].replace(/^0 /, '').trim();
      i++;
    }
    const line1 = lines[i];
    const line2 = lines[i + 1];
    if (line1 === undefined || line2 === undefined) {
      throw new Error(`TLE block ending at input line ${i + 1} is incomplete: expected line 1 and line 2.`);
    }
    const role: TleRole = objects.length === 0 ? defaultRole : 'secondary_debris';
    objects.push(buildTleObject(line1, line2, name, role));
    i += 2;
  }
  if (objects.length === 0) throw new Error('No TLE found in input.');
  return objects;
}

// ---- CDM (Conjunction Data Message) JSON, simplified ----

/** 3x3 position covariance in km^2 (RTN or ECI as supplied by the provider). */
export type CovarianceMatrix3x3 = [[number, number, number], [number, number, number], [number, number, number]];

export interface CdmObjectInput {
  name?: string;
  line1: string;
  line2: string;
}

export interface CdmInput {
  primary: CdmObjectInput;
  secondary: CdmObjectInput;
  covarianceMatrix3x3?: CovarianceMatrix3x3;
  /** Assumed 1-sigma ellipsoid semi-axes in km, used only when no covariance is supplied. */
  assumedEllipsoidKm?: [number, number, number];
}

export interface ParsedCdm {
  primary: TleObject;
  secondary: TleObject;
  uncertaintyMode: UncertaintyMode;
  covarianceMatrix3x3?: CovarianceMatrix3x3;
  assumedEllipsoidKm?: [number, number, number];
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Valid = 3x3 finite, symmetric (1e-9 relative), strictly positive-definite (Sylvester's criterion, km^2). */
export function isValidCovariance3x3(m: unknown): m is CovarianceMatrix3x3 {
  if (!Array.isArray(m) || m.length !== 3) return false;
  if (!m.every((row) => Array.isArray(row) && row.length === 3 && row.every(isFiniteNumber))) return false;
  for (let r = 0; r < 3; r++) {
    if (m[r][r] <= 0) return false;
    for (let c = r + 1; c < 3; c++) {
      const tol = 1e-9 * Math.max(Math.abs(m[r][c]), Math.abs(m[c][r]), 1);
      if (Math.abs(m[r][c] - m[c][r]) > tol) return false;
    }
  }
  const [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = m;
  const eps = 1e-12;
  if (!(m00 > 0)) return false;
  const minor2 = m00 * m11 - m01 * m10;
  if (!(minor2 > eps * m00 * m11)) return false;
  const det3 =
    m00 * (m11 * m22 - m12 * m21) -
    m01 * (m10 * m22 - m12 * m20) +
    m02 * (m10 * m21 - m11 * m20);
  if (!(det3 > eps * m00 * m11 * m22)) return false;
  return true;
}

/** Scientific honesty rule: only a real covariance matrix earns 'cdm_covariance'. */
export function detectUncertaintyMode(input?: { covarianceMatrix3x3?: unknown } | null): UncertaintyMode {
  return input && isValidCovariance3x3(input.covarianceMatrix3x3) ? 'cdm_covariance' : 'tle_assumed_ellipsoid';
}

export function parseCdmJson(rawJson: string): ParsedCdm {
  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch (e) {
    throw new Error(`CDM: invalid JSON (${(e as Error).message}).`);
  }
  if (typeof data !== 'object' || data === null) throw new Error('CDM: root must be a JSON object.');
  const cdm = data as Partial<CdmInput>;

  const readObject = (key: 'primary' | 'secondary', role: TleRole): TleObject => {
    const o = cdm[key];
    if (!o || typeof o.line1 !== 'string' || typeof o.line2 !== 'string') {
      throw new Error(`CDM: "${key}" must be an object with string "line1" and "line2".`);
    }
    return buildTleObject(o.line1, o.line2, typeof o.name === 'string' ? o.name : undefined, role);
  };

  const result: ParsedCdm = {
    primary: readObject('primary', 'primary'),
    secondary: readObject('secondary', 'secondary_debris'),
    uncertaintyMode: 'tle_assumed_ellipsoid',
  };

  if (cdm.covarianceMatrix3x3 !== undefined) {
    if (!isValidCovariance3x3(cdm.covarianceMatrix3x3)) {
      throw new Error('CDM: "covarianceMatrix3x3" must be a symmetric positive-definite 3x3 numeric matrix (km^2).');
    }
    result.covarianceMatrix3x3 = cdm.covarianceMatrix3x3;
  }
  if (cdm.assumedEllipsoidKm !== undefined) {
    const e = cdm.assumedEllipsoidKm;
    if (!Array.isArray(e) || e.length !== 3 || !e.every((v) => isFiniteNumber(v) && v > 0)) {
      throw new Error('CDM: "assumedEllipsoidKm" must be three positive numbers in km.');
    }
    result.assumedEllipsoidKm = e;
  }
  result.uncertaintyMode = detectUncertaintyMode(result);
  return result;
}
