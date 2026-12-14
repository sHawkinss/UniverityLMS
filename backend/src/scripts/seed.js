import 'dotenv/config';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EJSON } from 'bson';
import mongoose from 'mongoose';
import { materialStorageDir, storedFilePath } from '../utils/materialStorage.js';
import { migrateAuth } from './migrateAuth.js';

const SEED_DIR = fileURLToPath(new URL('../../seed-data', import.meta.url));
const MATERIAL_SEED_DIR = path.join(SEED_DIR, 'materials');

async function restoreMaterialFiles(materials) {
  const attachments = new Map();
  for (const { storageKey, fileSize } of materials) {
    if (!storageKey) continue;
    const destination = storedFilePath(storageKey);
    const source = path.join(MATERIAL_SEED_DIR, storageKey);
    const info = await fs.stat(source);
    if (!info.isFile() || info.size === 0 || (fileSize != null && fileSize !== info.size)) {
      throw new Error(`Invalid bundled material: ${storageKey}`);
    }
    attachments.set(destination, source);
  }

  if (attachments.size === 0) return;
  await fs.mkdir(materialStorageDir, { recursive: true });
  for (const [destination, source] of attachments) {
    try {
      await fs.copyFile(source, destination, constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const [bundled, existing] = await Promise.all([fs.readFile(source), fs.readFile(destination)]);
      if (!bundled.equals(existing)) {
        throw new Error(`An existing upload differs from the bundled material: ${path.basename(destination)}`);
      }
    }
  }
  console.log(`Restored ${attachments.size} bundled learning material files.`);
}

async function runSeed() {
  const files = (await fs.readdir(SEED_DIR)).filter((file) => file.endsWith('.json')).sort();
  if (files.length === 0) {
    console.log('No JSON files found in seed-data.');
    return;
  }

  const fixtures = new Map();
  for (const file of files) {
    const collectionName = path.basename(file, '.json').replace(/^UniversityLMS\./, '');
    const docs = EJSON.parse(await fs.readFile(path.join(SEED_DIR, file), 'utf8'));
    if (!Array.isArray(docs)) throw new Error(`Expected an array of documents in ${file}`);
    fixtures.set(collectionName, docs);
  }

  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
  const dbName = process.env.MONGO_DB_NAME || 'UniversityLMS';
  try {
    await mongoose.connect(uri, { dbName });
    await restoreMaterialFiles(fixtures.get('learningmaterials') ?? []);
    for (const [collectionName, docs] of fixtures) {
      if (docs.length === 0) continue;
      const collection = mongoose.connection.db.collection(collectionName);
      await collection.deleteMany({});
      await collection.insertMany(docs);
      console.log(`Seeded ${docs.length} documents into "${collectionName}"`);
    }

    await migrateAuth();
    console.log('Database seeding completed successfully.');
  } finally {
    await mongoose.disconnect();
  }
}

runSeed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
