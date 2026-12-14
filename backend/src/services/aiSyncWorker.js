import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import LearningMaterial from "../models/LearningMaterial.js";
import MaterialAiIndex from "../models/MaterialAiIndex.js";
import { materialStorageDir } from "../utils/materialStorage.js";
import { aiServiceClient } from "./aiServiceClient.js";

const SUPPORTED_EXTENSIONS = new Map([
  [".pdf", "pdf"],
  [".docx", "docx"],
  [".pptx", "pptx"],
]);

const STORAGE_KEY_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-z0-9]+$/;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_IMMEDIATE_CLEANUP_TIMEOUT_MS = 5_000;
const MAX_CLEANUP_ATTEMPTS = 100;

let workerTimer = null;
let workerKickTimer = null;
let activePassPromise = null;
let configuredClient = aiServiceClient;
let retryBaseDelayMs = 2_000;
let autoScheduleEnabled = true;

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

export function detectSupportedAiFileType(material) {
  if (!material || !material.storageKey || typeof material.storageKey !== "string") {
    return null;
  }
  const extFromKey = path.extname(material.storageKey).toLowerCase();
  if (SUPPORTED_EXTENSIONS.has(extFromKey)) {
    return SUPPORTED_EXTENSIONS.get(extFromKey);
  }
  const extFromName = path.extname(String(material.fileName || "")).toLowerCase();
  return SUPPORTED_EXTENSIONS.get(extFromName) || null;
}

async function resolveStoredFilePath(storageKey) {
  if (!storageKey || !STORAGE_KEY_RE.test(storageKey)) {
    return null;
  }
  const filePath = path.join(materialStorageDir, storageKey);
  try {
    const info = await stat(filePath);
    return info.isFile() ? filePath : null;
  } catch {
    return null;
  }
}

function computeBackoffMs(attempts, retryAfterSeconds = null) {
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(60_000, retryAfterSeconds * 1000);
  }
  const exponent = Math.max(0, Math.min(attempts - 1, 6));
  return Math.min(60_000, retryBaseDelayMs * 2 ** exponent);
}

function safeErrorSummary(error) {
  const message = error?.message ? String(error.message) : "Unknown error";
  return message.slice(0, 300);
}

async function syncMaterialSummary(materialId, fields) {
  if (!isDbConnected()) return;
  try {
    await LearningMaterial.updateOne({ _id: materialId }, { $set: fields });
  } catch (error) {
    console.error("AI summary sync failed:", error?.code || error?.name || "ERROR");
  }
}

export async function ensureAiIndexStorage() {
  if (!isDbConnected()) return;
  await MaterialAiIndex.createCollection();
  await MaterialAiIndex.createIndexes();
}

export async function enqueueMaterialIngestion(material, { client = configuredClient, autoSchedule = true } = {}) {
  if (!isDbConnected() || !material?._id || !material?.courseId) {
    return null;
  }

  const fileType = detectSupportedAiFileType(material);
  if (!fileType) {
    const existing = await MaterialAiIndex.findOne({ materialId: material._id }).lean();
    if (existing?.isDeleted) return existing;

    const record = await MaterialAiIndex.findOneAndUpdate(
      { materialId: material._id, isDeleted: { $ne: true } },
      {
        $set: {
          courseId: material.courseId,
          materialId: material._id,
          fileName: material.fileName || null,
          fileType: null,
          storageKey: material.storageKey || null,
          fileSize: material.fileSize ?? null,
          ingestionStatus: "unsupported",
          availableForRag: false,
          activeIndexVersion: null,
          activeTotalChunks: 0,
          activeStorageKey: null,
          pendingIndexVersion: null,
          ingestionNextRetryAt: null,
          lastIngestionError: null,
          isDeleted: false,
        },
      },
      { upsert: true, returnDocument: "after" }
    ).lean();

    await syncMaterialSummary(material._id, {
      aiStatus: "unsupported",
      aiIndexVersion: null,
      aiTotalChunks: 0,
      aiAvailableForRag: false,
    });
    return record;
  }

  const existing = await MaterialAiIndex.findOne({ materialId: material._id }).lean();
  if (existing?.isDeleted) {
    return existing;
  }

  // Prevent duplicate queueing for the exact same stored file already queued/running/ready.
  if (
    existing &&
    existing.storageKey === material.storageKey &&
    ["pending", "processing", "ready"].includes(existing.ingestionStatus)
  ) {
    return existing;
  }

  const nextSequence = (existing?.versionSequence ?? 0) + 1;
  const pendingIndexVersion = `v${nextSequence}`;
  const now = new Date();

  const record = await MaterialAiIndex.findOneAndUpdate(
    { materialId: material._id, isDeleted: { $ne: true } },
    {
      $set: {
        courseId: material.courseId,
        materialId: material._id,
        fileName: material.fileName || `material.${fileType}`,
        fileType,
        storageKey: material.storageKey,
        fileSize: material.fileSize ?? null,
        ingestionStatus: "pending",
        availableForRag: false,
        activeIndexVersion: null,
        activeTotalChunks: 0,
        activeStorageKey: null,
        verifiedAt: null,
        pendingIndexVersion,
        versionSequence: nextSequence,
        ingestionAttempts: 0,
        ingestionNextRetryAt: now,
        ingestionLockedAt: null,
        ingestionLockToken: null,
        lastIngestionError: null,
        isDeleted: false,
        cleanupStatus: "none",
      },
    },
    { upsert: true, returnDocument: "after" }
  ).lean();

  await syncMaterialSummary(material._id, {
    aiStatus: "pending",
    aiIndexVersion: null,
    aiTotalChunks: 0,
    aiAvailableForRag: false,
  });

  if (autoSchedule && client.isConfigured()) {
    kickAiWorker({ client });
  }

  return record;
}

