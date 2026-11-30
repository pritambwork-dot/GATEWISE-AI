export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey, x-gatewise-token",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

export function normalizePlate(raw?: string | null): string {
  if (!raw) return "";
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function normalizeCategory(raw?: string | null): string {
  const val = String(raw || "Visitor").trim().toLowerCase();
  const map: Record<string, string> = {
    faculty: "Faculty",
    student: "Student",
    staff: "Staff",
    contractor: "Contractor",
    visitor: "Visitor",
    vip: "VIP",
    delivery: "Delivery",
    "temporary staff": "Temporary Staff",
    temporary_staff: "Temporary Staff",
  };
  return map[val] || "Visitor";
}

export function normalizeVehicleType(raw?: string | null): string {
  const val = String(raw || "Car").trim().toLowerCase();
  if (val.includes("two") || val.includes("bike") || val.includes("scooter")) return "Two-Wheeler";
  if (val.includes("bus")) return "Bus";
  if (val.includes("comm") || val.includes("truck") || val.includes("van")) return "Commercial";
  if (val.includes("emerg") || val.includes("amb")) return "Emergency";
  return "Car";
}

export function normalizeQuality01(q?: unknown): number {
  const num = Number(q ?? 0.85);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const scaled = num > 1 ? num / 100 : num;
  return Math.max(0, Math.min(1, Number(scaled.toFixed(4))));
}

export function normalizeCaptureMethod(raw?: unknown): "UPLOAD" | "WEBCAM" | "MOBILE_GUARD" {
  const s = String(raw || "UPLOAD").toUpperCase();
  if (s === "WEBCAM") return "WEBCAM";
  if (s === "MOBILE_GUARD" || s === "CAMERA" || s === "GUARD_REQUEST") return "MOBILE_GUARD";
  return "UPLOAD";
}

export function normalizeGuardMode(raw?: unknown): "APPROVAL_REQUIRED" | "DIRECT_PERMISSION" {
  const s = String(raw || "APPROVAL_REQUIRED").toUpperCase();
  if (s === "DIRECT_PERMISSION" || s === "DIRECT_REGISTRATION") return "DIRECT_PERMISSION";
  return "APPROVAL_REQUIRED";
}

export function normalizeDirectPolicy(raw?: unknown): "ACTIVE_LIMITED" | "TEMPORARY_ONLY" | "PENDING_FINAL_REVIEW" {
  const s = String(raw || "ACTIVE_LIMITED").toUpperCase();
  if (s === "TEMPORARY_ONLY" || s === "TEMP_PASS") return "TEMPORARY_ONLY";
  if (s === "PENDING_FINAL_REVIEW") return "PENDING_FINAL_REVIEW";
  return "ACTIVE_LIMITED";
}

export function normalizeGuardDecision(raw?: unknown): "GRANT_ENTRY" | "DENY_ENTRY" | "RECORD_EXIT" | "ESCALATED" {
  const s = String(raw || "GRANT_ENTRY").toUpperCase();
  if (s === "DENY_ENTRY" || s === "REJECT" || s === "DENY") return "DENY_ENTRY";
  if (s === "RECORD_EXIT" || s === "EXIT") return "RECORD_EXIT";
  if (s === "ESCALATED" || s === "MANUAL_REVIEW") return "ESCALATED";
  return "GRANT_ENTRY";
}

export interface SessionPayload {
  user_id: string;
  employee_id: string;
  email: string;
  full_name: string;
  role: "SUPER_ADMIN" | "ADMIN" | "GUARD";
  gate_code?: string;
  gate_name?: string;
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signSessionToken(payload: SessionPayload, secret: string): Promise<string> {
  const headerB64 = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "GW" })));
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const data = `${headerB64}.${payloadB64}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(token: string, secret: string): Promise<SessionPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`),
    );
    if (!valid) return null;
    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const payload = JSON.parse(payloadJson) as SessionPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = Number(a[i]);
    const vb = Number(b[i]);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = Number(vec[i]);
    if (!Number.isFinite(v)) return [];
    normSq += v * v;
  }
  if (normSq < 1e-8) return [];
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => Number(v) * inv);
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Number(a[i]) - Number(b[i]);
    if (!Number.isFinite(d)) return Number.POSITIVE_INFINITY;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq);
}

export interface GalleryBiometricRow {
  id?: string;
  person_id: string;
  photo_id?: string | null;
  embedding_json: unknown;
  is_active?: boolean;
  persons?: Record<string, unknown> | null;
}

