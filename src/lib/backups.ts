import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { backupJobs } from "@/db/schema";
import { ensureS3BucketExists, getS3Bucket, getS3Client } from "@/lib/attachments";
import { recordAuditLog } from "@/lib/audit-log";
import { AppError, NotFoundError } from "@/lib/errors";
import { sanitizeFilename } from "@/lib/platform";
import { getSystemSetting } from "@/lib/settings";

const execFileAsync = promisify(execFile);

export interface BackupManifestEntry {
  name: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  version: number;
  createdAt: string;
  orgId: string | null;
  includeMinio: boolean;
  files: BackupManifestEntry[];
}

export function getBackupDir(): string {
  const dir = process.env.BACKUP_DIR?.trim() || path.join(process.cwd(), ".oddbrick-tickets-backups");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveSafeBackupPath(storagePath: string): string {
  const dir = getBackupDir();
  const safeName = sanitizeFilename(path.basename(storagePath), "backup.tar.gz");
  const full = path.resolve(dir, safeName);
  if (!full.startsWith(path.resolve(dir) + path.sep) && full !== path.resolve(dir)) {
    throw new AppError("Invalid backup storage path", 400, "INVALID_BACKUP_PATH");
  }
  return full;
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// Minimal POSIX ustar tar writer/reader for pure-Node cross-platform .tar.gz archives
export function createTarGzBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const blocks: Buffer[] = [];

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const header = Buffer.alloc(512, 0);
    const nameBytes = Buffer.from(cleanName, "utf8");
    if (nameBytes.length > 100) {
      // Split into ustar prefix (155) + name (100)
      const splitIdx = cleanName.lastIndexOf("/", 154);
      const prefix = splitIdx > 0 ? cleanName.slice(0, splitIdx) : "";
      const namePart = splitIdx > 0 ? cleanName.slice(splitIdx + 1) : cleanName.slice(-100);
      Buffer.from(namePart.slice(0, 100), "utf8").copy(header, 0);
      Buffer.from(prefix.slice(0, 155), "utf8").copy(header, 345);
    } else {
      nameBytes.copy(header, 0);
    }

    // mode, uid, gid
    Buffer.from("0000644\0", "ascii").copy(header, 100);
    Buffer.from("0000000\0", "ascii").copy(header, 108);
    Buffer.from("0000000\0", "ascii").copy(header, 116);
    // size in octal (11 digits + NUL)
    const sizeOctal = entry.data.length.toString(8).padStart(11, "0") + "\0";
    Buffer.from(sizeOctal, "ascii").copy(header, 124);
    // mtime
    const mtimeOctal = Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0";
    Buffer.from(mtimeOctal, "ascii").copy(header, 136);
    // chksum placeholder (8 spaces)
    Buffer.from("        ", "ascii").copy(header, 148);
    // typeflag '0'
    Buffer.from("0", "ascii").copy(header, 156);
    // ustar magic + version
    Buffer.from("ustar\0", "ascii").copy(header, 257);
    Buffer.from("00", "ascii").copy(header, 263);

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    const chkOctal = sum.toString(8).padStart(6, "0") + "\0 ";
    Buffer.from(chkOctal, "ascii").copy(header, 148);

    blocks.push(header);
    blocks.push(entry.data);
    const rem = entry.data.length % 512;
    if (rem !== 0) {
      blocks.push(Buffer.alloc(512 - rem, 0));
    }
  }

  // Two 512-byte EOF zero blocks
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

export function extractTarGzBuffer(gzBuf: Buffer): Array<{ name: string; data: Buffer }> {
  const tarBuf = zlib.gunzipSync(gzBuf);
  const entries: Array<{ name: string; data: Buffer }> = [];
  let offset = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    if (header.every((b) => b === 0)) break;

    const nameRaw = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefixRaw = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const fullName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;
    const sizeStr = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = parseInt(sizeStr || "0", 8);

    if (!Number.isFinite(size) || size < 0 || offset + size > tarBuf.length) {
      throw new AppError("Corrupted tar archive entry", 400, "BACKUP_VERIFICATION_FAILED");
    }

    const data = Buffer.from(tarBuf.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;
    if (fullName) {
      entries.push({ name: fullName, data });
    }
  }

  return entries;
}

async function runDefaultPgDump(outFile: string): Promise<void> {
  const dbUrl =
    process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/oddbrick_test";
  await execFileAsync("pg_dump", ["-F", "c", "-b", "-f", outFile, dbUrl], {
    shell: false,
    timeout: 120_000,
  });
}

async function runDefaultPgRestore(dumpFile: string): Promise<void> {
  const dbUrl =
    process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/oddbrick_test";
  await execFileAsync(
    "pg_restore",
    ["--clean", "--if-exists", "-d", dbUrl, dumpFile],
    {
      shell: false,
      timeout: 180_000,
    }
  );
}

async function collectMinioObjects(): Promise<Array<{ key: string; data: Buffer }>> {
  const s3 = getS3Client();
  const bucket = getS3Bucket();
  await ensureS3BucketExists().catch(() => undefined);

  const items: Array<{ key: string; data: Buffer }> = [];
  let continuationToken: string | undefined;

  do {
    const list = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: continuationToken,
      })
    );
    for (const obj of list.Contents || []) {
      if (!obj.Key) continue;
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: obj.Key }));
      const bytes = res.Body ? await res.Body.transformToByteArray() : new Uint8Array();
      items.push({ key: obj.Key, data: Buffer.from(bytes) });
    }
    continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
  } while (continuationToken);

  return items;
}

