// Ranks are strings that sort in the order of the items they belong to, so moving one item writes
// only that item's rank: the new rank is chosen between its new neighbours. This is the fractional
// indexing scheme Figma described and Rocicorp's fractional-indexing package implements, written
// out here.
//
// A rank is an integer part followed by an optional fraction. The integer part's first character
// gives its length, so appending at the end only increments a short integer and ranks grow
// logarithmically, not with every append: 'a0' … 'az', 'b00' … 'bzz', and so on. Lower-case heads
// are positive integers; upper-case heads are negative ones, used when items go before the first.
//
// Ranks compare by code unit, as JavaScript's < does. In Postgres the column must use the "C"
// collation, because a language collation orders 'a' and 'B' differently.

const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const zero = digits.charAt(0);
const smallestInteger = `A${zero.repeat(26)}`;

export const firstRank = `a${zero}`;

function integerLength(head: string): number {
  if (head >= 'a' && head <= 'z') {
    return head.charCodeAt(0) - 'a'.charCodeAt(0) + 2;
  }
  if (head >= 'A' && head <= 'Z') {
    return 'Z'.charCodeAt(0) - head.charCodeAt(0) + 2;
  }
  throw new Error(`Invalid rank head "${head}".`);
}

function split(rank: string): { integer: string; fraction: string } {
  const length = integerLength(rank.charAt(0));
  if (length > rank.length) {
    throw new Error(`Invalid rank "${rank}": the integer part is cut short.`);
  }
  return { integer: rank.slice(0, length), fraction: rank.slice(length) };
}

export function isValidRank(rank: string): boolean {
  if (
    rank === '' ||
    rank === smallestInteger ||
    [...rank].some((character) => !digits.includes(character))
  ) {
    return false;
  }
  try {
    // A trailing zero would make two strings for one position ('a0V' and 'a0V0').
    return !split(rank).fraction.endsWith(zero);
  } catch {
    return false;
  }
}

function assertValid(rank: string): void {
  if (!isValidRank(rank)) {
    throw new Error(`Invalid rank "${rank}".`);
  }
}

// A string of digits strictly between two fractions, where `upper` null means 1.
function midpoint(lower: string, upper: string | null): string {
  if (upper !== null) {
    let common = 0;
    while ((lower.charAt(common) || zero) === upper.charAt(common)) {
      common++;
    }
    if (common > 0) {
      return upper.slice(0, common) + midpoint(lower.slice(common), upper.slice(common));
    }
  }
  const lowerDigit = lower === '' ? 0 : digits.indexOf(lower.charAt(0));
  const upperDigit = upper === null ? digits.length : digits.indexOf(upper.charAt(0));
  if (upperDigit - lowerDigit > 1) {
    return digits.charAt(Math.round((lowerDigit + upperDigit) / 2));
  }
  // The first digits are next to each other: keep the lower one and go one digit further.
  if (upper !== null && upper.length > 1) {
    return upper.charAt(0);
  }
  return digits.charAt(lowerDigit) + midpoint(lower.slice(1), null);
}

function incrementInteger(integer: string): string | null {
  const head = integer.charAt(0);
  const body = [...integer.slice(1)];
  for (let index = body.length - 1; index >= 0; index--) {
    const next = digits.indexOf(body[index] ?? zero) + 1;
    if (next < digits.length) {
      body[index] = digits.charAt(next);
      return head + body.join('');
    }
    body[index] = zero;
  }
  // Every digit carried over: the integer gets one digit longer, or crosses from negative to positive.
  if (head === 'Z') {
    return `a${zero}`;
  }
  if (head === 'z') {
    return null;
  }
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1);
  if (nextHead > 'a') {
    body.push(zero);
  } else {
    body.pop();
  }
  return nextHead + body.join('');
}

function decrementInteger(integer: string): string | null {
  const head = integer.charAt(0);
  const body = [...integer.slice(1)];
  const largestDigit = digits.charAt(digits.length - 1);
  for (let index = body.length - 1; index >= 0; index--) {
    const previous = digits.indexOf(body[index] ?? zero) - 1;
    if (previous >= 0) {
      body[index] = digits.charAt(previous);
      return head + body.join('');
    }
    body[index] = largestDigit;
  }
  if (head === 'a') {
    return `Z${largestDigit}`;
  }
  if (head === 'A') {
    return null;
  }
  const previousHead = String.fromCharCode(head.charCodeAt(0) - 1);
  if (previousHead < 'Z') {
    body.push(largestDigit);
  } else {
    body.pop();
  }
  return previousHead + body.join('');
}

// A rank after `lower` and before `upper`. Null means no neighbour on that side: rankBetween(null,
// null) is the first rank ever, rankBetween(last, null) appends, rankBetween(null, first) prepends.
export function rankBetween(lower: string | null, upper: string | null): string {
  if (lower !== null) assertValid(lower);
  if (upper !== null) assertValid(upper);
  if (lower !== null && upper !== null && lower >= upper) {
    throw new Error(`Rank "${lower}" is not before "${upper}".`);
  }

  if (lower === null && upper === null) {
    return firstRank;
  }

  if (lower === null) {
    const { integer, fraction } = split(upper as string);
    if (integer === smallestInteger) {
      return integer + midpoint('', fraction);
    }
    if (fraction !== '') {
      return integer;
    }
    const decremented = decrementInteger(integer);
    if (decremented === null) {
      throw new Error('No rank left before the first one.');
    }
    return decremented;
  }

  const { integer: lowerInteger, fraction: lowerFraction } = split(lower);
  if (upper === null) {
    return incrementInteger(lowerInteger) ?? lowerInteger + midpoint(lowerFraction, null);
  }

  const { integer: upperInteger, fraction: upperFraction } = split(upper);
  if (lowerInteger === upperInteger) {
    return lowerInteger + midpoint(lowerFraction, upperFraction);
  }
  const incremented = incrementInteger(lowerInteger);
  if (incremented !== null && incremented < upper) {
    return incremented;
  }
  return lowerInteger + midpoint(lowerFraction, null);
}