export interface FaceMatchResult {
  status: "MATCHED" | "LOW_CONFIDENCE" | "NOT_MATCHED";
  matchedPerson: Record<string, unknown> | null;
  matchedPersonId: string | null;
  matchedPhotoId: string | null;
  bestScore: number;
  secondBestScore: number | null;
  margin: number | null;
  euclideanDistance: number | null;
  confidencePct: number;
  reason: string | null;
}

export const FACE_MATCH_THRESHOLDS = {
  EMBEDDING_DIM: 128,
  MATCH_COSINE: 0.900, // 90.0% cosine similarity required for confirmed verification
  CANDIDATE_COSINE: 0.850, // 85.0% - 89.9% routes to manual guard review
  MIN_TOP2_MARGIN: 0.015, // Minimum cosine separation between #1 person and #2 person
};

export function matchFaceGallery(
  queryVector: number[],
  biometrics: GalleryBiometricRow[],
  thresholds = FACE_MATCH_THRESHOLDS,
): FaceMatchResult {
  const normQuery = l2Normalize(queryVector);
  if (normQuery.length !== thresholds.EMBEDDING_DIM) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: 0,
      secondBestScore: null,
      margin: null,
      euclideanDistance: null,
      confidencePct: 0,
      reason: "Invalid query embedding dimensions.",
    };
  }

  // Aggregate best score per immutable person_id so multiple photos of the same
  // individual reinforce that person rather than competing in Top-1 vs Top-2 margin.
  const bestByPerson = new Map<
    string,
    {
      personId: string;
      photoId: string | null;
      person: Record<string, unknown>;
      score: number;
      distance: number;
    }
  >();

  for (const bio of biometrics) {
    if (bio.is_active === false) continue;
    const personId = String(bio.person_id || "").trim();
    const person = bio.persons || null;
    if (!personId || !person) continue;
    // Integrity guard: ensure joined person record matches biometric.person_id
    if (person.id && String(person.id) !== personId) continue;

    const rawVec = Array.isArray(bio.embedding_json) ? (bio.embedding_json as number[]) : [];
    if (rawVec.length !== thresholds.EMBEDDING_DIM) continue;
    const normStored = l2Normalize(rawVec);
    if (normStored.length !== thresholds.EMBEDDING_DIM) continue;

    const score = cosineSimilarity(normQuery, normStored);
    const distance = euclideanDistance(normQuery, normStored);

    const existing = bestByPerson.get(personId);
    if (!existing || score > existing.score) {
      bestByPerson.set(personId, {
        personId,
        photoId: bio.photo_id ? String(bio.photo_id) : null,
        person,
        score,
        distance,
      });
    }
  }

  const ranked = Array.from(bestByPerson.values()).sort((a, b) => b.score - a.score);
  if (ranked.length === 0) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: 0,
      secondBestScore: null,
      margin: null,
      euclideanDistance: null,
      confidencePct: 0,
      reason: "No enrolled biometric templates in gallery.",
    };
  }

  const top1 = ranked[0];
  const top2 = ranked.length > 1 ? ranked[1] : null;
  const margin = top2 ? Number((top1.score - top2.score).toFixed(6)) : null;
  const confidencePct = Math.round(Math.max(0, Math.min(1, top1.score)) * 1000) / 10;

  if (top1.score < thresholds.CANDIDATE_COSINE) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: top1.score,
      secondBestScore: top2 ? top2.score : null,
      margin,
      euclideanDistance: Number(top1.distance.toFixed(4)),
      confidencePct,
      reason: "Scanned face does not meet minimum similarity threshold for any enrolled identity.",
    };
  }

  const hasClearMargin = margin === null || margin >= thresholds.MIN_TOP2_MARGIN;
  if (top1.score >= thresholds.MATCH_COSINE && hasClearMargin) {
    return {
      status: "MATCHED",
      matchedPerson: top1.person,
      matchedPersonId: top1.personId,
      matchedPhotoId: top1.photoId,
      bestScore: top1.score,
      secondBestScore: top2 ? top2.score : null,
      margin,
      euclideanDistance: Number(top1.distance.toFixed(4)),
      confidencePct,
      reason: null,
    };
  }

  const ambiguityReason = !hasClearMargin
    ? `Ambiguous match: top two candidates are within ${(margin! * 100).toFixed(2)}% similarity — manual guard verification required.`
    : `Uncertain biometric match (${confidencePct.toFixed(1)}% < ${(thresholds.MATCH_COSINE * 100).toFixed(1)}% threshold) — manual guard verification required.`;

  return {
    status: "LOW_CONFIDENCE",
    matchedPerson: top1.person,
    matchedPersonId: top1.personId,
    matchedPhotoId: top1.photoId,
    bestScore: top1.score,
    secondBestScore: top2 ? top2.score : null,
    margin,
    euclideanDistance: Number(top1.distance.toFixed(4)),
    confidencePct,
    reason: ambiguityReason,
  };
}

