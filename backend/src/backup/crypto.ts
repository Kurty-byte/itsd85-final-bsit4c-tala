import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, rm } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** File layout: MAGIC (7) + IV (12) + AES-256-GCM ciphertext + tag (16). */
export const MAGIC = Buffer.from("TALABK1");
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + IV_LEN;

/** 64 hex chars to a 32-byte key. Throws on anything else. */
export function parseKey(hex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("BACKUP_ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32)");
  return Buffer.from(hex, "hex");
}

/** Transform that turns plaintext into the full encrypted file (header, ciphertext, tag). */
export function encryptStream(key: Buffer): Transform {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  let started = false;
  const header = (t: Transform) => {
    if (!started) t.push(Buffer.concat([MAGIC, iv]));
    started = true;
  };
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      header(this);
      cb(null, cipher.update(chunk));
    },
    flush(cb) {
      header(this);
      this.push(cipher.final());
      cb(null, cipher.getAuthTag());
    },
  });
}

/**
 * Decrypts `src` into `dst` (mode 0600). GCM only authenticates at the end, so `dst` is
 * deleted unless the tag verifies: callers may use `dst` only after this resolves.
 */
export async function decryptFile(src: string, dst: string, key: Buffer): Promise<void> {
  const fh = await open(src, "r");
  let tag: Buffer;
  let iv: Buffer;
  let size: number;
  try {
    size = (await fh.stat()).size;
    if (size < HEADER_LEN + TAG_LEN) throw new Error("not a Tala backup file (too short)");
    const head = Buffer.alloc(HEADER_LEN);
    await fh.read(head, 0, HEADER_LEN, 0);
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("not a Tala backup file (bad header)");
    iv = head.subarray(MAGIC.length);
    tag = Buffer.alloc(TAG_LEN);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);
  } finally {
    await fh.close();
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  try {
    const end = size - TAG_LEN - 1;
    const input = end >= HEADER_LEN ? createReadStream(src, { start: HEADER_LEN, end }) : [];
    await pipeline(input, decipher, createWriteStream(dst, { mode: 0o600, flags: "wx" }));
  } catch (err) {
    await rm(dst, { force: true });
    throw new Error(`backup file failed to decrypt (wrong key or damaged file): ${(err as Error).message}`);
  }
}