export async function pruneOldBackups(
  retentionCount: number,
  orgId?: string | null
): Promise<number> {
  const keep = Math.max(1, retentionCount);
  const allJobs = await db
    .select()
    .from(backupJobs)
    .orderBy(desc(backupJobs.createdAt));

  const toDelete = allJobs.slice(keep);
  let pruned = 0;

  for (const job of toDelete) {
    if (job.storagePath) {
      const fullPath = resolveSafeBackupPath(job.storagePath);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
    await db.delete(backupJobs).where(eq(backupJobs.id, job.id));
    pruned++;
  }

  if (pruned > 0) {
    await recordAuditLog({
      orgId: orgId ?? null,
      action: "backup.pruned",
      targetType: "backup_job",
      metadata: { prunedCount: pruned, retentionCount: keep },
    });
  }

  return pruned;
}

export async function createBackupJob(options: {
  orgId?: string | null;
  kind?: "manual" | "scheduled";
  createdBy?: string | null;
  actorEmail?: string | null;
  includeMinio?: boolean;
  pgDumpRunner?: (outFile: string) => Promise<void>;
}) {
  const settings = await getSystemSetting("backups").catch(() => ({
    enabled: false,
    intervalHours: 24,
    retentionCount: 7,
    includeMinio: true,
  }));

  const kind = options.kind ?? "manual";
  const includeMinio = options.includeMinio ?? settings.includeMinio;

  const [job] = await db
    .insert(backupJobs)
    .values({
      orgId: options.orgId ?? null,
      kind,
      status: "running",
      createdBy: options.createdBy ?? null,
    })
    .returning();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ob-backup-"));
  const dumpPath = path.join(tmpDir, "database.dump");

  try {
    const dumpRunner = options.pgDumpRunner ?? runDefaultPgDump;
    await dumpRunner(dumpPath);
    if (!fs.existsSync(dumpPath)) {
      throw new AppError("pg_dump did not produce database.dump", 500, "BACKUP_FAILED");
    }

    const dumpBytes = fs.readFileSync(dumpPath);
    const archiveEntries: Array<{ name: string; data: Buffer }> = [
      { name: "database.dump", data: dumpBytes },
    ];

    if (includeMinio) {
      const minioItems = await collectMinioObjects().catch(() => []);
      for (const item of minioItems) {
        archiveEntries.push({
          name: `minio/${item.key.replace(/^\/+/, "")}`,
          data: item.data,
        });
      }
    }

    const manifest: BackupManifest = {
      version: 1,
      createdAt: new Date().toISOString(),
      orgId: options.orgId ?? null,
      includeMinio,
      files: archiveEntries.map((e) => ({
        name: e.name,
        sizeBytes: e.data.length,
        sha256: sha256Buffer(e.data),
      })),
    };

    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
    const tarGz = createTarGzBuffer([
      { name: "manifest.json", data: manifestBuf },
      ...archiveEntries,
    ]);

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = sanitizeFilename(
      `oddbrick-tickets-backup-${stamp}-${job.id.slice(0, 8)}.tar.gz`,
      `backup-${job.id.slice(0, 8)}.tar.gz`
    );
    const archivePath = resolveSafeBackupPath(filename);
    fs.writeFileSync(archivePath, tarGz);

    const checksumSha256 = sha256Buffer(tarGz);
    const sizeBytes = tarGz.length;

    const [updated] = await db
      .update(backupJobs)
      .set({
        status: "completed",
        sizeBytes,
        checksumSha256,
        storagePath: filename,
      })
      .where(eq(backupJobs.id, job.id))
      .returning();

    await recordAuditLog({
      orgId: options.orgId ?? null,
      actorId: options.createdBy ?? null,
      actorEmail: options.actorEmail ?? null,
      action: "backup.created",
      targetType: "backup_job",
      targetId: job.id,
      metadata: { kind, sizeBytes, checksumSha256, includeMinio },
    });

    await pruneOldBackups(settings.retentionCount, options.orgId);

    return updated;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(backupJobs)
      .set({
        status: "failed",
        errorMessage: message.slice(0, 500),
      })
      .where(eq(backupJobs.id, job.id));
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function verifyBackupJob(
  id: string,
  actor?: { id?: string | null; email?: string | null; orgId?: string | null }
): Promise<{
  job: typeof backupJobs.$inferSelect;
  manifest: BackupManifest;
  entries: Array<{ name: string; data: Buffer }>;
}> {
  const [job] = await db.select().from(backupJobs).where(eq(backupJobs.id, id)).limit(1);
  if (!job) {
    throw new NotFoundError("Backup job not found");
  }
  if (!job.storagePath || !job.checksumSha256) {
    throw new AppError("Backup has no stored archive", 400, "BACKUP_MISSING_ARCHIVE");
  }

  const archivePath = resolveSafeBackupPath(job.storagePath);
  if (!fs.existsSync(archivePath)) {
    throw new AppError("Backup archive file not found on disk", 404, "BACKUP_MISSING_ARCHIVE");
  }

  const archiveBytes = fs.readFileSync(archivePath);
  const actualSha = sha256Buffer(archiveBytes);
  if (actualSha !== job.checksumSha256) {
    throw new AppError(
      "Backup archive SHA-256 checksum mismatch",
      400,
      "BACKUP_VERIFICATION_FAILED"
    );
  }

  const entries = extractTarGzBuffer(archiveBytes);
  const manifestEntry = entries.find((e) => e.name === "manifest.json");
  if (!manifestEntry) {
    throw new AppError("Backup manifest.json missing", 400, "BACKUP_VERIFICATION_FAILED");
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(manifestEntry.data.toString("utf8")) as BackupManifest;
  } catch {
    throw new AppError("Backup manifest.json is malformed", 400, "BACKUP_VERIFICATION_FAILED");
  }

  const entryMap = new Map(entries.map((e) => [e.name, e.data]));
  for (const file of manifest.files || []) {
    const fileBuf = entryMap.get(file.name);
    if (!fileBuf || sha256Buffer(fileBuf) !== file.sha256) {
      throw new AppError(
        `Backup entry integrity check failed for ${file.name}`,
        400,
        "BACKUP_VERIFICATION_FAILED"
      );
    }
  }

  const [updated] = await db
    .update(backupJobs)
    .set({
      status: "verified",
      verifiedAt: new Date(),
      errorMessage: null,
    })
    .where(eq(backupJobs.id, job.id))
    .returning();

  await recordAuditLog({
    orgId: actor?.orgId ?? job.orgId ?? null,
    actorId: actor?.id ?? null,
    actorEmail: actor?.email ?? null,
    action: "backup.verified",
    targetType: "backup_job",
    targetId: job.id,
    metadata: { checksumSha256: actualSha },
  });

  return { job: updated, manifest, entries };
}

export async function restoreBackupJob(
  id: string,
  options: {
    confirmLiveRestore?: boolean;
    confirmPhrase?: string;
    pgRestoreRunner?: (dumpFile: string) => Promise<void>;
  },
  actor?: { id?: string | null; email?: string | null; orgId?: string | null }
) {
  const { job, manifest, entries } = await verifyBackupJob(id, actor);

  if (!options.confirmLiveRestore) {
    return {
      dryRun: true,
      verified: true,
      job,
      manifest,
    };
  }

  if (String(options.confirmPhrase || "").trim() !== "RESTORE") {
    throw new AppError(
      'Live restore requires confirmation phrase "RESTORE"',
      400,
      "INVALID_CONFIRMATION"
    );
  }

  const dumpEntry = entries.find((e) => e.name === "database.dump");
  if (!dumpEntry) {
    throw new AppError("Backup archive is missing database.dump", 400, "BACKUP_VERIFICATION_FAILED");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ob-restore-"));
  const dumpPath = path.join(tmpDir, "database.dump");

  try {
    fs.writeFileSync(dumpPath, dumpEntry.data);
    const restoreRunner = options.pgRestoreRunner ?? runDefaultPgRestore;
    await restoreRunner(dumpPath);

    if (manifest.includeMinio) {
      const s3 = getS3Client();
      const bucket = getS3Bucket();
      await ensureS3BucketExists().catch(() => undefined);
      for (const entry of entries) {
        if (!entry.name.startsWith("minio/")) continue;
        const key = entry.name.slice("minio/".length);
        if (!key) continue;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: entry.data,
          })
        );
      }
    }

    await recordAuditLog({
      orgId: actor?.orgId ?? job.orgId ?? null,
      actorId: actor?.id ?? null,
      actorEmail: actor?.email ?? null,
      action: "backup.restored",
      targetType: "backup_job",
      targetId: job.id,
      metadata: {
        liveRestore: true,
        restoredFiles: manifest.files.length,
      },
    });

    return {
      dryRun: false,
      verified: true,
      restored: true,
      job,
      manifest,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function runScheduledBackupIfDue(): Promise<void> {
  const settings = await getSystemSetting("backups").catch(() => null);
  if (!settings || !settings.enabled) return;

  const latest = await db
    .select()
    .from(backupJobs)
    .orderBy(desc(backupJobs.createdAt))
    .limit(1);

  if (latest.length > 0) {
    const elapsedMs = Date.now() - new Date(latest[0].createdAt).getTime();
    const intervalMs = settings.intervalHours * 60 * 60 * 1000;
    if (elapsedMs < intervalMs) return;
  }

  await createBackupJob({ kind: "scheduled" });
}

export function getBackupArchivePath(job: typeof backupJobs.$inferSelect): string {
  if (!job.storagePath) {
    throw new AppError("Backup has no stored archive", 400, "BACKUP_MISSING_ARCHIVE");
  }
  return resolveSafeBackupPath(job.storagePath);
}
