// Live End-to-End Verification against REAL Qdrant (lms_course_chunks_v1),
// REAL Python FastAPI AI Service (BGE-M3 + Hybrid/Advanced RAG + Gemini Structured Output),
// and an isolated MongoMemoryReplSet (never modifying production MongoDB).
// Strictly preserves existing Qdrant vectors, including all 1,579 PecinovskyOOP.pdf chunks.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import { credentialDigest } from "../config/auth.js";
import AuthSession from "../models/AuthSession.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import LearningMaterial from "../models/LearningMaterial.js";
import MaterialAiIndex from "../models/MaterialAiIndex.js";
import Quiz from "../models/Quiz.js";
import QuizAttempt from "../models/QuizAttempt.js";
import User from "../models/User.js";
import { migrateAuth } from "./migrateAuth.js";
import { removeStoredMaterial } from "../utils/materialStorage.js";
import {
  ensureAiIndexStorage,
  startAiSyncWorker,
  stopAiSyncWorker,
} from "../services/aiSyncWorker.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../..");
const aiServiceDir = path.join(repoRoot, "ai-service");
const pythonExe = path.join(aiServiceDir, ".venv", "Scripts", "python.exe");

const QDRANT_URL = process.env.QDRANT_URL || "http://127.0.0.1:6333";
const COLLECTION_NAME = "lms_course_chunks_v1";
const AI_PORT = 8013;
const AI_BASE_URL = `http://127.0.0.1:${AI_PORT}`;
const INTERNAL_KEY = "live-quiz-e2e-internal-key";
const JWT_SECRET = "live-quiz-e2e-jwt-secret-minimum-32-characters";

async function qdrantTotalPoints() {
  const res = await fetch(`${QDRANT_URL}/collections/${COLLECTION_NAME}`);
  assert.equal(res.status, 200);
  const json = await res.json();
  return json.result.points_count;
}

async function qdrantScopedCount(courseId, materialId, indexVersion = null) {
  const must = [
    { key: "course_id", match: { value: String(courseId) } },
    { key: "material_id", match: { value: String(materialId) } },
  ];
  if (indexVersion) {
    if (indexVersion === "v1") {
      must.push({
        should: [
          { key: "index_version", match: { value: "v1" } },
          { is_empty: { key: "index_version" } },
        ],
      });
    } else {
      must.push({ key: "index_version", match: { value: String(indexVersion) } });
    }
  }
  const res = await fetch(`${QDRANT_URL}/collections/${COLLECTION_NAME}/points/count`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filter: { must }, exact: true }),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  return json.result.count;
}

async function generateTestPdf(tempDir) {
  const pdfPath = path.join(tempDir, "distributed_consensus_notes.pdf");
  const script = `
import fitz, sys
doc = fitz.open()
pages = [
    "Chapter 1: Distributed Consensus Foundations\\n\\nIn distributed systems, consensus protocols allow a cluster of nodes to agree on a single value even when some nodes fail or messages are delayed. Fault tolerance distinguishes between crash-stop failures and Byzantine failures. A crash-stop node simply halts without sending corrupted messages, whereas a Byzantine node may send arbitrary or conflicting information to different peers.",
    "Chapter 2: The Raft Consensus Algorithm\\n\\nRaft decomposes consensus into three subproblems: leader election, log replication, and safety. Every server in a Raft cluster is in one of three states: Leader, Follower, or Candidate. Time is divided into monotonically increasing terms, each beginning with an election. A candidate becomes leader when it receives votes from a majority quorum of servers in the cluster.",
    "Chapter 3: Log Replication and Commitment\\n\\nClients send all write commands to the Raft leader. The leader appends each command as a new entry in its local log and replicates it to followers using AppendEntries RPCs. Once a majority of servers have safely written the entry to their logs, the leader commits the entry and applies it to its state machine. Heartbeat messages prevent election timeouts from triggering unnecessary elections."
]
for content in pages:
    page = doc.new_page()
    page.insert_textbox(fitz.Rect(72, 72, 540, 720), content, fontsize=11)
doc.save(sys.argv[1])
doc.close()
`;
  await new Promise((resolve, reject) => {
    const child = spawn(pythonExe, ["-c", script, pdfPath], { cwd: aiServiceDir });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`PDF generation failed (${code}): ${stderr}`));
    });
  });
  return pdfPath;
}