export interface DecodedImage {
  ok: boolean;
  bytes?: Uint8Array;
  mimeType?: string;
  ext?: string;
  error?: string;
}

export function validateAndDecodeBase64Image(dataUrlOrB64: string): DecodedImage {
  if (!dataUrlOrB64 || typeof dataUrlOrB64 !== "string") {
    return { ok: false, error: "Empty image payload." };
  }
  let mimeType = "image/jpeg";
  let b64 = dataUrlOrB64.trim();

  if (b64.startsWith("data:")) {
    const match = b64.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) {
      return { ok: false, error: "Malformed data URL; expected base64 encoded image." };
    }
    mimeType = match[1].toLowerCase();
    b64 = match[2].replace(/\s+/g, "");
  }

  const allowed = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  if (!allowed.has(mimeType)) {
    return { ok: false, error: `Unsupported image MIME type (${mimeType}). Use JPEG, PNG, or WebP.` };
  }
  if (mimeType === "image/jpg") mimeType = "image/jpeg";

  let bytes: Uint8Array;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
  } catch {
    return { ok: false, error: "Corrupted base64 image payload." };
  }

  if (bytes.byteLength < 300) {
    return { ok: false, error: "Image file is too small or empty (< 300 bytes)." };
  }
  if (bytes.byteLength > 5 * 1024 * 1024) {
    return { ok: false, error: "Image file exceeds 5 MB limit." };
  }

  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (!isPng && !isJpeg && !isWebp) {
    return { ok: false, error: "File signature is not a valid PNG, JPEG, or WebP image (corrupted or spoofed file)." };
  }

  const ext = isPng ? "png" : isWebp ? "webp" : "jpg";
  return { ok: true, bytes, mimeType, ext };
}

export function validateEmbedding(embedding: unknown): { ok: boolean; vector?: number[]; error?: string } {
  if (!Array.isArray(embedding) || embedding.length !== 128) {
    return { ok: false, error: "Missing or invalid 128-D facial biometric descriptor vector." };
  }
  const vec: number[] = [];
  let norm = 0;
  for (const v of embedding) {
    const num = Number(v);
    if (!Number.isFinite(num)) {
      return { ok: false, error: "Biometric descriptor contains non-finite numbers." };
    }
    vec.push(num);
    norm += num * num;
  }
  if (norm < 1e-6) {
    return { ok: false, error: "Biometric descriptor has zero variance (blank or occluded face frame)." };
  }
  const inv = 1 / Math.sqrt(norm);
  return { ok: true, vector: vec.map((v) => v * inv) };
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const rawHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gw-bio:${secret}`));
  return crypto.subtle.importKey("raw", rawHash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptBiometricTemplate(plaintext: string, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipher))}`;
}

