/** Loopback-only storage and scanner transport for synthetic browser fixtures. */
import { createHash, randomUUID } from "node:crypto";

const bucket = "msrc-research-final-materials";
const participantOrigin = "http://127.0.0.1:3216";
const uploadPrefix = `/storage/v1/object/upload/sign/${bucket}/`;
const signedReadPrefix = `/storage/v1/object/sign/${bucket}/`;
const readPrefixes = ["authenticated/", ""].map((authority) => `/storage/v1/object/${authority}${bucket}/`);
const objects = new Map();
const uploadTokens = new Map();
const readTokens = new Map();
const testKeys = new Set(["sb_secret_staff_mock_only", "sb_secret_participant_mock_only"]);
const testLimit = 1024 * 1024;

export function syntheticStoredMaterial(path) {
  return objects.get(path);
}

export function seedSyntheticMaterial(path, bytes, contentType) {
  if (objects.has(path) || bytes.length < 1 || bytes.length > testLimit) throw new Error("Invalid synthetic storage seed");
  objects.set(path, { bytes, contentType });
}

async function readBytes(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > testLimit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function scannerVerdict(bytes) {
  if (bytes.includes("MSRC_SYNTHETIC_SCAN_FAILURE")) return null;
  return bytes.includes("MSRC_SYNTHETIC_SCAN_BLOCKED") ? "infected" : "clean";
}

function signedPath(url, prefix, token) {
  return `${prefix.slice("/storage/v1".length)}${url.pathname.slice(prefix.length)}?token=${token}`;
}

function sendObject(response, object) {
  response.writeHead(200, { "content-type": object.contentType, "content-length": object.bytes.length, "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
  response.end(object.bytes);
}

export async function handleMaterialsTransport(url, request, response, send) {
  const path = url.pathname;
  const method = request.method;
  const reply = (body, status) => { send(response, body, status); return true; };
  const service = testKeys.has(request.headers.apikey);
  if (path === "/__synthetic/material-scan") {
    if (method !== "POST" || request.headers.authorization !== `Bearer ${"m".repeat(64)}`) return reply({}, 403);
    const bytes = await readBytes(request);
    if (!bytes?.length) return reply({}, 400);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== request.headers["x-content-sha256"]) return reply({}, 400);
    const verdict = scannerVerdict(bytes);
    return verdict ? reply({ verdict, sha256 }, 200) : reply({}, 503);
  }

  if (path.startsWith(uploadPrefix)) {
    const objectPath = path.slice(uploadPrefix.length);
    if (method === "POST" && service) {
      await readBytes(request);
      const token = randomUUID();
      uploadTokens.set(token, objectPath);
      return reply({ url: signedPath(url, uploadPrefix, token) }, 200);
    }
    const origin = request.headers.origin;
    if (origin !== participantOrigin) return reply({}, 403);
    response.setHeader("Access-Control-Allow-Origin", participantOrigin);
    if (method === "OPTIONS") {
      response.writeHead(204, { "Access-Control-Allow-Methods": "PUT, OPTIONS", "Access-Control-Allow-Headers": "Cache-Control, Content-Type, X-Upsert" }).end();
      return true;
    }
    const token = url.searchParams.get("token");
    if (method !== "PUT" || uploadTokens.get(token) !== objectPath || request.headers["x-upsert"] !== "false") return reply({}, 403);
    const bytes = await readBytes(request);
    if (!bytes?.length) return reply({}, 413);
    if (objects.has(objectPath)) return reply({ statusCode: "400", error: "Duplicate", message: "Asset Already Exists" }, 400);
    if (bytes.includes("MSRC_SYNTHETIC_TRANSFER_FAILURE")) return reply({}, 502);
    uploadTokens.delete(token);
    objects.set(objectPath, { bytes, contentType: request.headers["content-type"] ?? "application/octet-stream" });
    return reply({ Key: `${bucket}/${objectPath}` }, 200);
  }

  if (path.startsWith(signedReadPrefix)) {
    const objectPath = path.slice(signedReadPrefix.length);
    const object = objects.get(objectPath);
    if (!object) return reply({}, 404);
    if (method === "POST" && service) {
      await readBytes(request);
      const token = randomUUID();
      readTokens.set(token, objectPath);
      return reply({ signedURL: signedPath(url, signedReadPrefix, token) }, 200);
    }
    if (method !== "GET" || readTokens.get(url.searchParams.get("token")) !== objectPath) return reply({}, 403);
    sendObject(response, object);
    return true;
  }

  const readPrefix = readPrefixes.find((prefix) => path.startsWith(prefix));
  if (!readPrefix) return false;
  if (method !== "GET" || !service) return reply({}, 403);
  const object = objects.get(path.slice(readPrefix.length));
  if (!object) return reply({}, 404);
  sendObject(response, object);
  return true;
}
