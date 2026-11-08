/**
 * age encryption (D16): `age -r <recipient>… -o -` to public recipients; `age -d -i <identity file>` to decrypt.
 * Plaintext and ciphertext are both hashed (sha256) and counted on the fly.
 */
import { createReadStream, createWriteStream } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { expectOk, runOk, start } from "./exec.js";
import { HashCounter } from "./support.js";

export interface Digest {
  sha256: string;
  bytes: number;
}

export const AGE_HEADER = "age-encryption.org/v1";

/** Encrypts `input` into `outFile`; returns the plaintext and ciphertext digests. */
export async function encryptToFile(input: Readable, recipients: readonly string[], outFile: string): Promise<{ plain: Digest; cipher: Digest }> {
  if (recipients.length === 0) throw new Error("age: no recipients");
  const args: string[] = [];
  for (const r of recipients) args.push("-r", r);
  const plain = new HashCounter();
  const cipher = new HashCounter();
  const started = start("age", args, { stdin: "pipe", stdout: "stream" });
  const stdin = started.child.stdin;
  const stdout = started.child.stdout;
  if (!stdin || !stdout) throw new Error("age: no pipes");
  try {
    await Promise.all([
      pipeline(input, plain, stdin),
      pipeline(stdout, cipher, createWriteStream(outFile, { mode: 0o600 })),
      expectOk("age", started),
    ]);
  } catch (e) {
    started.child.kill("SIGTERM");
    input.destroy();
    throw e;
  }
  return { plain: { sha256: plain.sha256, bytes: plain.bytes }, cipher: { sha256: cipher.sha256, bytes: cipher.bytes } };
}

/** Decrypts `inFile` into `outFile`; returns the plaintext digest. */
export async function decryptToFile(inFile: string, identityFile: string, outFile: string): Promise<Digest> {
  const plain = new HashCounter();
  const started = start("age", ["-d", "-i", identityFile], { stdin: createReadStream(inFile), stdout: "stream" });
  const stdout = started.child.stdout;
  if (!stdout) throw new Error("age: no stdout");
  await Promise.all([pipeline(stdout, plain, createWriteStream(outFile, { mode: 0o600 })), expectOk("age -d", started)]);
  return { sha256: plain.sha256, bytes: plain.bytes };
}

/** Decrypts to memory (small objects: realm JSON, manifests of tests). */
export async function decryptToBuffer(inFile: string, identityFile: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const started = start("age", ["-d", "-i", identityFile], { stdin: createReadStream(inFile), stdout: "stream" });
  started.child.stdout?.on("data", (c: Buffer) => chunks.push(c));
  await expectOk("age -d", started);
  return Buffer.concat(chunks);
}

/** Reads the first bytes of a file: every encrypted object starts with the age v1 header. */
export async function hasAgeHeader(file: string): Promise<boolean> {
  const stream = createReadStream(file, { start: 0, end: AGE_HEADER.length - 1 });
  let head = "";
  for await (const c of stream) head += (c as Buffer).toString("latin1");
  return head === AGE_HEADER;
}

export async function ageVersion(): Promise<string> {
  try {
    return (await runOk("age", ["--version"])).trim();
  } catch {
    return "unknown";
  }
}
