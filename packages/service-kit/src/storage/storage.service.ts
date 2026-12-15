import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { type BaseEnv, optionalString } from "../env.js";
import type { Logger } from "../logger.js";
import { ENV, LOGGER } from "../tokens.js";

export const storageEnvSchema = {
  S3_ENDPOINT: z.string().url().default("http://localhost:3900"),
  S3_REGION: z.string().default("garage"),
  S3_ACCESS_KEY: optionalString(),
  S3_SECRET_KEY: optionalString(),
};
export type StorageEnv = BaseEnv & { S3_ENDPOINT: string; S3_REGION: string; S3_ACCESS_KEY?: string | undefined; S3_SECRET_KEY?: string | undefined };

export type Bucket = "contratos" | "facturas" | "reportes" | "fotos" | "firmas" | "respaldos";

/** Object storage on Garage (or any S3) — ADR-0009. Keys are `<entity>/<id>/<file>`; buckets are created by garage-init. */
@Injectable()
export class StorageService {
  private client: S3Client | undefined;

  constructor(
    @Inject(ENV) private readonly env: StorageEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private s3(): S3Client {
    if (!this.env.S3_ACCESS_KEY || !this.env.S3_SECRET_KEY) throw new Error("S3_ACCESS_KEY / S3_SECRET_KEY are required for storage");
    this.client ??= new S3Client({
      endpoint: this.env.S3_ENDPOINT,
      region: this.env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: this.env.S3_ACCESS_KEY, secretAccessKey: this.env.S3_SECRET_KEY },
    });
    return this.client;
  }

  async put(bucket: Bucket, key: string, body: Buffer | string, contentType: string): Promise<{ bucket: Bucket; key: string }> {
    await this.s3().send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    this.log.debug({ bucket, key, bytes: body.length }, "object stored");
    return { bucket, key };
  }

  /** Removes an object (S3 answers 204 also when it was already gone). */
  async remove(bucket: Bucket, key: string): Promise<void> {
    await this.s3().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async get(bucket: Bucket, key: string): Promise<Buffer> {
    const res = await this.s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error(`empty object ${bucket}/${key}`);
    return Buffer.from(bytes);
  }

  /** Time-limited download link (default 1 h). Fine behind Caddy's `s3.` host; otherwise serve through the service. */
  presignGet(bucket: Bucket, key: string, expiresInSeconds = 3600): Promise<string> {
    return getSignedUrl(this.s3(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: expiresInSeconds });
  }

  async ping(bucket: Bucket = "contratos"): Promise<boolean> {
    try {
      await this.s3().send(new HeadBucketCommand({ Bucket: bucket }));
      return true;
    } catch {
      return false;
    }
  }
}
