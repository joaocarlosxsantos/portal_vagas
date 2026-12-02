import "server-only";

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const SCRYPT_PARAMS = {
  N: 131072,
  r: 8,
  p: 1,
  keylen: 64,
  saltBytes: 16,
  maxmem: 268435456, // 256 MiB
} as const;

const SCRYPT_PARAM_LABEL = `N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}`;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

// Hash sintético com os mesmos parâmetros (custo idêntico) para contas ausentes/inativas.
const DUMMY_SALT_B64 = Buffer.alloc(SCRYPT_PARAMS.saltBytes, 0x5a).toString(
  "base64url"
);
const DUMMY_HASH_B64 = Buffer.alloc(SCRYPT_PARAMS.keylen, 0xa5).toString(
  "base64url"
);
export const DUMMY_SCRYPT_HASH = `scrypt$v=1$${SCRYPT_PARAM_LABEL}$${DUMMY_SALT_B64}$${DUMMY_HASH_B64}`;

export interface ParsedScryptHash {
  salt: Buffer;
  hash: Buffer;
}

export interface PasswordHasher {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, storedHash: string): Promise<boolean>;
  verifyDummyPassword(password: string): Promise<void>;
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_PARAMS.keylen,
      {
        N: SCRYPT_PARAMS.N,
        r: SCRYPT_PARAMS.r,
        p: SCRYPT_PARAMS.p,
        maxmem: SCRYPT_PARAMS.maxmem,
      },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      }
    );
  });
}

function decodeStrictBase64Url(
  encoded: string,
  expectedByteLength: number
): Buffer | null {
  if (!BASE64URL_REGEX.test(encoded)) {
    return null;
  }
  const decoded = Buffer.from(encoded, "base64url");
  if (
    decoded.length !== expectedByteLength ||
    decoded.toString("base64url") !== encoded
  ) {
    return null;
  }
  return decoded;
}

export function parseScryptHash(storedHash: string): ParsedScryptHash | null {
  if (typeof storedHash !== "string" || storedHash.length > 256) {
    return null;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 5) {
    return null;
  }

  const [algorithm, version, params, saltEncoded, hashEncoded] = parts;
  if (
    algorithm !== "scrypt" ||
    version !== "v=1" ||
    params !== SCRYPT_PARAM_LABEL
  ) {
    return null;
  }

  const salt = decodeStrictBase64Url(saltEncoded, SCRYPT_PARAMS.saltBytes);
  const hash = decodeStrictBase64Url(hashEncoded, SCRYPT_PARAMS.keylen);
  if (!salt || !hash) {
    return null;
  }

  return { salt, hash };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_PARAMS.saltBytes);
  const derivedKey = await scryptAsync(password, salt);
  return `scrypt$v=1$${SCRYPT_PARAM_LABEL}$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parsed = parseScryptHash(storedHash);
  if (!parsed) {
    return false;
  }

  const derivedKey = await scryptAsync(password, parsed.salt);
  if (derivedKey.length !== parsed.hash.length) {
    return false;
  }

  return timingSafeEqual(derivedKey, parsed.hash);
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, DUMMY_SCRYPT_HASH);
}

export const scryptPasswordHasher: PasswordHasher = {
  hashPassword,
  verifyPassword,
  verifyDummyPassword,
};