async function startRealAiService() {
  const child = spawn(
    pythonExe,
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(AI_PORT)],
    {
      cwd: aiServiceDir,
      env: {
        ...process.env,
        AI_INTERNAL_API_KEY: INTERNAL_KEY,
        QDRANT_URL,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  let logs = "";
  child.stdout.on("data", (d) => {
    logs += d.toString();
  });
  child.stderr.on("data", (d) => {
    logs += d.toString();
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${AI_BASE_URL}/health`);
      if (res.ok) return { child, getLogs: () => logs };
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`Python AI Service did not start in time. Logs:\n${logs}`);
}

async function waitForIndexReady(materialId, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const doc = await MaterialAiIndex.findOne({ materialId }).lean();
    if (doc?.ingestionStatus === "ready" && doc.availableForRag) return doc;
    if (doc?.ingestionStatus === "failed") {
      throw new Error(`Ingestion failed: ${doc.lastIngestionError}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Timed out waiting for material indexing to complete");
}

async function waitForCleanupDone(materialId, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const doc = await MaterialAiIndex.findOne({ materialId }).lean();
    if (doc?.cleanupStatus === "completed") return doc;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Timed out waiting for vector cleanup to complete");
}

async function issueToken(user) {
  const session = await AuthSession.create({
    userId: user._id,
    credentialDigest: credentialDigest(user.passwordHash),
    expiresAt: new Date(Date.now() + 3600_000),
  });
  return jwt.sign({ sub: String(user._id), sid: String(session._id) }, JWT_SECRET, {
    algorithm: "HS256",
    issuer: "university-lms",
    audience: "university-lms",
    expiresIn: "1h",
  });
}

async function main() {
  const initialTotalPoints = await qdrantTotalPoints();
  const initialPecinovskyCount = await qdrantScopedCount(
    "dev-oop-course",
    "dev-pecinovsky-oop-pdf",
    "v1"
  );
  console.log(
    `[INIT] Qdrant total points=${initialTotalPoints}, PecinovskyOOP.pdf chunks=${initialPecinovskyCount}`
  );
  assert.equal(initialPecinovskyCount, 1579, "Expected 1,579 preserved PecinovskyOOP.pdf chunks");

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "lms-quiz-live-"));
  const aiProc = await startRealAiService();
  let replSet;
  let uploadedMaterialId = null;
  let testCourseId = null;

  try {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.AI_SERVICE_URL = AI_BASE_URL;
    process.env.AI_INTERNAL_API_KEY = INTERNAL_KEY;
    process.env.AI_QUIZ_TIMEOUT_MS = "180000";
    process.env.AI_RAG_TIMEOUT_MS = "120000";

    const { app } = await import("../server.js");

    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      binary: { downloadDir: path.resolve(".cache/mongodb-binaries") },
    });
    await mongoose.connect(replSet.getUri(), { dbName: "live_quiz_e2e" });
    for (const model of [User, Course, Enrollment, LearningMaterial, MaterialAiIndex, Quiz, QuizAttempt]) {
      await model.createCollection();
      await model.createIndexes();
    }
    await migrateAuth();
    await ensureAiIndexStorage();
    startAiSyncWorker({ intervalMs: 500 });

    const passwordHash = await bcrypt.hash("LiveQuiz2026!", 10);
    const instructor = await User.create({
      email: "inst.livequiz@lms-test.edu",
      fullName: "Dr. Leslie Lamport",
      role: "Instructor",
      isActive: true,
      passwordHash,
    });
    const student = await User.create({
      email: "student.livequiz@lms-test.edu",
      fullName: "Student Tester",
      role: "Student",
      isActive: true,
      passwordHash,
    });

    const course = await Course.create({
      courseCode: "DS501-TEST",
      courseName: "Distributed Systems Live E2E",
      description: "Temporary isolated test course",
      instructorId: instructor._id,
      isActive: true,
    });
    testCourseId = String(course._id);
    await Enrollment.create({ courseId: course._id, studentId: student._id });

    const instToken = await issueToken(instructor);
    const studToken = await issueToken(student);

    // 1. Upload real PDF -> wait for real BGE-M3 ingestion into Qdrant
    const pdfPath = await generateTestPdf(tempDir);
    const uploadRes = await request(app)
      .post(`/api/instructor/courses/${course._id}/materials`)
      .set("Authorization", `Bearer ${instToken}`)
      .set("X-LMS-Request", "1")
      .field("title", "Raft Consensus Lecture Notes")
      .field("type", "LectureNote")
      .attach("file", pdfPath);
    assert.equal(uploadRes.status, 201, `Upload failed: ${uploadRes.text}`);
    uploadedMaterialId = uploadRes.body.data._id;

    const readyIndex = await waitForIndexReady(uploadedMaterialId);
    console.log(
      `[INGEST] Indexed material=${uploadedMaterialId} version=${readyIndex.activeIndexVersion} chunks=${readyIndex.activeTotalChunks}`
    );

    // 2. List eligible quiz materials
    const matListRes = await request(app)
      .get(`/api/instructor/courses/${course._id}/quiz/materials`)
      .set("Authorization", `Bearer ${instToken}`);
    assert.equal(matListRes.status, 200);
    assert.equal(matListRes.body.data.eligibleMaterials.length, 1);

    // 3. Live Gemini Quiz Generation — Mode A (No topic -> representative coverage, English, Mixed)
    const genRepRes = await request(app)
      .post(`/api/instructor/courses/${course._id}/quiz/generate`)
      .set("Authorization", `Bearer ${instToken}`)
      .set("X-LMS-Request", "1")
      .send({
        materialIds: [uploadedMaterialId],
        numQuestions: 3,
        difficulty: "mixed",
        language: "en",
      });
    assert.equal(genRepRes.status, 200, `Representative gen failed: ${genRepRes.text}`);
    assert.ok(["generated", "partial"].includes(genRepRes.body.data.status));
    assert.equal(genRepRes.body.data.retrievalMode, "representative_coverage");
    assert.ok(genRepRes.body.data.questions.length >= 1);
    console.log(
      `[GEN-EN-REP] status=${genRepRes.body.data.status} count=${genRepRes.body.data.questions.length} strategy=${genRepRes.body.data.retrievalStrategy}`
    );

    // 4. Live Gemini Quiz Generation — Mode B (With topic -> Advanced RAG retrieval, Vietnamese, Medium)
    const genTopicRes = await request(app)
      .post(`/api/instructor/courses/${course._id}/quiz/generate`)
      .set("Authorization", `Bearer ${instToken}`)
      .set("X-LMS-Request", "1")
      .send({
        materialIds: [uploadedMaterialId],
        numQuestions: 2,
        difficulty: "medium",
        topic: "Raft leader election and log replication",
        language: "vi",
      });
    assert.equal(genTopicRes.status, 200, `Topic gen failed: ${genTopicRes.text}`);
    assert.ok(["generated", "partial"].includes(genTopicRes.body.data.status));
    assert.equal(genTopicRes.body.data.retrievalMode, "topic_rag");
    assert.ok(genTopicRes.body.data.questions.length >= 1);
    console.log(
      `[GEN-VI-TOPIC] status=${genTopicRes.body.data.status} count=${genTopicRes.body.data.questions.length} strategy=${genTopicRes.body.data.retrievalStrategy}`
    );

    // 5. Save generated quiz via existing quiz creation endpoint
    const draftQuestions = genRepRes.body.data.questions;
    const now = new Date();
    const createQuizRes = await request(app)
      .post(`/api/instructor/courses/${course._id}/quizzes`)
      .set("Authorization", `Bearer ${instToken}`)
      .set("X-LMS-Request", "1")
      .send({
        title: "Live AI Raft Consensus Quiz",
        description: "Generated from real Gemini & Qdrant pipeline",
        startTime: new Date(now.getTime() - 60_000).toISOString(),
        endTime: new Date(now.getTime() + 3600_000).toISOString(),
        timeLimit: 15,
        questions: draftQuestions.map((q, idx) => ({
          id: `live-q-${idx + 1}`,
          type: "single_choice",
          prompt: q.prompt,
          points: q.points,
          options: q.options,
          correctOptionId: q.correctOptionId,
          explanation: q.explanation,
        })),
      });
    assert.equal(createQuizRes.status, 201, `Quiz save failed: ${createQuizRes.text}`);
    const savedQuizId = createQuizRes.body.data._id;

    // 6. Student takes quiz & verifies auto-grading + no pre-submit leakage
    const startRes = await request(app)
      .post(`/api/student/quizzes/${savedQuizId}/start`)
      .set("Authorization", `Bearer ${studToken}`)
      .set("X-LMS-Request", "1");
    assert.equal(startRes.status, 201);
    assert.equal(startRes.body.data.questions[0].correctOptionId, undefined);
    assert.equal(startRes.body.data.questions[0].explanation, undefined);

    const submitRes = await request(app)
      .post(`/api/student/quizzes/${savedQuizId}/submit`)
      .set("Authorization", `Bearer ${studToken}`)
      .set("X-LMS-Request", "1")
      .send({
        answers: draftQuestions.map((q, idx) => ({
          questionId: `live-q-${idx + 1}`,
          selectedOptionId: q.correctOptionId,
        })),
      });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.body.data.percentage, 100);
    console.log(
      `[GRADE] Student scored ${submitRes.body.data.score}/${submitRes.body.data.maxScore} (${submitRes.body.data.percentage}%)`
    );

    // 7. Student RAG regression check on the same live uploaded PDF
    const ragRes = await request(app)
      .post(`/api/student/courses/${course._id}/assistant/ask`)
      .set("Authorization", `Bearer ${studToken}`)
      .set("X-LMS-Request", "1")
      .send({ question: "What are the three server states in Raft?" });
    assert.equal(ragRes.status, 200, `Student RAG failed: ${ragRes.text}`);
    assert.equal(ragRes.body.data.status, "answered");
    assert.ok(ragRes.body.data.citations.length >= 1);
    console.log(`[RAG-REGRESSION] status=${ragRes.body.data.status} citations=${ragRes.body.data.citations.length}`);

    // 8. Read-only live test on existing 1,579-chunk PecinovskyOOP.pdf (representative stratified coverage!)
    const pecinovskyRes = await fetch(`${AI_BASE_URL}/internal/quiz/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-API-Key": INTERNAL_KEY,
      },
      body: JSON.stringify({
        course_id: "dev-oop-course",
        active_versions: [
          {
            material_id: "dev-pecinovsky-oop-pdf",
            index_version: "v1",
            total_chunks: 1579,
          },
        ],
        selected_material_ids: ["dev-pecinovsky-oop-pdf"],
        num_questions: 3,
        difficulty: "mixed",
        topic: null,
        language: "en",
      }),
    });
    assert.equal(pecinovskyRes.status, 200, `PecinovskyOOP quiz gen failed: ${pecinovskyRes.status}`);
    const pecJson = await pecinovskyRes.json();
    assert.ok(["generated", "partial"].includes(pecJson.status));
    assert.equal(pecJson.retrieval_mode, "representative_coverage");
    assert.ok(pecJson.questions.length >= 1);
    const citedPages = pecJson.citations.flatMap((c) => c.source_spans.map((s) => s.locator_number));
    console.log(
      `[PECINOVSKY-READONLY] status=${pecJson.status} count=${pecJson.questions.length} cited_pages=${JSON.stringify(citedPages)}`
    );

    // 9. Delete test material and verify Qdrant vector cleanup
    const delRes = await request(app)
      .delete(`/api/instructor/materials/${uploadedMaterialId}`)
      .set("Authorization", `Bearer ${instToken}`)
      .set("X-LMS-Request", "1");
    assert.equal(delRes.status, 204);
    await waitForCleanupDone(uploadedMaterialId);

    const remainingTestPoints = await qdrantScopedCount(testCourseId, uploadedMaterialId);
    assert.equal(remainingTestPoints, 0, "All test material vectors must be deleted from Qdrant");

    // 10. Strict data protection check
    const finalTotalPoints = await qdrantTotalPoints();
    const finalPecinovskyCount = await qdrantScopedCount(
      "dev-oop-course",
      "dev-pecinovsky-oop-pdf",
      "v1"
    );
    assert.equal(finalPecinovskyCount, 1579, "PecinovskyOOP.pdf 1,579 chunks MUST remain intact");
    assert.equal(finalTotalPoints, initialTotalPoints, "Qdrant total points must match initial baseline");
    console.log(
      `[PROTECT] Verified Qdrant baseline intact: total=${finalTotalPoints}, PecinovskyOOP=${finalPecinovskyCount}`
    );
  } finally {
    await stopAiSyncWorker();
    try {
      const mats = await LearningMaterial.find({}).select("+storageKey").lean();
      await Promise.all(mats.map((m) => removeStoredMaterial(m.storageKey).catch(() => {})));
    } catch {
      // ignore
    }
    if (uploadedMaterialId && testCourseId) {
      await fetch(`${AI_BASE_URL}/internal/materials/${testCourseId}/${uploadedMaterialId}`, {
        method: "DELETE",
        headers: { "X-Internal-API-Key": INTERNAL_KEY },
      }).catch(() => {});
    }
    aiProc.child.kill();
    await mongoose.disconnect().catch(() => {});
    if (replSet) await replSet.stop();
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("LIVE QUIZ E2E FAILED:", err);
  process.exit(1);
});
