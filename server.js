import { createServer } from "node:http";
import { parse } from "node:url";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import next from "next";

const port = parseInt(process.env.PORT || "3000", 10);
const hostname = process.env.HOST || process.env.HOSTNAME || "127.0.0.1";
const app = next({ dev: false, hostname, port });
const handle = app.getRequestHandler();

// Files that admins upload after the app has started are not known to Next's
// static server until the next restart, so serve /uploads/* straight from disk.
const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");
const TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

async function serveUpload(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname.slice("/uploads/".length));
  } catch {
    return false;
  }
  const file = path.normalize(path.join(UPLOAD_DIR, rel));
  if (!file.startsWith(UPLOAD_DIR + path.sep)) return false; // no path traversal
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return false;
  let info;
  try {
    info = await stat(file);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": info.size,
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    ...(type === "image/svg+xml"
      ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" }
      : {}),
  });
  if (req.method === "HEAD") {
    res.end();
  } else {
    createReadStream(file).pipe(res);
  }
  return true;
}

app
  .prepare()
  .then(() => {
    createServer(async (req, res) => {
      const parsedUrl = parse(req.url, true);
      const { pathname } = parsedUrl;
      if (
        (req.method === "GET" || req.method === "HEAD") &&
        pathname &&
        pathname.startsWith("/uploads/")
      ) {
        try {
          if (await serveUpload(req, res, pathname)) return;
        } catch {
          // fall through to Next
        }
      }
      handle(req, res, parsedUrl);
    }).listen(port, hostname, () => {
      console.log(`Agmoo ready on ${hostname}:${port}`);
    });
  })
  .catch((error) => {
    console.error("Failed to start Agmoo server::", error);
    process.exit(1);
  });