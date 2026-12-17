/**
 * Numbers and codes of places inside a building, vehicle or venue: a room
 * "204", a flat "12B", a gate "C7". None of them identifies a person (house,
 * apartment and account numbers are the PII catalog's).
 */

/** Column names that hold such a code; the place is the first group. */
export const UNIT_CODE_RULE =
  /(?:^|_)(room|unit|flat|gate|seat|table|floor|locker|desk|bay)_?(?:number|num|no|code)$/i;

const SEAT_LETTERS = "ABCDEF";
const FLAT_LETTERS = "ABCD";
const GATE_LETTERS = "ABCDE";
const ROOMS_PER_FLOOR = 20;

/** How many different codes a column of repeating values draws from. */
const POOL_SIZE: Record<string, number> = { floor: 30, gate: 100 };
const DEFAULT_POOL_SIZE = 180;

function placeOf(fieldName: string): string {
  return UNIT_CODE_RULE.exec(fieldName)?.[1].toLowerCase() ?? "room";
}

export function unitCodePoolSize(fieldName: string): number {
  return POOL_SIZE[placeOf(fieldName)] ?? DEFAULT_POOL_SIZE;
}

/** `n` (from 1) in at most `maxLength` digits, starting over when they run out. */
function plainNumber(n: number, maxLength: number): string {
  const largest = 10 ** Math.min(Math.max(maxLength, 1), 9) - 1;
  return String(((n - 1) % largest) + 1);
}

function codeFor(place: string, n: number): string {
  switch (place) {
    case "room": {
      const floor = Math.floor(n / ROOMS_PER_FLOOR) + 1;
      return `${floor}${String((n % ROOMS_PER_FLOOR) + 1).padStart(2, "0")}`;
    }
    case "unit":
    case "flat":
      return `${Math.floor(n / FLAT_LETTERS.length) + 1}${FLAT_LETTERS[n % FLAT_LETTERS.length]}`;
    case "seat":
      return `${Math.floor(n / SEAT_LETTERS.length) + 1}${SEAT_LETTERS[n % SEAT_LETTERS.length]}`;
    case "gate":
      return `${GATE_LETTERS[n % GATE_LETTERS.length]}${Math.floor(n / GATE_LETTERS.length) + 1}`;
    default:
      return String(n + 1);
  }
}

/** The `n`th code (from 0) of a column; a different `n` gives another code. */
export function unitCodeAt(
  fieldName: string,
  n: number,
  maxLength = Infinity,
): string {
  const code = codeFor(placeOf(fieldName), n);
  return code.length <= maxLength ? code : plainNumber(n + 1, maxLength);
}

/** The code `steps` further on ("204" to "205"), still within `maxLength`. */
export function nextUnitCode(
  code: string,
  steps: number,
  maxLength = Infinity,
): string {
  return code.replace(/\d+/, (digits) =>
    plainNumber(
      Number(digits) + steps,
      maxLength - (code.length - digits.length),
    ),
  );
}