export async function handleMaterialResourceReplaced(
  updatedMaterial,
  previousMaterial,
  { client = configuredClient, autoSchedule = true } = {}
) {
  if (!isDbConnected() || !updatedMaterial?._id) return null;

  const prevKey = String(previousMaterial?.storageKey || "");
  const nextKey = String(updatedMaterial?.storageKey || "");
  const prevUrl = String(previousMaterial?.fileUrl || "");
  const nextUrl = String(updatedMaterial?.fileUrl || "");

  if (prevKey === nextKey && prevUrl === nextUrl) {
    return null;
  }

  const existing = await MaterialAiIndex.findOne({ materialId: updatedMaterial._id }).lean();
  await syncMaterialSummary(updatedMaterial._id, {
    aiStatus: "none",
    aiIndexVersion: null,
    aiTotalChunks: 0,
    aiAvailableForRag: false,
  });

  if (!existing) {
    return null;
  }

  const hadIndexedOrAttemptedData =
    existing.versionSequence > 0 ||
    Boolean(existing.activeIndexVersion) ||
    Boolean(existing.pendingIndexVersion) ||
    existing.ingestionAttempts > 0 ||
    existing.ingestionStatus === "processing" ||
    existing.ingestionStatus === "ready";

  const updatedIndex = await MaterialAiIndex.findOneAndUpdate(
    { _id: existing._id },
    {
      $set: {
        fileName: updatedMaterial.fileName || null,
        fileType: detectSupportedAiFileType(updatedMaterial),
        storageKey: updatedMaterial.storageKey || null,
        fileSize: updatedMaterial.fileSize ?? null,
        ingestionStatus: "none",
        availableForRag: false,
        activeIndexVersion: null,
        activeTotalChunks: 0,
        activeStorageKey: null,
        verifiedAt: null,
        pendingIndexVersion: null,
        ingestionLockedAt: null,
        ingestionLockToken: null,
        ingestionNextRetryAt: null,
        lastIngestionError: null,
        cleanupStatus: hadIndexedOrAttemptedData ? "pending" : "completed",
        cleanupNextRetryAt: hadIndexedOrAttemptedData ? new Date() : null,
        cleanupLockedAt: null,
        cleanupLockToken: null,
        cleanedAt: hadIndexedOrAttemptedData ? null : new Date(),
      },
    },
    { returnDocument: "after" }
  ).lean();

  if (hadIndexedOrAttemptedData && client.isConfigured()) {
    await attemptCleanupForMaterial(updatedMaterial._id, {
      client,
      timeoutMs: DEFAULT_IMMEDIATE_CLEANUP_TIMEOUT_MS,
    });
    if (autoSchedule) {
      kickAiWorker({ client });
    }
  }

  return updatedIndex;
}

