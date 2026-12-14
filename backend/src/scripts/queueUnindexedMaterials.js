import 'dotenv/config';
import mongoose from 'mongoose';
import LearningMaterial from '../models/LearningMaterial.js';
import {
  detectSupportedAiFileType,
  enqueueMaterialIngestion,
  ensureAiIndexStorage,
} from '../services/aiSyncWorker.js';
import { ensureBundledMaterialsPresent } from '../utils/materialStorage.js';

async function queueUnindexedMaterials() {
  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
  const dbName = process.env.MONGO_DB_NAME || 'UniversityLMS';

  await mongoose.connect(uri, { dbName });
  try {
    await ensureAiIndexStorage();
    await ensureBundledMaterialsPresent();

    const materials = await LearningMaterial.find({
      storageKey: { $exists: true, $ne: null },
      aiAvailableForRag: { $ne: true },
    })
      .select('+storageKey +aiAvailableForRag')
      .lean();

    let queuedCount = 0;
    let skippedCount = 0;

    for (const material of materials) {
      if (!detectSupportedAiFileType(material)) {
        skippedCount += 1;
        continue;
      }

      const record = await enqueueMaterialIngestion(material, { autoSchedule: false });
      if (record && ['pending', 'processing', 'ready'].includes(record.ingestionStatus)) {
        queuedCount += 1;
      } else {
        skippedCount += 1;
      }
    }

    console.log(
      `AI ingestion queue check complete: scanned=${materials.length}, queued_or_ready=${queuedCount}, skipped=${skippedCount}`
    );
  } finally {
    await mongoose.disconnect();
  }
}

queueUnindexedMaterials().catch((err) => {
  console.error('Failed to queue unindexed materials:', err);
  process.exit(1);
});
