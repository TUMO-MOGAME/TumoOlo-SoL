// Storage format of the burner ("test wallet on this device"). Pure, so tests can pin it.
// localStorage["nearcast:burner:v1"] = JSON {"v":1,"secretKey":"<base58 of the 64-byte ed25519 secret key>","createdAt":<unix ms>}
// The 64 bytes are Solana's usual secret-key layout (32-byte seed + 32-byte public key), so the base58 string imports
// into Phantom or Solflare. DEVNET TEST MONEY ONLY: anything in localStorage can be read by scripts on this origin.

import { base58Encode } from "../base58.ts";

export const BURNER_STORAGE_KEY = "nearcast:burner:v1";
export const BURNER_VERSION = 1;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B0 = BigInt(0);
const B58 = BigInt(58);
const B256 = BigInt(256);

/** Base58 → bytes. Returns null on any character outside the alphabet. */
export function base58Decode(s: string): Uint8Array | null {
  let n = B0;
  for (const ch of s) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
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

export type StoredBurner = { v: 1; secretKey: string; createdAt: number };

/** Serialises a 64-byte secret key for localStorage. */
export function encodeBurner(secretKey: Uint8Array, createdAt: number): string {
  if (secretKey.length !== 64) throw new Error("A Solana secret key is 64 bytes");
  const stored: StoredBurner = { v: BURNER_VERSION, secretKey: base58Encode(secretKey), createdAt };
  return JSON.stringify(stored);
}

/**
 * Reads a stored burner. Returns the 64-byte secret key, or null for anything malformed: not JSON, another version,
 * not base58, or the wrong length. The caller still checks the key pair is consistent (Keypair.fromSecretKey).
 */
export function decodeBurner(raw: string | null): { secretKey: Uint8Array; createdAt: number } | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  if (p.v !== BURNER_VERSION || typeof p.secretKey !== "string" || typeof p.createdAt !== "number") return null;
  const bytes = base58Decode(p.secretKey);
  if (!bytes || bytes.length !== 64) return null;
  return { secretKey: bytes, createdAt: p.createdAt };
}