export async function revokeAndCleanupMaterial(
  originalMaterial,
  { client = configuredClient, autoSchedule = true, immediateTimeoutMs = DEFAULT_IMMEDIATE_CLEANUP_TIMEOUT_MS } = {}
) {
  if (!isDbConnected() || !originalMaterial?._id || !originalMaterial?.courseId) {
    return null;
  }

  const existing = await MaterialAiIndex.findOne({ materialId: originalMaterial._id }).lean();
  const needsVectorCleanup = existing
    ? existing.versionSequence > 0 ||
      Boolean(existing.activeIndexVersion) ||
      Boolean(existing.pendingIndexVersion) ||
      existing.ingestionAttempts > 0 ||
      ["processing", "ready"].includes(existing.ingestionStatus)
    : Boolean(detectSupportedAiFileType(originalMaterial));

  const now = new Date();
  const tombstone = await MaterialAiIndex.findOneAndUpdate(
    { materialId: originalMaterial._id },
    {
      $set: {
        courseId: originalMaterial.courseId,
        materialId: originalMaterial._id,
        isDeleted: true,
        deletedAt: now,
        availableForRag: false,
        activeIndexVersion: null,
        activeTotalChunks: 0,
        activeStorageKey: null,
        ingestionStatus: "none",
        pendingIndexVersion: null,
        ingestionLockedAt: null,
        ingestionLockToken: null,
        ingestionNextRetryAt: null,
        cleanupStatus: needsVectorCleanup ? "pending" : "completed",
        cleanupNextRetryAt: needsVectorCleanup ? now : null,
        cleanupLockedAt: null,
        cleanupLockToken: null,
        cleanedAt: needsVectorCleanup ? null : now,
      },
    },
    { upsert: true, returnDocument: "after" }
  ).lean();

  if (needsVectorCleanup && client.isConfigured()) {
    await attemptCleanupForMaterial(originalMaterial._id, {
      client,
      timeoutMs: immediateTimeoutMs,
    });
    if (autoSchedule) {
      kickAiWorker({ client });
    }
  }

  return tombstone;
}

async function claimCleanupTask({ materialId = null, lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS } = {}) {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - lockTimeoutMs);
  const lockToken = randomUUID();

  const filter = {
    ...(materialId ? { materialId } : {}),
    $or: [
      {
        cleanupStatus: "pending",
        $or: [{ cleanupNextRetryAt: null }, { cleanupNextRetryAt: { $lte: now } }],
      },
      {
        cleanupStatus: "processing",
        cleanupLockedAt: { $lte: staleCutoff },
      },
    ],
  };

  return MaterialAiIndex.findOneAndUpdate(
    filter,
    {
      $set: {
        cleanupStatus: "processing",
        cleanupLockedAt: now,
        cleanupLockToken: lockToken,
      },
      $inc: { cleanupAttempts: 1 },
    },
    { sort: { cleanupNextRetryAt: 1, updatedAt: 1 }, returnDocument: "after" }
  ).lean();
}

async function executeCleanupClaim(claimed, { client = configuredClient, timeoutMs } = {}) {
  if (!claimed) return { handled: false };
  const lockToken = claimed.cleanupLockToken;

  try {
    await client.deleteMaterial({
      courseId: String(claimed.courseId),
      materialId: String(claimed.materialId),
      ...(timeoutMs ? { timeoutMs } : {}),
    });

    const completed = await MaterialAiIndex.findOneAndUpdate(
      { _id: claimed._id, cleanupLockToken: lockToken },
      {
        $set: {
          cleanupStatus: "completed",
          cleanedAt: new Date(),
          cleanupLockedAt: null,
          cleanupLockToken: null,
          cleanupNextRetryAt: null,
          lastCleanupError: null,
        },
      },
      { returnDocument: "after" }
    ).lean();

    return { handled: true, type: "cleanup", status: "completed", record: completed };
  } catch (error) {
    const canRetry = claimed.cleanupAttempts < MAX_CLEANUP_ATTEMPTS;
    const delayMs = computeBackoffMs(claimed.cleanupAttempts, error?.retryAfterSeconds);
    const failed = await MaterialAiIndex.findOneAndUpdate(
      { _id: claimed._id, cleanupLockToken: lockToken },
      {
        $set: {
          cleanupStatus: canRetry ? "pending" : "failed",
          cleanupNextRetryAt: canRetry ? new Date(Date.now() + delayMs) : null,
          cleanupLockedAt: null,
          cleanupLockToken: null,
          lastCleanupError: safeErrorSummary(error),
        },
      },
      { returnDocument: "after" }
    ).lean();

    return { handled: true, type: "cleanup", status: failed?.cleanupStatus || "pending", record: failed, error };
  }
}

export async function attemptCleanupForMaterial(materialId, { client = configuredClient, timeoutMs } = {}) {
  if (!isDbConnected() || !client.isConfigured()) return { handled: false };
  const claimed = await claimCleanupTask({ materialId });
  if (!claimed) return { handled: false };
  return executeCleanupClaim(claimed, { client, timeoutMs });
}