export async function decryptBiometricTemplate(ciphertext: string, secret: string): Promise<string | null> {
  try {
    const parts = ciphertext.split(".");
    if (parts.length !== 2) return null;
    const iv = fromBase64Url(parts[0]);
    const data = fromBase64Url(parts[1]);
    const key = await deriveAesKey(secret);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export const IRIS_MATCH_THRESHOLDS = {
  TEMPLATE_HEX_LEN: 512, // 2048-bit Gabor-phase template
  MAX_HAMMING_DISTANCE: 0.32, // <= 0.32 fractional Hamming distance for VERIFIED
  CANDIDATE_HAMMING_DISTANCE: 0.38, // 0.32 < HD <= 0.38 -> MANUAL_REVIEW_REQUIRED
  MIN_TOP2_MARGIN: 0.04, // Minimum HD separation between #1 and #2 person
};

const POPCOUNT_4BIT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

export function computeIrisHammingDistance(hexA: string, hexB: string): number {
  if (
    !hexA ||
    !hexB ||
    hexA.length !== IRIS_MATCH_THRESHOLDS.TEMPLATE_HEX_LEN ||
    hexB.length !== IRIS_MATCH_THRESHOLDS.TEMPLATE_HEX_LEN
  ) {
    return 1.0;
  }
  let diffBits = 0;
  for (let i = 0; i < hexA.length; i++) {
    const a = parseInt(hexA[i], 16);
    const b = parseInt(hexB[i], 16);
    if (Number.isNaN(a) || Number.isNaN(b)) return 1.0;
    diffBits += POPCOUNT_4BIT[a ^ b];
  }
  return diffBits / (hexA.length * 4);
}

export interface GalleryIrisRow {
  id?: string;
  person_id: string;
  eye_side?: string;
  template_encrypted: string;
  is_active?: boolean;
  consent_granted?: boolean;
  persons?: Record<string, unknown> | null;
}

export async function matchIrisGallery(
  queryHex: string,
  irisRows: GalleryIrisRow[],
  secret: string,
  thresholds = IRIS_MATCH_THRESHOLDS,
): Promise<FaceMatchResult> {
  if (!queryHex || queryHex.length !== thresholds.TEMPLATE_HEX_LEN || !/^[0-9a-f]+$/i.test(queryHex)) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: 0,
      secondBestScore: null,
      margin: null,
      euclideanDistance: null,
      confidencePct: 0,
      reason: "Invalid 2048-bit iris template format.",
    };
  }

  const bestByPerson = new Map<
    string,
    { personId: string; person: Record<string, unknown>; hd: number }
  >();

  for (const row of irisRows) {
    if (row.is_active === false || row.consent_granted === false) continue;
    const personId = String(row.person_id || "").trim();
    const person = row.persons || null;
    if (!personId || !person) continue;
    if (person.id && String(person.id) !== personId) continue;

    const storedHex = await decryptBiometricTemplate(row.template_encrypted, secret);
    if (!storedHex) continue;

    const hd = computeIrisHammingDistance(queryHex.toLowerCase(), storedHex.toLowerCase());
    const existing = bestByPerson.get(personId);
    if (!existing || hd < existing.hd) {
      bestByPerson.set(personId, { personId, person, hd });
    }
  }

  const ranked = Array.from(bestByPerson.values()).sort((a, b) => a.hd - b.hd);
  if (ranked.length === 0) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: 0,
      secondBestScore: null,
      margin: null,
      euclideanDistance: null,
      confidencePct: 0,
      reason: "No consented iris templates enrolled in gallery.",
    };
  }

  const top1 = ranked[0];
  const top2 = ranked.length > 1 ? ranked[1] : null;
  const margin = top2 ? Number((top2.hd - top1.hd).toFixed(6)) : null;
  const confidencePct = Math.round(Math.max(0, Math.min(1, 1 - top1.hd)) * 1000) / 10;

  if (top1.hd > thresholds.CANDIDATE_HAMMING_DISTANCE) {
    return {
      status: "NOT_MATCHED",
      matchedPerson: null,
      matchedPersonId: null,
      matchedPhotoId: null,
      bestScore: Number((1 - top1.hd).toFixed(4)),
      secondBestScore: top2 ? Number((1 - top2.hd).toFixed(4)) : null,
      margin,
      euclideanDistance: Number(top1.hd.toFixed(4)),
      confidencePct,
      reason: "Iris template did not match any enrolled identity.",
    };
  }

  const hasClearMargin = margin === null || margin >= thresholds.MIN_TOP2_MARGIN;
  if (top1.hd <= thresholds.MAX_HAMMING_DISTANCE && hasClearMargin) {
    return {
      status: "MATCHED",
      matchedPerson: top1.person,
      matchedPersonId: top1.personId,
      matchedPhotoId: null,
      bestScore: Number((1 - top1.hd).toFixed(4)),
      secondBestScore: top2 ? Number((1 - top2.hd).toFixed(4)) : null,
      margin,
      euclideanDistance: Number(top1.hd.toFixed(4)),
      confidencePct,
      reason: null,
    };
  }

  return {
    status: "LOW_CONFIDENCE",
    matchedPerson: top1.person,
    matchedPersonId: top1.personId,
    matchedPhotoId: null,
    bestScore: Number((1 - top1.hd).toFixed(4)),
    secondBestScore: top2 ? Number((1 - top2.hd).toFixed(4)) : null,
    margin,
    euclideanDistance: Number(top1.hd.toFixed(4)),
    confidencePct,
    reason: !hasClearMargin
      ? "Ambiguous iris match between multiple candidates — manual guard verification required."
      : `Uncertain iris match (HD ${top1.hd.toFixed(3)} > ${thresholds.MAX_HAMMING_DISTANCE}) — manual guard verification required.`,
  };
}
