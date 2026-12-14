// Isolated AI Quiz Generator browser E2E server. Never connects to MONGO_URI or external services.
import http from "node:http";
import path from "node:path";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import User from "../models/User.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import LearningMaterial from "../models/LearningMaterial.js";
import MaterialAiIndex from "../models/MaterialAiIndex.js";
import Quiz from "../models/Quiz.js";
import QuizAttempt from "../models/QuizAttempt.js";
import { migrateAuth } from "./migrateAuth.js";
import { removeStoredMaterial } from "../utils/materialStorage.js";
import {
  ensureAiIndexStorage,
  startAiSyncWorker,
  stopAiSyncWorker,
} from "../services/aiSyncWorker.js";

const INTERNAL_KEY = "playwright-ai-quiz-internal-key";
const vectors = new Map();

const aiServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);

    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ status: "ok", service: "university-lms-ai" }));
    }

    if (req.headers["x-internal-api-key"] !== INTERNAL_KEY) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ detail: "Invalid internal API key" }));
    }

    if (req.method === "POST" && url.pathname === "/internal/ingestion") {
      const text = raw.toString("latin1");
      const field = (name) => text.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r\\n]+)`))?.[1] || "";
      const filename = text.match(/name="file"; filename="([^"]+)"/)?.[1] || "document.pdf";
      const ext = path.extname(filename).toLowerCase().replace(".", "") || "pdf";
      const courseId = field("course_id");
      const materialId = field("material_id");
      const indexVersion = field("index_version");

      const key = `${courseId}:${materialId}:${indexVersion}`;
      const entry = {
        course_id: courseId,
        material_id: materialId,
        index_version: indexVersion,
        source_name: filename,
        file_type: ext,
        total_units: 6,
        total_chunks: 12,
        stored_chunks: 12,
        execution_time: 0.06,
      };
      vectors.set(key, entry);
      res.writeHead(201, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(entry));
    }

    const verMatch = url.pathname.match(/^\/internal\/materials\/([^/]+)\/([^/]+)\/versions\/([^/]+)$/);
    if (verMatch && req.method === "GET") {
      const [, courseId, materialId, indexVersion] = verMatch.map(decodeURIComponent);
      const entry = vectors.get(`${courseId}:${materialId}:${indexVersion}`);
      const count = entry ? entry.stored_chunks : 0;
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          course_id: courseId,
          material_id: materialId,
          index_version: indexVersion,
          stored_chunks: count,
          has_points: count > 0,
        })
      );
    }

    const matMatch = url.pathname.match(/^\/internal\/materials\/([^/]+)\/([^/]+)$/);
    if (matMatch && req.method === "DELETE") {
      const [, courseId, materialId] = matMatch.map(decodeURIComponent);
      let deleted = 0;
      for (const [key, entry] of vectors.entries()) {
        if (entry.course_id === courseId && entry.material_id === materialId) {
          deleted += entry.stored_chunks;
          vectors.delete(key);
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          course_id: courseId,
          material_id: materialId,
          index_version: null,
          deleted_chunks: deleted,
        })
      );
    }

    if (req.method === "POST" && url.pathname === "/internal/rag/ask") {
      const body = JSON.parse(raw.toString("utf8"));
      const first = body.active_versions[0];
      const stored = vectors.get(`${body.course_id}:${first.material_id}:${first.index_version}`);

      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          status: "answered",
          answer: "Encapsulation protects object invariants by restricting direct state mutation. [S1]",
          reason: null,
          claims: [
            {
              text: "Encapsulation protects object invariants by restricting direct state mutation.",
              source_ids: ["S1"],
            },
          ],
          citations: [
            {
              source_id: "S1",
              point_id: "pt-rag-1",
              course_id: body.course_id,
              material_id: first.material_id,
              index_version: first.index_version,
              source_name: stored?.source_name || "oop_notes.pdf",
              file_type: stored?.file_type || "pdf",
              chunk_index: 2,
              source_spans: [{ locator_type: "page", locator_number: 4, start: 0, end: 110 }],
            },
          ],
          context_source_count: 1,
          retrieval_strategy: "advanced",
          metrics: {},
          generation: null,
        })
      );
    }

    if (req.method === "POST" && url.pathname === "/internal/quiz/generate") {
      const body = JSON.parse(raw.toString("utf8"));
      const first = body.active_versions[0];
      const stored = vectors.get(`${body.course_id}:${first.material_id}:${first.index_version}`);

      const c1 = {
        source_id: "S1",
        point_id: "pt-quiz-1",
        course_id: body.course_id,
        material_id: first.material_id,
        index_version: first.index_version,
        source_name: stored?.source_name || "oop_notes.pdf",
        file_type: stored?.file_type || "pdf",
        chunk_index: 1,
        source_spans: [{ locator_type: "page", locator_number: 5, start: 0, end: 180 }],
      };
      const c2 = {
        source_id: "S2",
        point_id: "pt-quiz-2",
        course_id: body.course_id,
        material_id: first.material_id,
        index_version: first.index_version,
        source_name: stored?.source_name || "oop_notes.pdf",
        file_type: stored?.file_type || "pdf",
        chunk_index: 6,
        source_spans: [{ locator_type: "page", locator_number: 12, start: 0, end: 210 }],
      };

      const bank = [
        {
          question: "Which OOP principle hides internal state behind controlled methods?",
          options: [
            { id: "A", text: "Encapsulation" },
            { id: "B", text: "Deadlock prevention" },
            { id: "C", text: "Paging" },
            { id: "D", text: "Fragmentation" },
          ],
          correct_option_id: "A",
          explanation: "Encapsulation restricts direct access to internal fields and exposes methods.",
          difficulty: "easy",
          source_ids: ["S1"],
          citations: [c1],
        },
        {
          question: "How does polymorphism dispatch overridden methods at runtime?",
          options: [
            { id: "A", text: "By deleting parent classes" },
            { id: "B", text: "Through dynamic method binding on the runtime object type" },
            { id: "C", text: "By rewriting disk sectors" },
            { id: "D", text: "By disabling type checking" },
          ],
          correct_option_id: "B",
          explanation: "Polymorphism selects the overridden method implementation based on the runtime type.",
          difficulty: "medium",
          source_ids: ["S2"],
          citations: [c2],
        },
        {
          question: "What does an abstract class provide to concrete subclasses?",
          options: [
            { id: "A", text: "Hardware interrupts" },
            { id: "B", text: "Shared structure and abstract method contracts" },
            { id: "C", text: "Static IP routes" },
            { id: "D", text: "File system partitions" },
          ],
          correct_option_id: "B",
          explanation: "Abstract classes define shared behavior and abstract methods that subclasses implement.",
          difficulty: "hard",
          source_ids: ["S2"],
          citations: [c2],
        },
      ];

      const selected = bank.slice(0, Math.min(body.num_questions, bank.length));
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          status: selected.length === body.num_questions ? "generated" : "partial",
          requested_count: body.num_questions,
          generated_count: selected.length,
          questions: selected,
          citations: [c1, c2],
          reason: null,
          explanation: null,
          context_source_count: 2,
          retrieval_mode: body.topic ? "topic_rag" : "representative_coverage",
          retrieval_strategy: body.topic ? "advanced" : "stratified_coverage",
          metrics: {
            retrieval_time: 0.03,
            processing_time: 0.01,
            context_building_time: 0.01,
            generation_time: 0.25,
            validation_time: 0.01,
            total_time: 0.31,
            retrieved_count: 6,
            processed_count: 6,
            selected_context_count: 2,
            context_tokens: 420,
            context_budget: 4096,
            requested_question_count: body.num_questions,
            generated_question_count: selected.length,
            valid_question_count: selected.length,
            rejected_question_count: 0,
            duplicate_question_count: 0,
            batch_count: 1,
            retry_count: 0,
            citation_count: 2,
          },
          generation: {
            model: "gemini-test",
            model_version: "v1",
            finish_reason: "STOP",
            prompt_token_count: 500,
            output_token_count: 250,
            thinking_token_count: null,
            total_token_count: 750,
            execution_time: 0.25,
          },
        })
      );
    }

    res.writeHead(404);
    res.end();
  });
});

await new Promise((resolve) => aiServer.listen(0, "127.0.0.1", resolve));
const aiPort = aiServer.address().port;

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "ai-quiz-browser-test-secret-minimum-32-bytes";
process.env.CLIENT_ORIGIN = "http://127.0.0.1:4176";
process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;
process.env.AI_INTERNAL_API_KEY = INTERNAL_KEY;

const { app } = await import("../server.js");

const database = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  binary: { downloadDir: path.resolve(".cache/mongodb-binaries") },
});

await mongoose.connect(database.getUri(), { dbName: "ai_quiz_browser_test" });
for (const model of [User, Course, Enrollment, LearningMaterial, MaterialAiIndex, Quiz, QuizAttempt]) {
  await model.createCollection();
  await model.createIndexes();
}
await migrateAuth();
await ensureAiIndexStorage();
startAiSyncWorker({ intervalMs: 200 });

const passwordHash = await bcrypt.hash("QuizBrowser2026!", 10);
const [instructor, student] = await User.create([
  { email: "inst.quiz@lms-e2e.test", fullName: "Dr. Alan Kay", role: "Instructor", isActive: true, passwordHash },
  { email: "student.quiz@lms-e2e.test", fullName: "Grace Student", role: "Student", isActive: true, passwordHash },
]);

const course = await Course.create({
  courseCode: "OOP-401",
  courseName: "Object-Oriented Design",
  description: "Encapsulation, polymorphism, and clean class hierarchies.",
  instructorId: instructor._id,
  isActive: true,
});

await Enrollment.create({ courseId: course._id, studentId: student._id });

const server = app.listen(5104, "127.0.0.1", () => {
  console.log("Isolated AI Quiz E2E API ready on 5104");
});

async function stop() {
  await stopAiSyncWorker();
  try {
    const materials = await LearningMaterial.find({}).select("+storageKey").lean();
    await Promise.all(materials.map((m) => removeStoredMaterial(m.storageKey).catch(() => {})));
  } catch {
    // ignore cleanup errors
  }
  server.closeAllConnections?.();
  aiServer.closeAllConnections?.();
  server.close();
  aiServer.close();
  await mongoose.disconnect();
  await database.stop();
  process.exit(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
