/** Number text, the way a .chaos file wants it. */

/** Shortest text that round-trips the double, never in exponent form (Chaotica's own files never use one). */
export function formatNumber(x: number): string {
  if (!Number.isFinite(x)) throw new Error(`Cannot write ${x} to a file`);
  if (Object.is(x, -0)) return '0';
  const s = String(x);
  const e = s.indexOf('e');
  if (e < 0) return s;
  const exp = parseInt(s.slice(e + 1), 10);
  let mant = s.slice(0, e);
  const neg = mant[0] === '-';
  if (neg) mant = mant.slice(1);
  const dot = mant.indexOf('.');
  const digits = dot < 0 ? mant : mant.slice(0, dot) + mant.slice(dot + 1);
  const intLen = dot < 0 ? mant.length : dot;
  const point = intLen + exp;
  let out: string;
  if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = digits.slice(0, point) + '.' + digits.slice(point);
  return (neg ? '-' : '') + out;
}

/** A knot time: at most 9 decimals. */
export function formatTime(t: number): string {
  return formatNumber(Math.round(t * 1e9) / 1e9);
}

export function parseNumbers(text: string): number[] {
  const out: number[] = [];
  const re = /[^\s,]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push(Number(m[0]));
  return out;
}

export function parseNumber(text: string): number {
  return Number(text.trim());
}
