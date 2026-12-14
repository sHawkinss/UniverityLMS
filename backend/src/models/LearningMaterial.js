import mongoose from "mongoose";

const { Schema } = mongoose;

const learningMaterialSchema = new Schema(
  {
    courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true },
    title: { type: String, required: true, trim: true },
    description: String,
    type: { type: String, enum: ["LectureNote", "Video", "Attachment"], required: true },
    fileUrl: { type: String, default: null },
    fileName: { type: String, default: null },
    fileSize: { type: Number, default: null },
    storageKey: { type: String, select: false },
    aiStatus: {
      type: String,
      enum: ["none", "pending", "processing", "ready", "failed", "unsupported"],
      select: false,
    },
    aiIndexVersion: { type: String, select: false },
    aiTotalChunks: { type: Number, select: false },
    aiAvailableForRag: { type: Boolean, select: false },
    uploadedAt: { type: Date, default: Date.now },
  },
  { collection: "learningmaterials", autoCreate: false, autoIndex: false }
);

learningMaterialSchema.index({ courseId: 1, uploadedAt: -1 }, { name: "by_course_recent" });

const LearningMaterial = mongoose.model("LearningMaterial", learningMaterialSchema);
export default LearningMaterial;
