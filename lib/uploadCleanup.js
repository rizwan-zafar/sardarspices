import { unlink } from "fs/promises";
import path from "path";
import { parseProductImages } from "@/lib/product";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");

/** Basename of a managed upload, or null when the value must not be deleted. */
export function managedUploadBasename(stored) {
  if (typeof stored !== "string") return null;
  const trimmed = stored.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return null;

  const withoutQuery = trimmed.split("?")[0].split("#")[0];
  const marker = "/uploads/";
  const idx = withoutQuery.lastIndexOf(marker);
  if (idx === -1) return null;

  let segment = withoutQuery.slice(idx + marker.length);
  if (!segment) return null;
  try {
    segment = decodeURIComponent(segment);
  } catch {
    return null;
  }
  if (!segment || segment.includes("/") || segment.includes("\\") || segment.includes("..")) {
    return null;
  }

  const base = path.basename(segment);
  if (!base || base !== segment || base === "." || base === "..") return null;
  return base;
}

function normalizeUploadList(value) {
  if (value == null || value === "") return [];
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string" && item.trim());
  }
  if (Buffer.isBuffer(value)) value = value.toString("utf8");
  if (typeof value !== "string") return [];

  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    return parseProductImages(trimmed).filter((item) => typeof item === "string" && item.trim());
  }
  return [trimmed];
}

/** URLs present in `before` and absent from `after`. */
export function collectRemovedUploadPaths(before, after) {
  const afterSet = new Set(normalizeUploadList(after));
  const removed = [];
  const seen = new Set();
  for (const url of normalizeUploadList(before)) {
    if (afterSet.has(url) || seen.has(url)) continue;
    seen.add(url);
    removed.push(url);
  }
  return removed;
}

function resolvedUploadFile(storedPath) {
  const base = managedUploadBasename(storedPath);
  if (!base) return null;
  const root = path.resolve(UPLOAD_DIR);
  const file = path.resolve(root, base);
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return file;
}

/** Unlink a managed upload. Missing files and other errors do not throw. */
export async function deleteManagedUploadFile(storedPath) {
  const file = resolvedUploadFile(storedPath);
  if (!file) return;
  try {
    await unlink(file);
  } catch (error) {
    if (error && error.code === "ENOENT") return;
    console.error("Failed to delete upload", storedPath, error);
  }
}

async function uploadStillReferenced(prisma, stored, ignore) {
  const categoryWhere = { image: stored };
  if (ignore.categoryId != null) {
    categoryWhere.id = { not: ignore.categoryId };
  }
  const category = await prisma.category.findFirst({
    where: categoryWhere,
    select: { id: true },
  });
  if (category) return true;

  const productWhere = { images: { contains: JSON.stringify(stored) } };
  if (ignore.productId != null) {
    productWhere.id = { not: ignore.productId };
  }
  const product = await prisma.product.findFirst({
    where: productWhere,
    select: { id: true },
  });
  return Boolean(product);
}

/**
 * Delete managed uploads that no other product or category still stores.
 * `ignore.productId` / `ignore.categoryId` skip the record being updated or deleted.
 * Failures are logged and never thrown.
 */
export async function releaseUploadPaths(prisma, paths, ignore = {}) {
  try {
    const unique = [];
    const seen = new Set();
    for (const stored of Array.isArray(paths) ? paths : []) {
      if (typeof stored !== "string" || !stored || seen.has(stored)) continue;
      if (!managedUploadBasename(stored)) continue;
      seen.add(stored);
      unique.push(stored);
    }

    for (const stored of unique) {
      if (await uploadStillReferenced(prisma, stored, ignore)) continue;
      await deleteManagedUploadFile(stored);
    }
  } catch (error) {
    console.error("Failed to release uploads", error);
  }
}
