import mongoose from "mongoose";

const { Schema } = mongoose;

const materialAiIndexSchema = new Schema(
  {
    courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true },
    materialId: { type: Schema.Types.ObjectId, ref: "LearningMaterial", required: true },

    fileName: { type: String, default: null },
    fileType: { type: String, enum: ["pdf", "docx", "pptx", null], default: null },
    storageKey: { type: String, default: null },
    fileSize: { type: Number, default: null },

    ingestionStatus: {
      type: String,
      enum: ["none", "pending", "processing", "ready", "failed", "unsupported"],
      default: "none",
      required: true,
    },

    availableForRag: { type: Boolean, default: false, required: true },
    activeIndexVersion: { type: String, default: null },
    activeTotalChunks: { type: Number, default: 0 },
    activeStorageKey: { type: String, default: null },
    verifiedAt: { type: Date, default: null },

    pendingIndexVersion: { type: String, default: null },
    versionSequence: { type: Number, default: 0 },

    ingestionAttempts: { type: Number, default: 0 },
    ingestionMaxAttempts: { type: Number, default: 5 },
    ingestionNextRetryAt: { type: Date, default: null },
    ingestionLockedAt: { type: Date, default: null },
    ingestionLockToken: { type: String, default: null },
    lastIngestionError: { type: String, default: null },

    isDeleted: { type: Boolean, default: false, required: true },
    deletedAt: { type: Date, default: null },

    cleanupStatus: {
      type: String,
      enum: ["none", "pending", "processing", "completed", "failed"],
      default: "none",
      required: true,
    },
    cleanupAttempts: { type: Number, default: 0 },
    cleanupNextRetryAt: { type: Date, default: null },
    cleanupLockedAt: { type: Date, default: null },
    cleanupLockToken: { type: String, default: null },
    lastCleanupError: { type: String, default: null },
    cleanedAt: { type: Date, default: null },
  },
  {
    collection: "materialaiindexes",
    timestamps: true,
    autoCreate: true,
    autoIndex: true,
  }
);

materialAiIndexSchema.index({ materialId: 1 }, { unique: true, name: "uniq_ai_material_id" });
materialAiIndexSchema.index(
  { courseId: 1, availableForRag: 1, isDeleted: 1, ingestionStatus: 1 },
  { name: "by_course_rag_active" }
);
materialAiIndexSchema.index(
  { ingestionStatus: 1, isDeleted: 1, cleanupStatus: 1, ingestionNextRetryAt: 1 },
  { name: "by_ai_ingestion_queue" }
);
materialAiIndexSchema.index(
  { cleanupStatus: 1, cleanupNextRetryAt: 1 },
  { name: "by_ai_cleanup_queue" }
);

const MaterialAiIndex = mongoose.model("MaterialAiIndex", materialAiIndexSchema);
export default MaterialAiIndex;
