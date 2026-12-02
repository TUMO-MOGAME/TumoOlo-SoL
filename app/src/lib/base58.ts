// Base58 (Bitcoin alphabet), as Solana uses for addresses. Tiny and dependency-free so pure helpers run in node:test.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// BigInt() calls rather than 123n literals: tsconfig targets ES2017.
const B0 = BigInt(0);
const B58 = BigInt(58);
const B256 = BigInt(256);

export function base58Encode(bytes: Uint8Array | readonly number[]): string {
  let n = B0;
  for (const b of bytes) n = n * B256 + BigInt(b);
  let out = "";
  while (n > B0) {
    out = ALPHABET[Number(n % B58)] + out;
    n /= B58;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/** True for a string that looks like a Solana address (32–44 base58 characters). */
export const isBase58Address = (s: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Base58 → bytes. Throws on a character outside the alphabet. */
export function base58Decode(s: string): Uint8Array {
  let n = B0;
  for (const ch of s) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("bad base58");
    n = n * B58 + BigInt(v);
  }
  const out: number[] = [];
  while (n > B0) {
    out.unshift(Number(n % B256));
    n /= B256;
  }
  for (const ch of s) {
    if (ch !== "1") break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}