async function claimIngestionTask({ lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS } = {}) {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - lockTimeoutMs);
  const lockToken = randomUUID();

  return MaterialAiIndex.findOneAndUpdate(
    {
      isDeleted: false,
      cleanupStatus: { $in: ["none", "completed"] },
      pendingIndexVersion: { $ne: null },
      $expr: { $lt: ["$ingestionAttempts", "$ingestionMaxAttempts"] },
      $or: [
        {
          ingestionStatus: "pending",
          $or: [{ ingestionNextRetryAt: null }, { ingestionNextRetryAt: { $lte: now } }],
        },
        {
          ingestionStatus: "processing",
          ingestionLockedAt: { $lte: staleCutoff },
        },
      ],
    },
    {
      $set: {
        ingestionStatus: "processing",
        ingestionLockedAt: now,
        ingestionLockToken: lockToken,
      },
      $inc: { ingestionAttempts: 1 },
    },
    { sort: { ingestionNextRetryAt: 1, createdAt: 1 }, returnDocument: "after" }
  ).lean();
}

async function cleanupOrphanedVersion(job, { client }) {
  try {
    await client.deleteMaterialVersion({
      courseId: String(job.courseId),
      materialId: String(job.materialId),
      indexVersion: job.pendingIndexVersion,
      timeoutMs: DEFAULT_IMMEDIATE_CLEANUP_TIMEOUT_MS,
    });
    return true;
  } catch {
    return false;
  }
}

