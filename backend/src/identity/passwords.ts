import { hash, verify } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";

export const MIN_PASSWORD_LENGTH = 8;

// 32 symbols (no 0/O/1/I) so a byte maps without modulo bias and the password is readable aloud.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const hashPassword = (password: string): Promise<string> => hash(password); // argon2id, random salt per call

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

export function generateTemporaryPassword(length = 12): string {
  return Array.from(randomBytes(length), (b) => ALPHABET[b & 31]).join("");
}
