// Tiny bitset + base64 helpers (no atob/btoa, no Buffer: runs anywhere).

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP: Record<string, number> = {};
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charAt(i)] = i;

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] as number;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] as number) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] as number) : 0;
    out += ALPHABET.charAt(b0 >> 2);
    out += ALPHABET.charAt(((b0 & 3) << 4) | (b1 >> 4));
    out +=
      i + 1 < bytes.length
        ? ALPHABET.charAt(((b1 & 15) << 2) | (b2 >> 6))
        : '=';
    out += i + 2 < bytes.length ? ALPHABET.charAt(b2 & 63) : '=';
  }
  return out;
}

/** Strict decode. Returns null for anything that is not canonical-looking base64. */
export function decodeBase64(text: string): Uint8Array | null {
  if (typeof text !== 'string' || text.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const c0 = LOOKUP[text.charAt(i)] as number;
    const c1 = LOOKUP[text.charAt(i + 1)] as number;
    const c2 =
      text.charAt(i + 2) === '=' ? 0 : (LOOKUP[text.charAt(i + 2)] as number);
    const c3 =
      text.charAt(i + 3) === '=' ? 0 : (LOOKUP[text.charAt(i + 3)] as number);
    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

export function bitCount(resolution: number): number {
  return resolution * resolution;
}

export function byteLength(resolution: number): number {
  return Math.ceil(bitCount(resolution) / 8);
}

/** Clear any padding bits past the last real cell. */
function maskTail(bytes: Uint8Array, totalBits: number): void {
  const rem = totalBits % 8;
  if (rem !== 0 && bytes.length > 0) {
    const last = bytes.length - 1;
    bytes[last] = (bytes[last] as number) & ((1 << rem) - 1);
  }
}

export function emptyBytes(resolution: number): Uint8Array {
  return new Uint8Array(byteLength(resolution));
}

export function fullBytes(resolution: number): Uint8Array {
  const b = new Uint8Array(byteLength(resolution)).fill(255);
  maskTail(b, bitCount(resolution));
  return b;
}

/** Decode a stored or incoming bitset. Null when malformed or the wrong length. */
export function decodeBits(
  text: string,
  resolution: number,
): Uint8Array | null {
  const bytes = decodeBase64(text);
  if (!bytes || bytes.length !== byteLength(resolution)) return null;
  const total = bitCount(resolution);
  // Padding bits must be zero in stored data; incoming data is masked by the caller via maskTail.
  const copy = bytes.slice();
  maskTail(copy, total);
  return copy;
}

/** Strict variant for saves: padding bits must be zero. */
export function decodeBitsStrict(
  text: string,
  resolution: number,
): Uint8Array | null {
  const bytes = decodeBase64(text);
  if (!bytes || bytes.length !== byteLength(resolution)) return null;
  const masked = bytes.slice();
  maskTail(masked, bitCount(resolution));
  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] !== masked[i]) return null;
  return bytes;
}

export function popcount(bytes: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    let v = bytes[i] as number;
    while (v) {
      v &= v - 1;
      n++;
    }
  }
  return n;
}

export function orBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++)
    out[i] = (a[i] as number) | ((b[i] as number) ?? 0);
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function emptyBits(resolution: number): string {
  return encodeBase64(emptyBytes(resolution));
}

export function fullBits(resolution: number): string {
  return encodeBase64(fullBytes(resolution));
}

/** Test and tool helper: bitset with the first `count` cells set. */
export function bitsFromCells(
  resolution: number,
  cells: Iterable<number>,
): string {
  const bytes = emptyBytes(resolution);
  const total = bitCount(resolution);
  for (const c of cells) {
    if (Number.isInteger(c) && c >= 0 && c < total)
      bytes[c >> 3] = (bytes[c >> 3] as number) | (1 << (c & 7));
  }
  return encodeBase64(bytes);
}