async function executeIngestionClaim(job, { client = configuredClient } = {}) {
  if (!job) return { handled: false };
  const lockToken = job.ingestionLockToken;

  await syncMaterialSummary(job.materialId, { aiStatus: "processing" });

  // Verify material still exists and still references the exact stored file before calling AI Service.
  const currentMaterial = await LearningMaterial.findById(job.materialId).select("+storageKey").lean();
  if (!currentMaterial || currentMaterial.storageKey !== job.storageKey) {
    const isRemoved = !currentMaterial;
    const record = await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id, ingestionLockToken: lockToken },
      {
        $set: {
          ingestionStatus: "none",
          availableForRag: false,
          activeIndexVersion: null,
          activeTotalChunks: 0,
          activeStorageKey: null,
          pendingIndexVersion: null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          ingestionNextRetryAt: null,
          ...(isRemoved ? { isDeleted: true, deletedAt: new Date(), cleanupStatus: "pending", cleanupNextRetryAt: new Date() } : {}),
        },
      },
      { returnDocument: "after" }
    ).lean();
    return { handled: true, type: "ingestion", status: "aborted", record };
  }

  const filePath = await resolveStoredFilePath(job.storageKey);
  if (!filePath) {
    const failed = await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id, ingestionLockToken: lockToken },
      {
        $set: {
          ingestionStatus: "failed",
          availableForRag: false,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          ingestionNextRetryAt: null,
          lastIngestionError: "Uploaded material file could not be found on disk.",
        },
      },
      { returnDocument: "after" }
    ).lean();
    await syncMaterialSummary(job.materialId, {
      aiStatus: "failed",
      aiAvailableForRag: false,
      aiIndexVersion: null,
      aiTotalChunks: 0,
    });
    return { handled: true, type: "ingestion", status: "failed", record: failed };
  }

  let ingestionResult;
  try {
    ingestionResult = await client.ingestDocument({
      filePath,
      filename: job.fileName || currentMaterial.fileName || `material.${job.fileType}`,
      courseId: String(job.courseId),
      materialId: String(job.materialId),
      indexVersion: job.pendingIndexVersion,
    });
  } catch (error) {
    // Handle version collision (409) by clearing the unverified version and queueing a clean new version.
    if (error?.code === "AI_VERSION_ALREADY_INDEXED") {
      await cleanupOrphanedVersion(job, { client });
      const currentDoc = await MaterialAiIndex.findOne({ _id: job._id, ingestionLockToken: lockToken, isDeleted: false }).lean();
      if (currentDoc) {
        const nextSequence = Math.max(currentDoc.versionSequence, job.versionSequence) + 1;
        const nextVersion = `v${nextSequence}`;
        const requeued = await MaterialAiIndex.findOneAndUpdate(
          { _id: job._id, ingestionLockToken: lockToken, isDeleted: false },
          {
            $set: {
              ingestionStatus: "pending",
              pendingIndexVersion: nextVersion,
              versionSequence: nextSequence,
              ingestionNextRetryAt: new Date(Date.now() + 1000),
              ingestionLockedAt: null,
              ingestionLockToken: null,
              lastIngestionError: "Cleared unverified version collision; retrying ingestion.",
            },
          },
          { returnDocument: "after" }
        ).lean();
        return { handled: true, type: "ingestion", status: "requeued", record: requeued };
      }
      return { handled: true, type: "ingestion", status: "aborted" };
    }

    const canRetry = Boolean(error?.retryable) && job.ingestionAttempts < job.ingestionMaxAttempts;
    const delayMs = computeBackoffMs(job.ingestionAttempts, error?.retryAfterSeconds);
    const nextStatus = canRetry ? "pending" : "failed";

    const updated = await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id, ingestionLockToken: lockToken, isDeleted: false },
      {
        $set: {
          ingestionStatus: nextStatus,
          availableForRag: false,
          ingestionNextRetryAt: canRetry ? new Date(Date.now() + delayMs) : null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          lastIngestionError: safeErrorSummary(error),
        },
      },
      { returnDocument: "after" }
    ).lean();

    if (updated) {
      await syncMaterialSummary(job.materialId, {
        aiStatus: nextStatus,
        aiAvailableForRag: false,
        aiIndexVersion: null,
        aiTotalChunks: 0,
      });
    }
    return { handled: true, type: "ingestion", status: nextStatus, record: updated, error };
  }

  // Explicitly verify stored vectors via AI Service status endpoint before activation.
  let verifiedStatus;
  try {
    verifiedStatus = await client.getMaterialVersionStatus({
      courseId: String(job.courseId),
      materialId: String(job.materialId),
      indexVersion: job.pendingIndexVersion,
    });
  } catch (error) {
    const canRetry = Boolean(error?.retryable) && job.ingestionAttempts < job.ingestionMaxAttempts;
    const delayMs = computeBackoffMs(job.ingestionAttempts, error?.retryAfterSeconds);
    await cleanupOrphanedVersion(job, { client });
    const updated = await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id, ingestionLockToken: lockToken, isDeleted: false },
      {
        $set: {
          ingestionStatus: canRetry ? "pending" : "failed",
          availableForRag: false,
          ingestionNextRetryAt: canRetry ? new Date(Date.now() + delayMs) : null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          lastIngestionError: safeErrorSummary(error),
        },
      },
      { returnDocument: "after" }
    ).lean();
    return { handled: true, type: "ingestion", status: updated?.ingestionStatus || "failed", record: updated, error };
  }

  if (
    !verifiedStatus.has_points ||
    verifiedStatus.stored_chunks <= 0 ||
    verifiedStatus.stored_chunks !== ingestionResult.stored_chunks
  ) {
    await cleanupOrphanedVersion(job, { client });
    const canRetry = job.ingestionAttempts < job.ingestionMaxAttempts;
    const delayMs = computeBackoffMs(job.ingestionAttempts);
    const updated = await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id, ingestionLockToken: lockToken, isDeleted: false },
      {
        $set: {
          ingestionStatus: canRetry ? "pending" : "failed",
          availableForRag: false,
          ingestionNextRetryAt: canRetry ? new Date(Date.now() + delayMs) : null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          lastIngestionError: "Post-ingestion chunk count verification failed.",
        },
      },
      { returnDocument: "after" }
    ).lean();
    if (updated) {
      await syncMaterialSummary(job.materialId, {
        aiStatus: updated.ingestionStatus,
        aiAvailableForRag: false,
        aiIndexVersion: null,
        aiTotalChunks: 0,
      });
    }
    return { handled: true, type: "ingestion", status: updated?.ingestionStatus || "failed", record: updated };
  }

  // Re-verify the material still exists and was not deleted or replaced during ingestion.
  const latestMaterial = await LearningMaterial.findById(job.materialId).select("+storageKey").lean();
  let activated = null;
  if (latestMaterial && latestMaterial.storageKey === job.storageKey) {
    activated = await MaterialAiIndex.findOneAndUpdate(
      {
        _id: job._id,
        isDeleted: false,
        cleanupStatus: { $in: ["none", "completed"] },
        ingestionLockToken: lockToken,
        pendingIndexVersion: job.pendingIndexVersion,
        storageKey: job.storageKey,
      },
      {
        $set: {
          ingestionStatus: "ready",
          availableForRag: true,
          activeIndexVersion: job.pendingIndexVersion,
          activeTotalChunks: verifiedStatus.stored_chunks,
          activeStorageKey: job.storageKey,
          verifiedAt: new Date(),
          pendingIndexVersion: null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          ingestionNextRetryAt: null,
          lastIngestionError: null,
        },
      },
      { returnDocument: "after" }
    ).lean();
  }

  if (!activated) {
    // Material was deleted or replaced mid-ingestion: immediately remove unactivated vectors or persist cleanup retry.
    let deletedAll = false;
    try {
      await client.deleteMaterial({
        courseId: String(job.courseId),
        materialId: String(job.materialId),
        timeoutMs: DEFAULT_IMMEDIATE_CLEANUP_TIMEOUT_MS,
      });
      deletedAll = true;
    } catch {
      deletedAll = false;
    }

    await MaterialAiIndex.findOneAndUpdate(
      { _id: job._id },
      {
        $set: {
          availableForRag: false,
          activeIndexVersion: null,
          activeTotalChunks: 0,
          activeStorageKey: null,
          ingestionStatus: "none",
          pendingIndexVersion: null,
          ingestionLockedAt: null,
          ingestionLockToken: null,
          ...(latestMaterial ? {} : { isDeleted: true, deletedAt: new Date() }),
          cleanupStatus: deletedAll ? "completed" : "pending",
          cleanupNextRetryAt: deletedAll ? null : new Date(Date.now() + 2000),
          ...(deletedAll ? { cleanedAt: new Date() } : {}),
        },
      }
    );

    if (latestMaterial) {
      await syncMaterialSummary(job.materialId, {
        aiStatus: "none",
        aiAvailableForRag: false,
        aiIndexVersion: null,
        aiTotalChunks: 0,
      });
    }
    return { handled: true, type: "ingestion", status: "cancelled_and_cleaned" };
  }

  await syncMaterialSummary(job.materialId, {
    aiStatus: "ready",
    aiAvailableForRag: true,
    aiIndexVersion: activated.activeIndexVersion,
    aiTotalChunks: activated.activeTotalChunks,
  });

  return { handled: true, type: "ingestion", status: "ready", record: activated };
}

