import { constants } from "node:fs";
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authError } from "../config/auth.js";
import { resolveSafeFilePath } from "./helpers.js";

// Uploaded materials are served only by the authorized Student/Instructor routes.
export const materialStorageDir = fileURLToPath(new URL("../../private-materials.local", import.meta.url));
export const MAX_MATERIAL_FILE_SIZE = 50 * 1024 * 1024;
const bundledMaterialsDir = fileURLToPath(new URL("../../seed-data/materials", import.meta.url));
const STORAGE_KEY_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-z0-9]+$/;
const legacyRoots = ["demo-assets", "uploads"].map((dir) => fileURLToPath(new URL(`../../${dir}`, import.meta.url)));

export async function ensureBundledMaterialsPresent() {
  let entries;
  try {
    entries = await readdir(bundledMaterialsDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }

  const materialEntries = entries.filter((entry) => entry.isFile() && STORAGE_KEY_PATTERN.test(entry.name));
  if (materialEntries.length === 0) return 0;

  await mkdir(materialStorageDir, { recursive: true });
  let restored = 0;
  for (const entry of materialEntries) {
    const src = path.join(bundledMaterialsDir, entry.name);
    const dst = path.join(materialStorageDir, entry.name);
    try {
      await copyFile(src, dst, constants.COPYFILE_EXCL);
      restored += 1;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }

  if (restored > 0) {
    console.log(`Restored ${restored} bundled material files to local storage.`);
  }
  return restored;
}

export function storedFilePath(key) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-z0-9]+$/.test(key)) {
    throw authError(400, "INVALID_MATERIAL_LOCATION", "Invalid file location format or access denied.");
  }
  return path.join(materialStorageDir, key);
}

export async function removeStoredMaterial(key) {
  if (key) await rm(storedFilePath(key), { force: true });
}

export function materialExternalUrl(value) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    return null;
  }
  return null;
}

export async function sendMaterialResource(material, res) {
  if (material.storageKey) {
    const filePath = storedFilePath(material.storageKey);
    const file = await stat(filePath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!file?.isFile()) throw authError(404, "MATERIAL_FILE_NOT_FOUND", "The requested file could not be found on the server.");
    return res.download(filePath, material.fileName, { headers: { "X-Content-Type-Options": "nosniff" } });
  }

  const fileUrl = material.fileUrl?.trim();
  if (!fileUrl) throw authError(404, "MATERIAL_FILE_NOT_FOUND", "No original file is attached to this learning material.");
  const externalUrl = materialExternalUrl(fileUrl);
  if (externalUrl) return res.redirect(externalUrl);

  const legacyFile = resolveSafeFilePath(fileUrl, legacyRoots);
  if (!legacyFile.isAllowed) throw authError(400, "INVALID_MATERIAL_LOCATION", "Invalid file location format or access denied.");
  if (!legacyFile.exists) throw authError(404, "MATERIAL_FILE_NOT_FOUND", "The requested file could not be found on the server.");
  return res.download(legacyFile.resolvedPath, { headers: { "X-Content-Type-Options": "nosniff" } });
}