export async function processNextAiSyncTask({ client = configuredClient } = {}) {
  if (!isDbConnected() || !client.isConfigured()) {
    return { handled: false };
  }

  const cleanupClaim = await claimCleanupTask();
  if (cleanupClaim) {
    return executeCleanupClaim(cleanupClaim, { client });
  }

  const ingestionClaim = await claimIngestionTask();
  if (ingestionClaim) {
    return executeIngestionClaim(ingestionClaim, { client });
  }

  return { handled: false };
}

export async function runPendingAiSyncPass({ client = configuredClient, maxSteps = 20 } = {}) {
  if (!isDbConnected() || !client.isConfigured()) {
    return [];
  }
  if (activePassPromise) {
    return activePassPromise;
  }

  activePassPromise = (async () => {
    const results = [];
    try {
      for (let step = 0; step < maxSteps; step += 1) {
        const outcome = await processNextAiSyncTask({ client });
        if (!outcome.handled) break;
        results.push(outcome);
      }
    } catch (error) {
      console.error("AI sync worker pass failed:", error?.code || error?.name || error?.message);
    } finally {
      activePassPromise = null;
    }
    return results;
  })();

  return activePassPromise;
}

export function kickAiWorker({ client = configuredClient } = {}) {
  if (!autoScheduleEnabled || workerKickTimer || !isDbConnected() || !client.isConfigured()) return;
  workerKickTimer = setTimeout(() => {
    workerKickTimer = null;
    void runPendingAiSyncPass({ client });
  }, 10);
  workerKickTimer.unref?.();
}

export function startAiSyncWorker({ intervalMs = DEFAULT_POLL_INTERVAL_MS, client = configuredClient } = {}) {
  configuredClient = client;
  if (workerTimer) return;
  void runPendingAiSyncPass({ client });
  workerTimer = setInterval(() => {
    void runPendingAiSyncPass({ client });
  }, intervalMs);
  workerTimer.unref?.();
}

export async function stopAiSyncWorker() {
  if (workerKickTimer) {
    clearTimeout(workerKickTimer);
    workerKickTimer = null;
  }
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (activePassPromise) {
    await activePassPromise.catch(() => {});
  }
}

export function configureAiSyncForTesting({ client = aiServiceClient, retryDelayMs = 2_000, autoWorker = true } = {}) {
  configuredClient = client;
  retryBaseDelayMs = retryDelayMs;
  autoScheduleEnabled = autoWorker;
}
