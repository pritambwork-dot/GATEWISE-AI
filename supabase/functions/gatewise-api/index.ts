import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  corsHeaders,
  cosineSimilarity,
  encryptBiometricTemplate,
  jsonResponse,
  matchFaceGallery,
  matchIrisGallery,
  normalizeCaptureMethod,
  normalizeCategory,
  normalizeDirectPolicy,
  normalizeGuardDecision,
  normalizeGuardMode,
  normalizePlate,
  normalizeQuality01,
  normalizeVehicleType,
  SessionPayload,
  sha256Hex,
  signSessionToken,
  validateAndDecodeBase64Image,
  validateEmbedding,
  verifySessionToken,
} from "./helpers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOKEN_SECRET = Deno.env.get("GATEWISE_TOKEN_SECRET") || SERVICE_ROLE_KEY;
const PHOTO_BUCKET = "gatewise-photos";

function getAdminClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function broadcastEvent(
  supabase: SupabaseClient,
  event: string,
  payload: Record<string, unknown>,
) {
  try {
    const channel = supabase.channel("gatewise-live");
    await channel.send({
      type: "broadcast",
      event,
      payload: { ...payload, emitted_at: new Date().toISOString() },
    });
    await supabase.removeChannel(channel);
  } catch {
    // postgres_changes still notifies connected subscribers even if broadcast fails
  }
}

async function createNotification(
  supabase: SupabaseClient,
  params: {
    recipient_role: "ADMIN" | "GUARD" | "ALL";
    recipient_user_id?: string | null;
    title: string;
    message: string;
    type: string;
    severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    target_url?: string;
    metadata?: Record<string, unknown>;
  },
) {
  await supabase.from("notifications").insert({
    recipient_role: params.recipient_role,
    recipient_user_id: params.recipient_user_id ?? null,
    title: params.title,
    message: params.message,
    type: params.type,
    severity: params.severity ?? "MEDIUM",
    target_url: params.target_url ?? null,
    metadata: params.metadata ?? {},
  });
}

async function writeAuditLog(
  supabase: SupabaseClient,
  actor: { id: string; email?: string; role: string },
  action: string,
  targetTable: string,
  targetId: string,
  changes: Record<string, unknown>,
) {
  await supabase.from("audit_logs").insert({
    actor_id: actor.id,
    actor_email: actor.email ?? "",
    actor_role: actor.role,
    action,
    target_table: targetTable,
    target_id: targetId,
    changes,
  });
}

async function getSignedUrl(supabase: SupabaseClient, path?: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

async function uploadImage(
  supabase: SupabaseClient,
  imageData: string,
  folder: string,
  prefix: string,
): Promise<{ ok: boolean; path?: string; error?: string }> {
  const decoded = validateAndDecodeBase64Image(imageData);
  if (!decoded.ok || !decoded.bytes || !decoded.ext) {
    return { ok: false, error: decoded.error || "Invalid image" };
  }
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "");
  const storagePath = `${folder}/${safePrefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${decoded.ext}`;
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(storagePath, decoded.bytes, {
    contentType: decoded.mimeType,
    upsert: false,
  });
  if (error) {
    return { ok: false, error: `Storage upload failed: ${error.message}` };
  }
  return { ok: true, path: storagePath };
}

interface AuthenticatedActor {
  session: SessionPayload;
  guardRow?: Record<string, unknown> | null;
  guardPermissions?: Record<string, unknown> | null;
}

async function authenticateRequest(
  req: Request,
  supabase: SupabaseClient,
): Promise<{ ok: true; actor: AuthenticatedActor } | { ok: false; response: Response }> {
  const rawToken =
    req.headers.get("x-gatewise-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";

  if (!rawToken) {
    return { ok: false, response: jsonResponse({ error: "Authentication required" }, 401) };
  }

  const session = await verifySessionToken(rawToken, TOKEN_SECRET);
  if (!session) {
    return { ok: false, response: jsonResponse({ error: "Invalid or expired session token" }, 401) };
  }

  const { data: userRow, error: userErr } = await supabase
    .from("users")
    .select("id, employee_id, email, full_name, role, account_status")
    .eq("id", session.user_id)
    .maybeSingle();

  if (userErr || !userRow) {
    return { ok: false, response: jsonResponse({ error: "Account no longer exists" }, 401) };
  }
  if (userRow.account_status !== "ACTIVE") {
    return { ok: false, response: jsonResponse({ error: `Account is ${userRow.account_status}` }, 403) };
  }

  if (userRow.role === "GUARD") {
    const { data: guardRow } = await supabase
      .from("guards")
      .select("*")
      .eq("guard_badge_id", userRow.employee_id)
      .maybeSingle();

    if (!guardRow || !guardRow.is_active || guardRow.account_status !== "ACTIVE") {
      return {
        ok: false,
        response: jsonResponse({ error: "Guard account is deactivated or suspended by Administrator" }, 403),
      };
    }

    const { data: permRow } = await supabase
      .from("guard_permissions")
      .select("*")
      .eq("guard_badge_id", userRow.employee_id)
      .maybeSingle();

    return {
      ok: true,
      actor: {
        session: { ...session, full_name: userRow.full_name, role: "GUARD" },
        guardRow,
        guardPermissions: permRow,
      },
    };
  }

  return {
    ok: true,
    actor: {
      session: { ...session, full_name: userRow.full_name, role: userRow.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "ADMIN" },
    },
  };
}

function mapPersonResponse(
  p: Record<string, unknown>,
  photos: Record<string, unknown>[],
  biometricsCount: number,
  vehicles: Record<string, unknown>[],
  accessPerm: Record<string, unknown> | null,
  signedUrls: Record<string, string | null>,
) {
  const primaryPhoto = photos.find((ph) => ph.is_primary) || photos[0] || null;
  const primaryPath = primaryPhoto ? String(primaryPhoto.storage_path) : null;
  return {
    ...p,
    primary_photo_path: primaryPath,
    primary_photo_url: primaryPath ? signedUrls[primaryPath] ?? null : null,
    photos: photos.map((ph) => ({
      ...ph,
      signed_url: signedUrls[String(ph.storage_path)] ?? null,
    })),
    biometrics_count: biometricsCount,
    vehicles,
    access_permission: accessPerm,
  };
}

async function hydratePersons(supabase: SupabaseClient, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return [];
  const personIds = rows.map((r) => String(r.id));

  const [photosRes, bioRes, mapsRes, permsRes] = await Promise.all([
    supabase.from("person_photos").select("*").in("person_id", personIds).eq("is_active", true).order("created_at", { ascending: false }),
    supabase.from("face_biometrics").select("id, person_id, quality_score, algorithm, is_active, enrolled_at").in("person_id", personIds).eq("is_active", true),
    supabase.from("person_vehicle_mapping").select("person_id, is_primary, vehicles(*)").in("person_id", personIds),
    supabase.from("access_permissions").select("*").in("person_id", personIds),
  ]);

  const photosByPerson: Record<string, Record<string, unknown>[]> = {};
  const uniquePaths = new Set<string>();
  for (const ph of photosRes.data ?? []) {
    const pid = String(ph.person_id);
    if (!photosByPerson[pid]) photosByPerson[pid] = [];
    photosByPerson[pid].push(ph);
    if (ph.storage_path) uniquePaths.add(String(ph.storage_path));
  }

  const signedUrls: Record<string, string | null> = {};
  await Promise.all(
    Array.from(uniquePaths).map(async (path) => {
      signedUrls[path] = await getSignedUrl(supabase, path);
    }),
  );

  const bioCountByPerson: Record<string, number> = {};
  for (const b of bioRes.data ?? []) {
    const pid = String(b.person_id);
    bioCountByPerson[pid] = (bioCountByPerson[pid] ?? 0) + 1;
  }

  const vehiclesByPerson: Record<string, Record<string, unknown>[]> = {};
  for (const m of mapsRes.data ?? []) {
    const pid = String(m.person_id);
    const v = m.vehicles as Record<string, unknown> | null;
    if (!v) continue;
    if (!vehiclesByPerson[pid]) vehiclesByPerson[pid] = [];
    vehiclesByPerson[pid].push({ ...v, is_primary: m.is_primary });
  }

  const permByPerson: Record<string, Record<string, unknown>> = {};
  for (const perm of permsRes.data ?? []) {
    permByPerson[String(perm.person_id)] = perm;
  }

  return rows.map((p) => {
    const pid = String(p.id);
    return mapPersonResponse(
      p,
      photosByPerson[pid] ?? [],
      bioCountByPerson[pid] ?? 0,
      vehiclesByPerson[pid] ?? [],
      permByPerson[pid] ?? null,
      signedUrls,
    );
  });
}

async function enrollPhotoAndBiometric(
  supabase: SupabaseClient,
  params: {
    personId: string;
    personCode: string;
    actorId: string;
    imageData?: string;
    existingStoragePath?: string;
    embedding?: unknown;
    qualityScore?: unknown;
    width?: number;
    height?: number;
    captureMethod?: string;
    isPrimary?: boolean;
    replaceExisting?: boolean;
  },
): Promise<{
  ok: boolean;
  photo?: Record<string, unknown>;
  biometric?: Record<string, unknown>;
  error?: string;
}> {
  let storagePath = params.existingStoragePath;

  if (params.imageData) {
    const uploaded = await uploadImage(supabase, params.imageData, `persons/${params.personId}`, params.personCode);
    if (!uploaded.ok || !uploaded.path) {
      await supabase
        .from("persons")
        .update({ enrollment_status: "FAILED", enrollment_error: uploaded.error || "Photo validation failed" })
        .eq("id", params.personId);
      return { ok: false, error: uploaded.error || "Photo validation failed" };
    }
    storagePath = uploaded.path;
  }

  if (!storagePath) {
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: "No valid face photo provided for enrollment" })
      .eq("id", params.personId);
    return { ok: false, error: "No valid face photo provided for enrollment" };
  }

  // Schema enforces quality_score BETWEEN 0.0 AND 1.0
  const quality01 = normalizeQuality01(params.qualityScore);
  const width = Number(params.width ?? 640);
  const height = Number(params.height ?? 640);
  const captureMethod = normalizeCaptureMethod(params.captureMethod);

  if (!Number.isFinite(quality01) || quality01 < 0.35) {
    const reason = `Face image quality too low (${Math.round(quality01 * 100)}/100, minimum 35 required)`;
    await supabase
      .from("person_photos")
      .insert({
        person_id: params.personId,
        storage_path: storagePath,
        is_primary: Boolean(params.isPrimary ?? true),
        is_active: false,
        quality_score: quality01,
        width,
        height,
        capture_method: captureMethod,
        uploaded_by_id: params.actorId,
      });
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: reason })
      .eq("id", params.personId);
    return { ok: false, error: reason };
  }

  if (width < 48 || height < 48) {
    const reason = `Face photo resolution too small (${width}x${height}px)`;
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: reason })
      .eq("id", params.personId);
    return { ok: false, error: reason };
  }

  const embCheck = validateEmbedding(params.embedding);
  if (!embCheck.ok || !embCheck.vector) {
    const reason = embCheck.error || "Biometric feature extraction failed";
    await supabase
      .from("person_photos")
      .insert({
        person_id: params.personId,
        storage_path: storagePath,
        is_primary: Boolean(params.isPrimary ?? true),
        is_active: false,
        quality_score: quality01,
        width,
        height,
        capture_method: captureMethod,
        uploaded_by_id: params.actorId,
      });
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: reason })
      .eq("id", params.personId);
    return { ok: false, error: reason };
  }

  if (params.replaceExisting) {
    await supabase.from("face_biometrics").update({ is_active: false }).eq("person_id", params.personId);
    await supabase.from("person_photos").update({ is_active: false, is_primary: false }).eq("person_id", params.personId);
  } else if (params.isPrimary ?? true) {
    await supabase.from("person_photos").update({ is_primary: false }).eq("person_id", params.personId);
  }

  const { data: photoRow, error: photoErr } = await supabase
    .from("person_photos")
    .insert({
      person_id: params.personId,
      storage_path: storagePath,
      is_primary: Boolean(params.isPrimary ?? true),
      is_active: true,
      quality_score: quality01,
      width,
      height,
      capture_method: captureMethod,
      uploaded_by_id: params.actorId,
    })
    .select()
    .single();

  if (photoErr || !photoRow) {
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: photoErr?.message || "Failed to save person photo" })
      .eq("id", params.personId);
    return { ok: false, error: photoErr?.message || "Failed to save person photo" };
  }

  const templateHash = await sha256Hex(JSON.stringify(embCheck.vector));
  const { data: bioRow, error: bioErr } = await supabase
    .from("face_biometrics")
    .insert({
      person_id: params.personId,
      photo_id: photoRow.id,
      algorithm: "GATEWISE-DESC-128V1",
      embedding_json: embCheck.vector,
      template_hash: templateHash,
      quality_score: quality01,
      liveness_verified: true,
      is_active: true,
    })
    .select()
    .single();

  if (bioErr || !bioRow) {
    await supabase.from("person_photos").update({ is_active: false, is_primary: false }).eq("id", photoRow.id);
    await supabase
      .from("persons")
      .update({ enrollment_status: "FAILED", enrollment_error: bioErr?.message || "Biometric DB insert failed" })
      .eq("id", params.personId);
    return { ok: false, error: bioErr?.message || "Biometric DB insert failed" };
  }

  await supabase
    .from("persons")
    .update({ enrollment_status: "COMPLETED", enrollment_error: null })
    .eq("id", params.personId);

  return { ok: true, photo: photoRow, biometric: bioRow };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  let path = url.pathname
    .replace(/^\/functions\/v1\/gatewise-api/, "")
    .replace(/^\/gatewise-api/, "")
    .replace(/\/+$/, "");
  if (!path) path = "/";

  const supabase = getAdminClient();

  try {
    // PUBLIC HEALTH CHECK
    if (req.method === "GET" && path === "/health") {
      const { count } = await supabase.from("users").select("*", { count: "exact", head: true });
      return jsonResponse({ status: "ok", service: "gatewise-api", database: "connected", users_count: count ?? 0 });
    }

    // AUTH LOGIN
    if (req.method === "POST" && path === "/auth/login") {
      const body = await req.json().catch(() => ({}));
      const identifier = String(body.identifier || body.employee_id || body.username || body.email || "").trim();
      const password = String(body.password || "");
      if (!identifier || !password) {
        return jsonResponse({ error: "Identifier and password are required" }, 400);
      }

      const { data: authRows, error: rpcErr } = await supabase.rpc("authenticate_gatewise_user", {
        p_identifier: identifier,
        p_password: password,
      });

      if (rpcErr) {
        return jsonResponse({ error: `Authentication error: ${rpcErr.message}` }, 500);
      }
      const user = Array.isArray(authRows) ? authRows[0] : authRows;
      if (!user) {
        return jsonResponse({ error: "Invalid credentials" }, 401);
      }
      if (user.account_status !== "ACTIVE") {
        return jsonResponse({ error: `Account is ${user.account_status}` }, 403);
      }

      let guardPermissions = null;
      let guardRow = null;
      if (user.role === "GUARD") {
        const { data: gRow } = await supabase
          .from("guards")
          .select("*")
          .eq("guard_badge_id", user.employee_id)
          .maybeSingle();

        if (!gRow || !gRow.is_active || gRow.account_status !== "ACTIVE") {
          return jsonResponse({ error: "Guard account has been deactivated by Administrator" }, 403);
        }
        guardRow = gRow;

        await supabase
          .from("guards")
          .update({ session_active: true, last_active_at: new Date().toISOString() })
          .eq("id", gRow.id);

        const { data: perms } = await supabase
          .from("guard_permissions")
          .select("*")
          .eq("guard_badge_id", user.employee_id)
          .maybeSingle();
        guardPermissions = perms;
      }

      const token = await signSessionToken(
        {
          user_id: user.user_id,
          employee_id: user.employee_id,
          email: user.email,
          full_name: user.full_name,
          role: user.role,
          gate_code: user.gate_code || guardRow?.assigned_gate_code || "G-01",
          gate_name: user.gate_name || guardRow?.assigned_gate_name || "Main Campus Gate",
          exp: Date.now() + 24 * 60 * 60 * 1000,
        },
        TOKEN_SECRET,
      );

      await writeAuditLog(
        supabase,
        { id: user.employee_id, email: user.email, role: user.role },
        "LOGIN_SUCCESS",
        "users",
        user.employee_id,
        { gate_code: user.gate_code || guardRow?.assigned_gate_code },
      );

      return jsonResponse({
        access_token: token,
        token_type: "bearer",
        user: {
          id: user.user_id,
          employee_id: user.employee_id,
          email: user.email,
          full_name: user.full_name,
          role: user.role,
          gate_id: user.gate_code || guardRow?.assigned_gate_code || "G-01",
          gate_name: user.gate_name || guardRow?.assigned_gate_name || "Main Campus Gate",
          guard_permissions: guardPermissions,
        },
      });
    }

    // AUTHENTICATED ROUTES
    const authResult = await authenticateRequest(req, supabase);
    if (!authResult.ok) return authResult.response;
    const { actor } = authResult;
    const isAdmin = actor.session.role === "ADMIN" || actor.session.role === "SUPER_ADMIN";
    const isGuard = actor.session.role === "GUARD";

    if (req.method === "POST" && path === "/auth/logout") {
      if (isGuard && actor.guardRow) {
        await supabase.from("guards").update({ session_active: false }).eq("id", String(actor.guardRow.id));
      }
      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "LOGOUT",
        "users",
        actor.session.employee_id,
        {},
      );
      return jsonResponse({ ok: true });
    }

    if (req.method === "GET" && path === "/auth/me") {
      return jsonResponse({
        user: {
          id: actor.session.user_id,
          employee_id: actor.session.employee_id,
          email: actor.session.email,
          full_name: actor.session.full_name,
          role: actor.session.role,
          gate_id: actor.guardRow?.assigned_gate_code || actor.session.gate_code || "G-01",
          gate_name: actor.guardRow?.assigned_gate_name || actor.session.gate_name || "Main Campus Gate",
          guard_permissions: actor.guardPermissions || null,
        },
      });
    }

    if (req.method === "GET" && path === "/photos/signed") {
      const storagePath = url.searchParams.get("path");
      if (!storagePath) return jsonResponse({ error: "Missing path parameter" }, 400);
      const signedUrl = await getSignedUrl(supabase, storagePath);
      if (!signedUrl) return jsonResponse({ error: "Unable to sign photo URL" }, 404);
      return jsonResponse({ signed_url: signedUrl });
    }

    if (req.method === "GET" && path === "/gates") {
      const { data, error } = await supabase.from("gate_locations").select("*").order("gate_code");
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    // GUARDS & PERMISSIONS
    if (req.method === "GET" && path === "/guards/me/permissions") {
      if (isAdmin) return jsonResponse({ role: actor.session.role, permissions: null });
      return jsonResponse({
        guard: actor.guardRow,
        permissions: actor.guardPermissions,
      });
    }

    if (req.method === "GET" && path === "/guards") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const [guardsRes, permsRes] = await Promise.all([
        supabase.from("guards").select("*").order("created_at", { ascending: false }),
        supabase.from("guard_permissions").select("*"),
      ]);
      const permMap: Record<string, Record<string, unknown>> = {};
      for (const p of permsRes.data ?? []) {
        permMap[String(p.guard_badge_id)] = p;
      }
      const items = (guardsRes.data ?? []).map((g) => ({
        ...g,
        permissions: permMap[String(g.guard_badge_id)] ?? null,
      }));
      return jsonResponse({ items });
    }

    if (req.method === "POST" && path === "/guards") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const body = await req.json().catch(() => ({}));
      const badge = String(body.guard_badge_id || "").trim().toUpperCase();
      const username = String(body.username || "").trim().toLowerCase();
      const fullName = String(body.full_name || "").trim();
      const password = String(body.password || "guard123");
      const gateCode = String(body.assigned_gate_code || "G-01").trim();
      const gateName = String(body.assigned_gate_name || "Main Campus Gate").trim();
      const shift = String(body.shift_name || "Day Shift").trim();
      const regMode = normalizeGuardMode(body.registration_mode);

      if (!badge || !username || !fullName) {
        return jsonResponse({ error: "guard_badge_id, username, and full_name are required" }, 400);
      }

      const { data: created, error: createErr } = await supabase.rpc("create_gatewise_guard", {
        p_badge: badge,
        p_username: username,
        p_full_name: fullName,
        p_password: password,
        p_gate_code: gateCode,
        p_gate_name: gateName,
        p_shift: shift,
        p_reg_mode: regMode,
      });
      if (createErr) return jsonResponse({ error: createErr.message }, 400);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: "ADMIN" },
        "GUARD_CREATED",
        "guards",
        badge,
        { username, full_name: fullName, gateCode, regMode },
      );
      await broadcastEvent(supabase, "guard.permission.updated", { guard_badge_id: badge });
      return jsonResponse({ ok: true, guard: created }, 201);
    }

    const guardStatusMatch = path.match(/^\/guards\/([^/]+)$/);
    if (guardStatusMatch && req.method === "PATCH") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const targetId = decodeURIComponent(guardStatusMatch[1]);
      const body = await req.json().catch(() => ({}));

      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: gRow } = await supabase
        .from("guards")
        .select("*")
        .eq(isUuid ? "id" : "guard_badge_id", targetId)
        .maybeSingle();
      if (!gRow) return jsonResponse({ error: "Guard not found" }, 404);

      const updates: Record<string, unknown> = {};
      if (typeof body.is_active === "boolean") {
        updates.is_active = body.is_active;
        updates.account_status = body.is_active ? "ACTIVE" : "SUSPENDED";
        if (!body.is_active) updates.session_active = false;
      }
      if (body.account_status) updates.account_status = body.account_status;
      if (body.assigned_gate_code) updates.assigned_gate_code = body.assigned_gate_code;
      if (body.assigned_gate_name) updates.assigned_gate_name = body.assigned_gate_name;
      if (body.shift_name) updates.shift_name = body.shift_name;

      const { data: updated, error: updErr } = await supabase
        .from("guards")
        .update(updates)
        .eq("id", gRow.id)
        .select()
        .single();
      if (updErr) return jsonResponse({ error: updErr.message }, 500);

      if (typeof body.is_active === "boolean") {
        await supabase
          .from("users")
          .update({ account_status: body.is_active ? "ACTIVE" : "SUSPENDED" })
          .eq("employee_id", gRow.guard_badge_id);
      }

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: "ADMIN" },
        "GUARD_ACCOUNT_UPDATED",
        "guards",
        gRow.guard_badge_id,
        updates,
      );
      await broadcastEvent(supabase, "guard.permission.updated", { guard_badge_id: gRow.guard_badge_id, updates });
      return jsonResponse({ guard: updated });
    }

    const guardPermMatch = path.match(/^\/guards\/([^/]+)\/permissions$/);
    if (guardPermMatch && (req.method === "PATCH" || req.method === "PUT")) {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const targetId = decodeURIComponent(guardPermMatch[1]);
      const body = await req.json().catch(() => ({}));

      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: gRow } = await supabase
        .from("guards")
        .select("*")
        .eq(isUuid ? "id" : "guard_badge_id", targetId)
        .maybeSingle();
      if (!gRow) return jsonResponse({ error: "Guard not found" }, 404);

      const allowedFields = [
        "registration_mode",
        "direct_record_policy",
        "can_submit_registration_requests",
        "can_create_person_directly",
        "can_register_vehicles",
        "can_capture_upload_photos",
        "can_edit_own_created_records",
        "can_record_entry_exit",
        "can_view_limited_history",
      ];
      const updates: Record<string, unknown> = {
        updated_by_admin_id: actor.session.user_id,
        updated_at: new Date().toISOString(),
      };
      for (const f of allowedFields) {
        if (f in body) {
          if (f === "registration_mode") updates[f] = normalizeGuardMode(body[f]);
          else if (f === "direct_record_policy") updates[f] = normalizeDirectPolicy(body[f]);
          else updates[f] = body[f];
        }
      }
      if (updates.registration_mode === "APPROVAL_REQUIRED" && !("can_create_person_directly" in body)) {
        updates.can_create_person_directly = false;
      }
      if (updates.registration_mode === "DIRECT_PERMISSION" && !("can_create_person_directly" in body)) {
        updates.can_create_person_directly = true;
      }

      const { data: updatedPerm, error: permErr } = await supabase
        .from("guard_permissions")
        .update(updates)
        .eq("guard_badge_id", gRow.guard_badge_id)
        .select()
        .single();
      if (permErr) return jsonResponse({ error: permErr.message }, 500);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: "ADMIN" },
        "GUARD_PERMISSION_CHANGED",
        "guard_permissions",
        gRow.guard_badge_id,
        updates,
      );
      await createNotification(supabase, {
        recipient_role: "GUARD",
        recipient_user_id: gRow.guard_badge_id,
        title: "Guard Permissions Updated",
        message: `Registration mode set to ${updatedPerm.registration_mode} by Admin.`,
        type: "PERMISSION_UPDATE",
        severity: "MEDIUM",
      });
      await broadcastEvent(supabase, "guard.permission.updated", {
        guard_badge_id: gRow.guard_badge_id,
        permissions: updatedPerm,
      });
      return jsonResponse({ permissions: updatedPerm });
    }

    // PEOPLE DATABASE
    if (req.method === "GET" && path === "/persons") {
      if (isGuard) {
        const { data: ownRows, error } = await supabase
          .from("persons")
          .select("*")
          .eq("created_by_id", actor.session.employee_id)
          .order("created_at", { ascending: false })
          .limit(20);
        if (error) return jsonResponse({ error: error.message }, 500);
        const hydrated = await hydratePersons(supabase, ownRows ?? []);
        return jsonResponse({ items: hydrated, scope: "GUARD_OWN_RECORDS" });
      }

      const q = url.searchParams.get("q")?.trim();
      const accessStatus = url.searchParams.get("access_status");
      const category = url.searchParams.get("category");
      const enrollmentStatus = url.searchParams.get("enrollment_status");

      let query = supabase.from("persons").select("*").order("created_at", { ascending: false });
      if (accessStatus && accessStatus !== "ALL") query = query.eq("access_status", accessStatus);
      if (category && category !== "ALL") query = query.eq("category", normalizeCategory(category));
      if (enrollmentStatus && enrollmentStatus !== "ALL") query = query.eq("enrollment_status", enrollmentStatus);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,person_code.ilike.%${q}%,phone.ilike.%${q}%,department.ilike.%${q}%`);
      }

      const { data: rows, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      const hydrated = await hydratePersons(supabase, rows ?? []);
      return jsonResponse({ items: hydrated, total: hydrated.length });
    }

    if (req.method === "POST" && path === "/persons") {
      let creationSource: "ADMIN_CREATED" | "GUARD_CREATED" = "ADMIN_CREATED";
      let accessStatus = "AUTHORIZED";
      let registrationStatus = "REGISTERED";

      if (isGuard) {
        const perms = actor.guardPermissions;
        const regMode = normalizeGuardMode(perms?.registration_mode);
        if (regMode !== "DIRECT_PERMISSION" || perms?.can_create_person_directly !== true) {
          await writeAuditLog(
            supabase,
            { id: actor.session.employee_id, email: actor.session.email, role: "GUARD" },
            "UNAUTHORIZED_DIRECT_PERSON_ATTEMPT",
            "persons",
            "BLOCKED",
            { registration_mode: perms?.registration_mode, can_create: perms?.can_create_person_directly },
          );
          await createNotification(supabase, {
            recipient_role: "ADMIN",
            title: "Unauthorized Direct Creation Blocked",
            message: `Guard ${actor.session.full_name} (${actor.session.employee_id}) attempted direct person creation without Mode 2 permission.`,
            type: "SECURITY_ALERT",
            severity: "HIGH",
            target_url: "/admin/guards",
          });
          return jsonResponse(
            { error: "Forbidden: Guard does not have Direct Registration Mode (Mode 2) permission." },
            403,
          );
        }
        creationSource = "GUARD_CREATED";
        accessStatus = normalizeDirectPolicy(perms.direct_record_policy) === "TEMPORARY_ONLY" ? "TEMPORARY" : "AUTHORIZED";
      }

      const body = await req.json().catch(() => ({}));
      const fullName = String(body.full_name || "").trim();
      if (!fullName) return jsonResponse({ error: "full_name is required" }, 400);

      if (isAdmin && body.access_status) accessStatus = String(body.access_status);
      if (isAdmin && body.registration_status) registrationStatus = String(body.registration_status);

      const personCode =
        String(body.person_code || "").trim() ||
        `PER-${Math.floor(100000 + Math.random() * 900000)}`;

      const defaultValidUntil =
        body.valid_until ||
        new Date(Date.now() + (accessStatus === "TEMPORARY" ? 24 * 60 * 60 * 1000 : 365 * 24 * 60 * 60 * 1000)).toISOString();

      const { data: person, error: pErr } = await supabase
        .from("persons")
        .insert({
          person_code: personCode,
          full_name: fullName,
          category: normalizeCategory(body.category),
          department: String(body.department || "General Campus"),
          designation: body.designation || null,
          email: body.email || null,
          phone: body.phone || null,
          residential_address: body.residential_address || null,
          id_document_type: body.id_document_type || null,
          id_document_number: body.id_document_number || null,
          registration_status: registrationStatus,
          access_status: accessStatus,
          enrollment_status: "PENDING",
          creation_source: creationSource,
          created_by_id: actor.session.employee_id,
          created_by_name: actor.session.full_name,
          registration_notes: body.registration_notes || null,
          valid_from: body.valid_from || new Date().toISOString(),
          valid_until: defaultValidUntil,
        })
        .select()
        .single();

      if (pErr || !person) return jsonResponse({ error: pErr?.message || "Failed to create person" }, 500);

      const permittedGates: string[] = Array.isArray(body.permitted_gates) && body.permitted_gates.length > 0
        ? body.permitted_gates
        : ["G-01", "G-02", "G-03", "G-04"];
      await supabase.from("access_permissions").insert({
        person_id: person.id,
        permitted_gates: permittedGates,
        allowed_directions: body.allowed_directions || ["ENTRY", "EXIT"],
        valid_from: body.valid_from || new Date().toISOString(),
        valid_until: defaultValidUntil,
        is_active: accessStatus === "AUTHORIZED" || accessStatus === "TEMPORARY",
        special_conditions: body.special_conditions || null,
      });

      let enrollmentError: string | null = null;
      const photosInput: Array<{
        image_data?: string;
        embedding?: unknown;
        quality_score?: unknown;
        width?: number;
        height?: number;
        capture_method?: string;
        is_primary?: boolean;
      }> = Array.isArray(body.photos) && body.photos.length > 0
        ? body.photos.map((pItem: Record<string, unknown>, idx: number) => ({
            image_data: String(pItem.image_data || pItem.url || ""),
            embedding: pItem.embedding ?? (idx === 0 ? body.face_embedding : undefined),
            quality_score: pItem.quality_score ?? body.quality_score,
            width: Number(pItem.width ?? body.photo_width ?? 640),
            height: Number(pItem.height ?? body.photo_height ?? 640),
            capture_method: String(pItem.capture_method || (isGuard ? "MOBILE_GUARD" : "UPLOAD")),
            is_primary: Boolean(pItem.is_primary ?? idx === 0),
          }))
        : body.face_image
        ? [
            {
              image_data: body.face_image,
              embedding: body.face_embedding,
              quality_score: body.quality_score,
              width: body.photo_width,
              height: body.photo_height,
              capture_method: isGuard ? "MOBILE_GUARD" : "UPLOAD",
              is_primary: true,
            },
          ]
        : [];

      for (let i = 0; i < photosInput.length; i++) {
        const ph = photosInput[i];
        const res = await enrollPhotoAndBiometric(supabase, {
          personId: person.id,
          personCode: person.person_code,
          actorId: actor.session.employee_id,
          imageData: ph.image_data,
          embedding: ph.embedding,
          qualityScore: ph.quality_score,
          width: ph.width,
          height: ph.height,
          captureMethod: ph.capture_method,
          isPrimary: i === 0 || ph.is_primary,
        });
        if (!res.ok) {
          enrollmentError = res.error || "Biometric enrollment failed";
        }
      }

      const vehiclesInput: Array<{
        license_plate?: string;
        vehicle_type?: string;
        make_model?: string;
        color?: string;
        vehicle_image?: string;
      }> = Array.isArray(body.vehicles)
        ? body.vehicles
        : body.vehicle_plate
        ? [
            {
              license_plate: body.vehicle_plate,
              vehicle_type: body.vehicle_type || "Car",
              make_model: body.make_model || "",
              color: body.color || "",
              vehicle_image: body.vehicle_image,
            },
          ]
        : [];

      const canAddVehicle = isAdmin || actor.guardPermissions?.can_register_vehicles === true;
      if (canAddVehicle) {
        for (let i = 0; i < vehiclesInput.length; i++) {
          const v = vehiclesInput[i];
          const norm = normalizePlate(v.license_plate);
          if (!norm) continue;
          let vehicleStoragePath: string | null = null;
          if (v.vehicle_image) {
            const up = await uploadImage(supabase, v.vehicle_image, "vehicles", norm);
            if (up.ok && up.path) vehicleStoragePath = up.path;
          }
          const { data: existingVeh } = await supabase
            .from("vehicles")
            .select("*")
            .eq("normalized_plate", norm)
            .maybeSingle();

          let vehId = existingVeh?.id;
          if (!vehId) {
            const { data: createdVeh } = await supabase
              .from("vehicles")
              .insert({
                license_plate: String(v.license_plate).toUpperCase().trim(),
                normalized_plate: norm,
                vehicle_type: normalizeVehicleType(v.vehicle_type),
                make_model: v.make_model || null,
                color: v.color || null,
                storage_path: vehicleStoragePath,
                ownership_details: `${fullName} (${personCode})`,
                is_authorized: true,
                valid_until: defaultValidUntil,
              })
              .select()
              .single();
            vehId = createdVeh?.id;
          }
          if (vehId) {
            await supabase
              .from("person_vehicle_mapping")
              .upsert(
                { person_id: person.id, vehicle_id: vehId, is_primary: i === 0 },
                { onConflict: "person_id,vehicle_id" },
              );
          }
        }
      }

      const { data: freshPerson } = await supabase.from("persons").select("*").eq("id", person.id).single();
      const [hydrated] = await hydratePersons(supabase, [freshPerson ?? person]);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        isGuard ? "GUARD_DIRECT_PERSON_CREATED" : "PERSON_CREATED",
        "persons",
        person.person_code,
        { full_name: fullName, access_status: accessStatus, enrollment_error: enrollmentError },
      );

      if (isGuard) {
        await createNotification(supabase, {
          recipient_role: "ADMIN",
          title: "Direct Person Created by Guard",
          message: `Guard ${actor.session.full_name} created ${fullName} (${person.person_code}) via Mode 2.`,
          type: "GUARD_DIRECT_CREATION",
          severity: "MEDIUM",
          target_url: "/admin/people",
          metadata: { person_id: person.id, person_code: person.person_code },
        });
      }

      await broadcastEvent(supabase, "person.created", {
        person_id: person.id,
        person_code: person.person_code,
        creation_source: creationSource,
        enrollment_status: hydrated.enrollment_status,
      });

      return jsonResponse({ person: hydrated, enrollment_error: enrollmentError }, 201);
    }

    const personDetailMatch = path.match(/^\/persons\/([^/]+)$/);
    if (personDetailMatch) {
      const targetId = decodeURIComponent(personDetailMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);

      if (req.method === "GET") {
        const { data: pRow } = await supabase
          .from("persons")
          .select("*")
          .eq(isUuid ? "id" : "person_code", targetId)
          .maybeSingle();
        if (!pRow) return jsonResponse({ error: "Person not found" }, 404);
        if (isGuard && pRow.created_by_id !== actor.session.employee_id) {
          return jsonResponse({ error: "Forbidden: Guards cannot inspect arbitrary database records" }, 403);
        }
        const [hydrated] = await hydratePersons(supabase, [pRow]);
        return jsonResponse({ person: hydrated });
      }

      if (req.method === "PATCH" || req.method === "PUT") {
        const { data: existing } = await supabase
          .from("persons")
          .select("*")
          .eq(isUuid ? "id" : "person_code", targetId)
          .maybeSingle();
        if (!existing) return jsonResponse({ error: "Person not found" }, 404);

        if (isGuard) {
          const canEditOwn =
            actor.guardPermissions?.can_edit_own_created_records === true &&
            existing.created_by_id === actor.session.employee_id;
          if (!canEditOwn) {
            return jsonResponse({ error: "Forbidden: Admin permission required to edit person records" }, 403);
          }
        }

        const body = await req.json().catch(() => ({}));
        const editable = [
          "full_name",
          "category",
          "department",
          "designation",
          "email",
          "phone",
          "residential_address",
          "id_document_type",
          "id_document_number",
          "registration_status",
          "access_status",
          "registration_notes",
          "valid_from",
          "valid_until",
        ];
        const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const k of editable) {
          if (k in body) {
            updates[k] = k === "category" ? normalizeCategory(body[k]) : body[k];
          }
        }

        const { data: updated, error: updErr } = await supabase
          .from("persons")
          .update(updates)
          .eq("id", existing.id)
          .select()
          .single();
        if (updErr) return jsonResponse({ error: updErr.message }, 500);

        if (Array.isArray(body.permitted_gates) || "access_status" in body || "valid_until" in body) {
          const permUpdate: Record<string, unknown> = { updated_at: new Date().toISOString() };
          if (Array.isArray(body.permitted_gates)) permUpdate.permitted_gates = body.permitted_gates;
          if ("valid_until" in body) permUpdate.valid_until = body.valid_until;
          if ("access_status" in body) {
            permUpdate.is_active = body.access_status === "AUTHORIZED" || body.access_status === "TEMPORARY";
          }
          await supabase.from("access_permissions").update(permUpdate).eq("person_id", existing.id);
        }

        await writeAuditLog(
          supabase,
          { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
          updates.access_status === "SUSPENDED" ? "PERSON_SUSPENDED" : "PERSON_UPDATED",
          "persons",
          existing.person_code,
          updates,
        );

        const eventName = updates.access_status === "SUSPENDED" ? "person.suspended" : "person.updated";
        await broadcastEvent(supabase, eventName, {
          person_id: existing.id,
          person_code: existing.person_code,
          access_status: updated.access_status,
        });

        const [hydrated] = await hydratePersons(supabase, [updated]);
        return jsonResponse({ person: hydrated });
      }

      if (req.method === "DELETE") {
        if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
        const { data: existing } = await supabase
          .from("persons")
          .select("*")
          .eq(isUuid ? "id" : "person_code", targetId)
          .maybeSingle();
        if (!existing) return jsonResponse({ error: "Person not found" }, 404);

        await supabase.from("persons").delete().eq("id", existing.id);
        await writeAuditLog(
          supabase,
          { id: actor.session.employee_id, email: actor.session.email, role: "ADMIN" },
          "PERSON_DELETED",
          "persons",
          existing.person_code,
          { full_name: existing.full_name },
        );
        await broadcastEvent(supabase, "person.updated", { person_id: existing.id, deleted: true });
        return jsonResponse({ ok: true });
      }
    }

    const personPhotoMatch = path.match(/^\/persons\/([^/]+)\/(photos|enroll-face)$/);
    if (personPhotoMatch && req.method === "POST") {
      if (!isAdmin && !actor.guardPermissions?.can_capture_upload_photos) {
        return jsonResponse({ error: "Forbidden: Photo upload/enrollment permission denied" }, 403);
      }
      const targetId = decodeURIComponent(personPhotoMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: person } = await supabase
        .from("persons")
        .select("*")
        .eq(isUuid ? "id" : "person_code", targetId)
        .maybeSingle();
      if (!person) return jsonResponse({ error: "Person not found" }, 404);

      const body = await req.json().catch(() => ({}));
      const enrollRes = await enrollPhotoAndBiometric(supabase, {
        personId: person.id,
        personCode: person.person_code,
        actorId: actor.session.employee_id,
        imageData: body.image_data || body.face_image,
        existingStoragePath: body.storage_path,
        embedding: body.embedding || body.face_embedding,
        qualityScore: body.quality_score,
        width: body.width,
        height: body.height,
        captureMethod: body.capture_method || "UPLOAD",
        isPrimary: body.is_primary ?? true,
        replaceExisting: Boolean(body.replace_existing ?? body.replace_primary ?? false),
      });

      if (!enrollRes.ok) {
        await writeAuditLog(
          supabase,
          { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
          "BIOMETRIC_ENROLLMENT_FAILED",
          "face_biometrics",
          person.person_code,
          { error: enrollRes.error },
        );
        await broadcastEvent(supabase, "person.updated", {
          person_id: person.id,
          enrollment_status: "FAILED",
          enrollment_error: enrollRes.error,
        });
        return jsonResponse({ ok: false, enrollment_status: "FAILED", error: enrollRes.error }, 422);
      }

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "BIOMETRIC_ENROLLED",
        "face_biometrics",
        person.person_code,
        { photo_id: enrollRes.photo?.id, quality_score: enrollRes.photo?.quality_score },
      );
      await broadcastEvent(supabase, "person.updated", {
        person_id: person.id,
        enrollment_status: "COMPLETED",
      });
      return jsonResponse({ ok: true, enrollment_status: "COMPLETED", ...enrollRes });
    }

    const enrollStatusMatch = path.match(/^\/persons\/([^/]+)\/enrollment-status$/);
    if (enrollStatusMatch && req.method === "GET") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden" }, 403);
      const targetId = decodeURIComponent(enrollStatusMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: person } = await supabase
        .from("persons")
        .select("id, person_code, enrollment_status, enrollment_error, registration_status, access_status")
        .eq(isUuid ? "id" : "person_code", targetId)
        .maybeSingle();
      if (!person) return jsonResponse({ error: "Person not found" }, 404);
      const { count } = await supabase
        .from("face_biometrics")
        .select("*", { count: "exact", head: true })
        .eq("person_id", person.id)
        .eq("is_active", true);
      return jsonResponse({ ...person, active_biometrics_count: count ?? 0 });
    }

    // IRIS ENROLLMENT (Hardware-Gated NIR + Consent)
    const irisEnrollMatch = path.match(/^\/persons\/([^/]+)\/iris$/);
    if (irisEnrollMatch && req.method === "POST") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required for iris enrollment" }, 403);
      const targetId = decodeURIComponent(irisEnrollMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: person } = await supabase
        .from("persons")
        .select("*")
        .eq(isUuid ? "id" : "person_code", targetId)
        .maybeSingle();
      if (!person) return jsonResponse({ error: "Person not found" }, 404);

      const body = await req.json().catch(() => ({}));
      const templateHex = String(body.template_bits_hex || "").trim().toLowerCase();
      const nirHardwareId = String(body.nir_hardware_id || "").trim();
      const eyeSide = String(body.eye_side || "BOTH").toUpperCase();
      const consentGranted = body.consent_granted === true;
      const quality01 = normalizeQuality01(body.quality_score ?? 0.85);

      if (!consentGranted) {
        return jsonResponse({ error: "Explicit biometric consent is required before enrolling iris data." }, 400);
      }
      if (!nirHardwareId || nirHardwareId === "NONE") {
        return jsonResponse({ error: "Compatible NIR iris hardware ID is required." }, 400);
      }
      if (templateHex.length !== 512 || !/^[0-9a-f]+$/.test(templateHex)) {
        return jsonResponse({ error: "Invalid 2048-bit iris template." }, 422);
      }

      const encrypted = await encryptBiometricTemplate(templateHex, TOKEN_SECRET);
      const templateHash = await sha256Hex(templateHex);

      if (body.replace_existing) {
        await supabase.from("iris_biometrics").update({ is_active: false }).eq("person_id", person.id);
      }

      await supabase.from("biometric_consents").insert({
        person_id: person.id,
        modality: "IRIS",
        consent_granted: true,
        consent_text: String(body.consent_text || "Institutional NIR iris biometric enrollment consent granted."),
        collected_by_id: actor.session.employee_id,
      });

      const { data: irisRow, error: irisErr } = await supabase
        .from("iris_biometrics")
        .insert({
          person_id: person.id,
          eye_side: eyeSide === "LEFT" || eyeSide === "RIGHT" ? eyeSide : "BOTH",
          template_encrypted: encrypted,
          template_hash: templateHash,
          quality_score: quality01,
          nir_hardware_id: nirHardwareId,
          consent_granted: true,
          consent_timestamp: new Date().toISOString(),
          is_active: true,
          enrolled_by_id: actor.session.employee_id,
        })
        .select("id, person_id, eye_side, algorithm, quality_score, nir_hardware_id, enrolled_at")
        .single();

      if (irisErr) return jsonResponse({ error: irisErr.message }, 500);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "IRIS_BIOMETRIC_ENROLLED",
        "iris_biometrics",
        person.person_code,
        { eye_side: eyeSide, nir_hardware_id: nirHardwareId },
      );

      return jsonResponse({ ok: true, iris: irisRow }, 201);
    }

    // BIOMETRIC CONSENT REVOCATION & TEMPLATE DELETION
    const bioDeleteMatch = path.match(/^\/persons\/([^/]+)\/biometrics$/);
    if (bioDeleteMatch && req.method === "DELETE") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const targetId = decodeURIComponent(bioDeleteMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(targetId);
      const { data: person } = await supabase
        .from("persons")
        .select("*")
        .eq(isUuid ? "id" : "person_code", targetId)
        .maybeSingle();
      if (!person) return jsonResponse({ error: "Person not found" }, 404);

      const nowIso = new Date().toISOString();
      await Promise.all([
        supabase.from("face_biometrics").update({ is_active: false }).eq("person_id", person.id),
        supabase.from("person_photos").update({ is_active: false, is_primary: false }).eq("person_id", person.id),
        supabase.from("iris_biometrics").update({ is_active: false, revoked_at: nowIso }).eq("person_id", person.id),
        supabase.from("biometric_consents").update({ revoked_at: nowIso }).eq("person_id", person.id).is("revoked_at", null),
        supabase.from("persons").update({ enrollment_status: "PENDING", enrollment_error: "Biometrics deleted by administrator" }).eq("id", person.id),
      ]);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "BIOMETRICS_DELETED_REVOKED",
        "persons",
        person.person_code,
        { revoked_at: nowIso },
      );

      return jsonResponse({ ok: true, revoked_at: nowIso });
    }

    // VEHICLES
    if (req.method === "GET" && path === "/vehicles") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const q = url.searchParams.get("q")?.trim();
      let query = supabase
        .from("vehicles")
        .select("*, person_vehicle_mapping(is_primary, persons(id, person_code, full_name, access_status, category))")
        .order("created_at", { ascending: false });
      if (q) {
        const norm = normalizePlate(q);
        query = query.or(`license_plate.ilike.%${q}%,normalized_plate.ilike.%${norm || q}%,make_model.ilike.%${q}%`);
      }
      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    if (req.method === "POST" && path === "/vehicles") {
      if (!isAdmin && !actor.guardPermissions?.can_register_vehicles) {
        return jsonResponse({ error: "Forbidden: Vehicle registration permission required" }, 403);
      }
      const body = await req.json().catch(() => ({}));
      const rawPlate = String(body.license_plate || "").trim();
      const norm = normalizePlate(rawPlate);
      if (!norm) return jsonResponse({ error: "Valid license_plate is required" }, 400);

      let storagePath: string | null = null;
      if (body.vehicle_image) {
        const up = await uploadImage(supabase, body.vehicle_image, "vehicles", norm);
        if (!up.ok) return jsonResponse({ error: up.error }, 422);
        storagePath = up.path || null;
      }

      const { data: existingVeh } = await supabase
        .from("vehicles")
        .select("*")
        .eq("normalized_plate", norm)
        .maybeSingle();

      let vehicle = existingVeh;
      if (!vehicle) {
        const { data: created, error: vErr } = await supabase
          .from("vehicles")
          .insert({
            license_plate: rawPlate.toUpperCase(),
            normalized_plate: norm,
            vehicle_type: normalizeVehicleType(body.vehicle_type),
            make_model: body.make_model || null,
            color: body.color || null,
            storage_path: storagePath,
            ownership_details: body.ownership_details || null,
            is_authorized: body.is_authorized ?? true,
            valid_until: body.valid_until || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          })
          .select()
          .single();
        if (vErr) return jsonResponse({ error: vErr.message }, 500);
        vehicle = created;
      }

      if (body.person_id && vehicle) {
        const pidStr = String(body.person_id).trim();
        const isUuid = /^[0-9a-f-]{36}$/i.test(pidStr);
        const { data: pRow } = await supabase
          .from("persons")
          .select("id, person_code, full_name")
          .eq(isUuid ? "id" : "person_code", pidStr)
          .maybeSingle();
        if (pRow) {
          await supabase
            .from("person_vehicle_mapping")
            .upsert(
              { person_id: pRow.id, vehicle_id: vehicle.id, is_primary: Boolean(body.is_primary) },
              { onConflict: "person_id,vehicle_id" },
            );
        }
      }

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "VEHICLE_REGISTERED",
        "vehicles",
        norm,
        { license_plate: rawPlate.toUpperCase(), person_id: body.person_id || null },
      );
      await broadcastEvent(supabase, "vehicle.created", { vehicle_id: vehicle.id, normalized_plate: norm });
      return jsonResponse({ vehicle }, 201);
    }

    const vehicleDetailMatch = path.match(/^\/vehicles\/([^/]+)$/);
    if (vehicleDetailMatch && req.method === "PATCH") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden" }, 403);
      const vid = decodeURIComponent(vehicleDetailMatch[1]);
      const body = await req.json().catch(() => ({}));
      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const k of ["vehicle_type", "make_model", "color", "ownership_details", "is_authorized", "valid_until"]) {
        if (k in body) updates[k] = k === "vehicle_type" ? normalizeVehicleType(body[k]) : body[k];
      }
      const { data: updated, error } = await supabase.from("vehicles").update(updates).eq("id", vid).select().single();
      if (error) return jsonResponse({ error: error.message }, 500);
      await broadcastEvent(supabase, "vehicle.created", { vehicle_id: vid, updated: true });
      return jsonResponse({ vehicle: updated });
    }

    if (vehicleDetailMatch && req.method === "DELETE") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden" }, 403);
      const vid = decodeURIComponent(vehicleDetailMatch[1]);
      await supabase.from("vehicles").delete().eq("id", vid);
      await broadcastEvent(supabase, "vehicle.created", { vehicle_id: vid, deleted: true });
      return jsonResponse({ ok: true });
    }

    // IRIS FALLBACK VERIFICATION ENGINE (Hardware-Gated NIR)
    if (req.method === "POST" && path === "/verifications/iris") {
      const body = await req.json().catch(() => ({}));
      const gateId = String(body.gate_id || actor.guardRow?.assigned_gate_code || "G-01");
      const direction = String(body.direction || "ENTRY").toUpperCase() === "EXIT" ? "EXIT" : "ENTRY";
      const templateHex = String(body.template_bits_hex || "").trim().toLowerCase();
      const nirHardwareId = String(body.nir_hardware_id || "").trim();

      if (!nirHardwareId || nirHardwareId === "NONE") {
        return jsonResponse({ error: "Compatible NIR iris hardware ID is required for iris verification." }, 400);
      }

      const verificationCode = `VER-IRIS-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

      const { data: sessionRow, error: sessErr } = await supabase
        .from("verification_sessions")
        .insert({
          verification_code: verificationCode,
          guard_id: actor.session.employee_id,
          guard_name: actor.session.full_name,
          gate_id: gateId,
          direction,
          status: "STARTED",
        })
        .select()
        .single();

      if (sessErr || !sessionRow) {
        return jsonResponse({ error: sessErr?.message || "Failed starting iris verification session" }, 500);
      }

      const { data: irisRows, error: irisLoadErr } = await supabase
        .from("iris_biometrics")
        .select("id, person_id, eye_side, template_encrypted, is_active, consent_granted, persons(*)")
        .eq("is_active", true)
        .eq("consent_granted", true);

      if (irisLoadErr) {
        return jsonResponse({ error: "Failed querying iris biometric gallery", error_code: "DATABASE_LOOKUP_FAILED" }, 500);
      }

      const matchRes = await matchIrisGallery(templateHex, (irisRows ?? []) as any[], TOKEN_SECRET);
      const matchedPerson = matchRes.status !== "NOT_MATCHED" ? matchRes.matchedPerson : null;

      let finalStatus = "NOT_VERIFIED";
      let accessDecision = "MANUAL_REVIEW_REQUIRED";
      let failureReason: string | null = matchRes.reason;
      let errorCode: string | null = null;
      let personPhotoUrl: string | null = null;
      let personVehicles: Record<string, unknown>[] = [];
      let personPerm: Record<string, unknown> | null = null;

      if (matchedPerson) {
        const pid = String(matchedPerson.id);
        const [pvRes, permRes, phRes] = await Promise.all([
          supabase.from("person_vehicle_mapping").select("is_primary, vehicles(*)").eq("person_id", pid),
          supabase.from("access_permissions").select("*").eq("person_id", pid).maybeSingle(),
          supabase.from("person_photos").select("storage_path").eq("person_id", pid).eq("is_active", true).order("is_primary", { ascending: false }).limit(1),
        ]);
        personVehicles = (pvRes.data ?? []).map((m) => m.vehicles as Record<string, unknown>).filter(Boolean);
        personPerm = permRes.data ?? null;
        if (phRes.data?.[0]?.storage_path) {
          personPhotoUrl = await getSignedUrl(supabase, String(phRes.data[0].storage_path));
        }

        const accStatus = String(matchedPerson.access_status || "AUTHORIZED");
        if (accStatus === "SUSPENDED" || accStatus === "DENIED") {
          finalStatus = "ACCESS_DENIED";
          accessDecision = "DENIED";
          failureReason = `Access ${accStatus} by Administrator`;
        } else if (matchRes.status === "LOW_CONFIDENCE") {
          finalStatus = "MANUAL_REVIEW_REQUIRED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          errorCode = matchRes.margin !== null && matchRes.margin < 0.04 ? "AMBIGUOUS_IDENTITY" : "LOW_MATCH_CONFIDENCE";
        } else {
          finalStatus = "VERIFIED";
          accessDecision = "GRANTED";
          failureReason = null;
        }
      } else {
        errorCode = "LOW_MATCH_CONFIDENCE";
      }

      const payloadJson = {
        verification_code: verificationCode,
        status: finalStatus,
        access_decision: accessDecision,
        modality_used: "IRIS",
        error_code: errorCode,
        face_status: matchRes.status,
        face_confidence: matchRes.confidencePct,
        iris_hamming_distance: matchRes.euclideanDistance,
        nir_hardware_id: nirHardwareId,
        failure_reason: failureReason,
        gate_id: gateId,
        direction,
        person: matchedPerson
          ? {
              id: matchedPerson.id,
              person_code: matchedPerson.person_code,
              full_name: matchedPerson.full_name,
              category: matchedPerson.category,
              department: matchedPerson.department,
              photo_url: personPhotoUrl,
              registered_vehicles: personVehicles,
              permitted_gates: personPerm?.permitted_gates || [],
              access_status: matchedPerson.access_status,
              registration_status: matchedPerson.registration_status,
              creation_source: matchedPerson.creation_source,
            }
          : null,
      };

      const { data: resultRow } = await supabase
        .from("verification_results")
        .insert({
          session_id: sessionRow.id,
          verification_code: verificationCode,
          status: finalStatus,
          modality_used: "IRIS",
          error_code: errorCode,
          person_id: matchedPerson ? String(matchedPerson.id) : null,
          person_code: matchedPerson ? String(matchedPerson.person_code) : null,
          person_name: matchedPerson ? String(matchedPerson.full_name) : null,
          face_status: matchRes.status,
          face_confidence: matchRes.confidencePct,
          access_decision: accessDecision,
          gate_id: gateId,
          guard_id: actor.session.employee_id,
          guard_name: actor.session.full_name,
          failure_reason: failureReason,
          payload_json: payloadJson,
        })
        .select()
        .single();

      await supabase.from("verification_sessions").update({ status: "COMPLETED" }).eq("id", sessionRow.id);
      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        `IRIS_VERIFICATION_${finalStatus}`,
        "verification_results",
        verificationCode,
        { gate_id: gateId, person_code: matchedPerson?.person_code || null, nir_hardware_id: nirHardwareId, error_code: errorCode },
      );

      return jsonResponse({ ...payloadJson, id: resultRow?.id, created_at: resultRow?.created_at });
    }

    // SERVER-SIDE VERIFICATION ENGINE
    if (req.method === "POST" && (path === "/verifications" || path === "/verification/verify")) {
      const body = await req.json().catch(() => ({}));
      const gateId = String(body.gate_id || actor.guardRow?.assigned_gate_code || "G-01");
      const direction = String(body.direction || "ENTRY").toUpperCase() === "EXIT" ? "EXIT" : "ENTRY";
      const rawPlate = String(body.vehicle_number_raw || body.vehicle_plate || "").trim();
      const normPlate = normalizePlate(rawPlate);
      const faceImageData = body.face_image ? String(body.face_image) : "";
      const vehicleImageData = body.vehicle_image ? String(body.vehicle_image) : "";
      const faceEmbeddingInput = body.face_embedding;

      const verificationCode = `VER-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

      let faceStoragePath: string | null = null;
      if (faceImageData) {
        const up = await uploadImage(supabase, faceImageData, "verifications", verificationCode);
        if (up.ok && up.path) faceStoragePath = up.path;
      }

      let vehicleStoragePath: string | null = null;
      if (vehicleImageData) {
        const up = await uploadImage(supabase, vehicleImageData, "verifications", `${verificationCode}-veh`);
        if (up.ok && up.path) vehicleStoragePath = up.path;
      }

      const { data: sessionRow, error: sessErr } = await supabase
        .from("verification_sessions")
        .insert({
          verification_code: verificationCode,
          guard_id: actor.session.employee_id,
          guard_name: actor.session.full_name,
          gate_id: gateId,
          direction,
          face_image_ref: faceStoragePath,
          vehicle_number_raw: rawPlate || null,
          vehicle_number_normalized: normPlate || null,
          vehicle_image_ref: vehicleStoragePath,
          status: "STARTED",
        })
        .select()
        .single();

      if (sessErr || !sessionRow) {
        return jsonResponse({ error: sessErr?.message || "Failed to start verification session" }, 500);
      }

      await broadcastEvent(supabase, "verification.started", {
        verification_code: verificationCode,
        guard_id: actor.session.employee_id,
        guard_name: actor.session.full_name,
        gate_id: gateId,
        vehicle_plate: normPlate || null,
      });

      let matchedPerson: Record<string, unknown> | null = null;
      let faceConfidence = 0;
      let faceStatus = faceEmbeddingInput ? "NOT_MATCHED" : "NOT_PROVIDED";
      let matchMargin: number | null = null;
      let matchDistance: number | null = null;
      let matchReason: string | null = null;
      let faceErrorCode: string | null = null;
      const livenessVerified = body.liveness_verified !== false;

      if (faceEmbeddingInput) {
        const embCheck = validateEmbedding(faceEmbeddingInput);
        if (embCheck.ok && embCheck.vector) {
          const { data: biometrics, error: bioLoadErr } = await supabase
            .from("face_biometrics")
            .select("id, person_id, photo_id, embedding_json, quality_score, is_active, persons(*)")
            .eq("is_active", true);

          if (bioLoadErr) {
            return jsonResponse(
              { error: "Database lookup failed during biometric gallery query.", error_code: "DATABASE_LOOKUP_FAILED" },
              500,
            );
          }

          const matchRes = matchFaceGallery(embCheck.vector, (biometrics ?? []) as any[]);
          faceConfidence = matchRes.confidencePct;
          matchMargin = matchRes.margin;
          matchDistance = matchRes.euclideanDistance;
          matchReason = matchRes.reason;

          if (matchRes.status === "MATCHED" && matchRes.matchedPerson) {
            matchedPerson = matchRes.matchedPerson;
            faceStatus = "MATCHED";
          } else if (matchRes.status === "LOW_CONFIDENCE" && matchRes.matchedPerson) {
            matchedPerson = matchRes.matchedPerson;
            faceStatus = "LOW_CONFIDENCE";
            faceErrorCode =
              matchRes.margin !== null && matchRes.margin < 0.015
                ? "AMBIGUOUS_IDENTITY"
                : "LOW_MATCH_CONFIDENCE";
          } else {
            matchedPerson = null;
            faceStatus = "NOT_MATCHED";
            faceErrorCode = "LOW_MATCH_CONFIDENCE";
          }
        } else {
          faceStatus = "INVALID_BIOMETRIC";
          faceErrorCode = "MODEL_INFERENCE_FAILED";
          matchReason = embCheck.error || "Invalid facial biometric descriptor.";
        }
      }

      let matchedVehicle: Record<string, unknown> | null = null;
      let vehicleOwners: Record<string, unknown>[] = [];
      let vehicleStatus = normPlate ? "UNREGISTERED" : "NOT_PROVIDED";

      if (normPlate) {
        const { data: vehRow } = await supabase
          .from("vehicles")
          .select("*, person_vehicle_mapping(is_primary, persons(*))")
          .eq("normalized_plate", normPlate)
          .maybeSingle();

        if (vehRow) {
          matchedVehicle = vehRow;
          const mappings = Array.isArray(vehRow.person_vehicle_mapping) ? vehRow.person_vehicle_mapping : [];
          vehicleOwners = mappings
            .map((m: Record<string, unknown>) => m.persons as Record<string, unknown>)
            .filter(Boolean);

          const vehExpired = vehRow.valid_until && new Date(String(vehRow.valid_until)) < new Date();
          if (!vehRow.is_authorized) {
            vehicleStatus = "REVOKED";
          } else if (vehExpired) {
            vehicleStatus = "EXPIRED";
          } else {
            vehicleStatus = "VERIFIED";
          }
        }
      }

      const evaluatedPerson = matchedPerson || vehicleOwners[0] || null;
      let personVehicles: Record<string, unknown>[] = [];
      let personPerm: Record<string, unknown> | null = null;
      let personPhotoUrl: string | null = null;

      if (evaluatedPerson) {
        const pid = String(evaluatedPerson.id);
        const [pvRes, permRes, phRes] = await Promise.all([
          supabase.from("person_vehicle_mapping").select("is_primary, vehicles(*)").eq("person_id", pid),
          supabase.from("access_permissions").select("*").eq("person_id", pid).maybeSingle(),
          supabase.from("person_photos").select("storage_path").eq("person_id", pid).eq("is_active", true).order("is_primary", { ascending: false }).limit(1),
        ]);
        personVehicles = (pvRes.data ?? [])
          .map((m) => m.vehicles as Record<string, unknown>)
          .filter(Boolean);
        personPerm = permRes.data ?? null;
        if (phRes.data?.[0]?.storage_path) {
          personPhotoUrl = await getSignedUrl(supabase, String(phRes.data[0].storage_path));
        }
      }

      let finalStatus = "NOT_VERIFIED";
      let accessDecision = "MANUAL_REVIEW_REQUIRED";
      let failureReason: string | null = null;
      let suggestedAction: string | null = "REQUEST_NEW_PERSON_REGISTRATION";

      if (evaluatedPerson) {
        const regStatus = String(evaluatedPerson.registration_status || "REGISTERED");
        const accStatus = String(evaluatedPerson.access_status || "AUTHORIZED");
        const enrollStatus = String(evaluatedPerson.enrollment_status || "COMPLETED");
        const personExpired =
          evaluatedPerson.valid_until && new Date(String(evaluatedPerson.valid_until)) < new Date();
        const permittedGates = Array.isArray(personPerm?.permitted_gates)
          ? (personPerm.permitted_gates as string[])
          : [];
        const normGate = gateId.replace(/^GATE-/, "G-");
        const gateAllowed =
          permittedGates.length === 0 ||
          permittedGates.includes("ALL") ||
          permittedGates.includes(gateId) ||
          permittedGates.includes(normGate) ||
          permittedGates.some((g) => g.replace(/^GATE-/, "G-") === normGate);

        if (accStatus === "SUSPENDED" || accStatus === "DENIED") {
          finalStatus = "ACCESS_DENIED";
          accessDecision = "DENIED";
          failureReason = `Access ${accStatus} by Administrator`;
          suggestedAction = "HOLD_AT_GATE";
        } else if (accStatus === "EXPIRED" || personExpired) {
          finalStatus = "ACCESS_EXPIRED";
          accessDecision = "DENIED";
          failureReason = "Access validity period has expired";
          suggestedAction = "DENY_EXPIRED";
        } else if (regStatus !== "REGISTERED") {
          finalStatus = "MANUAL_REVIEW_REQUIRED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = `Registration status is ${regStatus}`;
          suggestedAction = "WAIT_FOR_ADMIN_APPROVAL";
        } else if (enrollStatus !== "COMPLETED") {
          finalStatus = "MANUAL_REVIEW_REQUIRED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = `Biometric enrollment status is ${enrollStatus}`;
          suggestedAction = "REENROLL_BIOMETRICS";
        } else if (!gateAllowed) {
          finalStatus = "ACCESS_DENIED";
          accessDecision = "DENIED";
          failureReason = `Person not authorized for gate ${gateId}`;
          suggestedAction = "REDIRECT_PERMITTED_GATE";
        } else if (!livenessVerified) {
          finalStatus = "MANUAL_REVIEW_REQUIRED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          faceErrorCode = "LIVENESS_CHECK_FAILED";
          failureReason = "Liveness/anti-spoofing check failed or inconclusive — manual guard verification required.";
          suggestedAction = "MANUAL_GUARD_VERIFICATION";
        } else if (matchedPerson && faceStatus === "LOW_CONFIDENCE") {
          finalStatus = "MANUAL_REVIEW_REQUIRED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = matchReason || "Uncertain biometric match — manual guard verification required.";
          suggestedAction = "MANUAL_GUARD_VERIFICATION";
        } else if (matchedPerson && faceStatus === "MATCHED" && normPlate) {
          const vehicleOwnedByMatched = vehicleOwners.some((o) => String(o.id) === String(matchedPerson!.id));
          if (vehicleStatus === "VERIFIED" && vehicleOwnedByMatched) {
            finalStatus = "VERIFIED";
            accessDecision = "GRANTED";
            failureReason = null;
            suggestedAction = "RECORD_ENTRY";
          } else if (vehicleStatus === "REVOKED" || vehicleStatus === "EXPIRED") {
            finalStatus = "PARTIALLY_VERIFIED";
            accessDecision = "MANUAL_REVIEW_REQUIRED";
            failureReason = `Vehicle ${normPlate} is ${vehicleStatus}`;
            suggestedAction = "INSPECT_VEHICLE";
          } else if (matchedVehicle && !vehicleOwnedByMatched) {
            finalStatus = "PARTIALLY_VERIFIED";
            accessDecision = "MANUAL_REVIEW_REQUIRED";
            failureReason = `Vehicle ${normPlate} belongs to a different person`;
            vehicleStatus = "OWNER_MISMATCH";
            suggestedAction = "VERIFY_OWNERSHIP";
          } else {
            finalStatus = "PARTIALLY_VERIFIED";
            accessDecision = "MANUAL_REVIEW_REQUIRED";
            failureReason = `Person verified, but vehicle ${normPlate} is not registered`;
            suggestedAction = "REQUEST_VEHICLE_REGISTRATION";
          }
        } else if (matchedPerson && faceStatus === "MATCHED" && !normPlate) {
          finalStatus = "VERIFIED";
          accessDecision = "GRANTED";
          suggestedAction = "RECORD_ENTRY";
        } else if (!faceEmbeddingInput && matchedVehicle && vehicleStatus === "VERIFIED") {
          finalStatus = "VERIFIED";
          accessDecision = "GRANTED";
          suggestedAction = "RECORD_ENTRY";
        } else {
          finalStatus = "PARTIALLY_VERIFIED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = "Vehicle matched registered record, but scanned face did not match";
          suggestedAction = "REQUEST_NEW_PERSON_REGISTRATION";
        }
      } else {
        if (normPlate && matchedVehicle) {
          finalStatus = "PARTIALLY_VERIFIED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = "Vehicle found without active authorized owner";
        } else {
          finalStatus = "NOT_VERIFIED";
          accessDecision = "MANUAL_REVIEW_REQUIRED";
          failureReason = "No matching person or registered vehicle found in central database";
          suggestedAction = "REQUEST_NEW_PERSON_REGISTRATION";
        }
      }

      const irisFallbackRecommended =
        Boolean(faceEmbeddingInput) &&
        (faceStatus === "LOW_CONFIDENCE" || faceStatus === "NOT_MATCHED" || !livenessVerified);

      const payloadJson = {
        verification_code: verificationCode,
        status: finalStatus,
        access_decision: accessDecision,
        modality_used: faceEmbeddingInput ? "FACE" : "VEHICLE",
        error_code: faceErrorCode,
        iris_fallback_recommended: irisFallbackRecommended,
        face_status: faceStatus,
        face_confidence: faceConfidence,
        face_match_margin: matchMargin,
        face_euclidean_distance: matchDistance,
        liveness_verified: livenessVerified,
        vehicle_status: vehicleStatus,
        failure_reason: failureReason,
        suggested_action: suggestedAction,
        gate_id: gateId,
        direction,
        person: evaluatedPerson
          ? {
              id: evaluatedPerson.id,
              person_code: evaluatedPerson.person_code,
              full_name: evaluatedPerson.full_name,
              category: evaluatedPerson.category,
              department: evaluatedPerson.department,
              designation: evaluatedPerson.designation,
              phone: evaluatedPerson.phone,
              registration_status: evaluatedPerson.registration_status,
              access_status: evaluatedPerson.access_status,
              enrollment_status: evaluatedPerson.enrollment_status,
              creation_source: evaluatedPerson.creation_source,
              valid_until: evaluatedPerson.valid_until,
              photo_url: personPhotoUrl,
              registered_vehicles: personVehicles,
              permitted_gates: personPerm?.permitted_gates || [],
            }
          : null,
        vehicle: matchedVehicle
          ? {
              id: matchedVehicle.id,
              license_plate: matchedVehicle.license_plate,
              normalized_plate: matchedVehicle.normalized_plate,
              vehicle_type: matchedVehicle.vehicle_type,
              make_model: matchedVehicle.make_model,
              color: matchedVehicle.color,
              is_authorized: matchedVehicle.is_authorized,
            }
          : normPlate
          ? { license_plate: rawPlate.toUpperCase(), normalized_plate: normPlate, is_authorized: false }
          : null,
      };

      const { data: resultRow, error: resErr } = await supabase
        .from("verification_results")
        .insert({
          session_id: sessionRow.id,
          verification_code: verificationCode,
          status: finalStatus,
          modality_used: faceEmbeddingInput ? "FACE" : "VEHICLE",
          error_code: faceErrorCode,
          person_id: evaluatedPerson ? String(evaluatedPerson.id) : null,
          person_code: evaluatedPerson ? String(evaluatedPerson.person_code) : null,
          person_name: evaluatedPerson ? String(evaluatedPerson.full_name) : null,
          vehicle_id: matchedVehicle ? String(matchedVehicle.id) : null,
          vehicle_plate: normPlate || null,
          face_status: faceStatus,
          face_confidence: faceConfidence,
          vehicle_status: vehicleStatus,
          access_decision: accessDecision,
          gate_id: gateId,
          guard_id: actor.session.employee_id,
          guard_name: actor.session.full_name,
          failure_reason: failureReason,
          payload_json: payloadJson,
        })
        .select()
        .single();

      if (resErr) return jsonResponse({ error: resErr.message }, 500);

      await supabase
        .from("verification_sessions")
        .update({ status: "COMPLETED" })
        .eq("id", sessionRow.id);

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        `VERIFICATION_${finalStatus}`,
        "verification_results",
        verificationCode,
        { gate_id: gateId, person_code: evaluatedPerson?.person_code || null, vehicle_plate: normPlate || null, failure_reason: failureReason },
      );

      if (finalStatus === "ACCESS_DENIED" || finalStatus === "ACCESS_EXPIRED") {
        await createNotification(supabase, {
          recipient_role: "ADMIN",
          title: `Security Alert: ${finalStatus}`,
          message: `${evaluatedPerson?.full_name || "Unknown"} denied at ${gateId} by Guard ${actor.session.full_name}. Reason: ${failureReason}`,
          type: "VERIFICATION_DENIED",
          severity: "CRITICAL",
          target_url: "/admin/activity",
          metadata: { verification_code: verificationCode, gate_id: gateId },
        });
      }

      await broadcastEvent(
        supabase,
        finalStatus === "VERIFIED" ? "verification.completed" : "verification.failed",
        {
          verification_code: verificationCode,
          status: finalStatus,
          access_decision: accessDecision,
          person_name: evaluatedPerson?.full_name || null,
          vehicle_plate: normPlate || null,
          gate_id: gateId,
          guard_name: actor.session.full_name,
        },
      );

      return jsonResponse({ ...payloadJson, id: resultRow.id, created_at: resultRow.created_at });
    }

    if (req.method === "GET" && (path === "/verifications/history" || path === "/verification/events")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      let query = supabase
        .from("verification_results")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (isGuard) {
        query = query.eq("guard_id", actor.session.employee_id);
      }
      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    const verifMatch = path.match(/^\/verifications\/([^/]+)$/);
    if (verifMatch && req.method === "GET") {
      const code = decodeURIComponent(verifMatch[1]);
      const isUuid = /^[0-9a-f-]{36}$/i.test(code);
      const { data, error } = await supabase
        .from("verification_results")
        .select("*")
        .eq(isUuid ? "id" : "verification_code", code)
        .maybeSingle();
      if (error || !data) return jsonResponse({ error: "Verification record not found" }, 404);
      if (isGuard && data.guard_id !== actor.session.employee_id) {
        return jsonResponse({ error: "Forbidden" }, 403);
      }
      return jsonResponse({ verification: data });
    }

    // ENTRY / EXIT LOGGING
    if (req.method === "POST" && (path === "/gate-events" || path === "/entry-exit")) {
      if (isGuard && !actor.guardPermissions?.can_record_entry_exit) {
        return jsonResponse({ error: "Forbidden: Guard does not have entry/exit recording permission" }, 403);
      }
      const body = await req.json().catch(() => ({}));
      const eventType = String(body.event_type || body.direction || "ENTRY").toUpperCase() === "EXIT" ? "EXIT" : "ENTRY";
      const eventId = `EVT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
      const sig = await sha256Hex(`${eventId}:${actor.session.employee_id}:${body.person_id || ""}:${Date.now()}`);
      const decision = normalizeGuardDecision(body.guard_decision);

      const { data: logRow, error: logErr } = await supabase
        .from("entry_exit_logs")
        .insert({
          event_id: eventId,
          verification_id: body.verification_id || body.verification_code || null,
          event_type: eventType,
          person_id: body.person_id || null,
          person_code: body.person_code || null,
          person_name: body.person_name || null,
          vehicle_plate: normalizePlate(body.vehicle_plate) || null,
          guard_id: actor.session.employee_id,
          guard_name: actor.session.full_name,
          gate_code: body.gate_code || body.gate_id || actor.guardRow?.assigned_gate_code || "G-01",
          verification_outcome: body.verification_outcome || "VERIFIED",
          guard_decision: decision,
          similarity_score: body.similarity_score ?? null,
          rejection_reason: body.rejection_reason || null,
          registration_source: body.registration_source || null,
          cryptographic_signature: sig,
        })
        .select()
        .single();

      if (logErr) return jsonResponse({ error: logErr.message }, 500);

      await broadcastEvent(supabase, eventType === "EXIT" ? "exit.recorded" : "entry.recorded", {
        event_id: eventId,
        event_type: eventType,
        person_name: logRow.person_name,
        vehicle_plate: logRow.vehicle_plate,
        gate_code: logRow.gate_code,
        guard_decision: logRow.guard_decision,
      });

      return jsonResponse({ event: logRow }, 201);
    }

    if (req.method === "GET" && (path === "/gate-events" || path === "/entry-exit")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      let query = supabase
        .from("entry_exit_logs")
        .select("*")
        .order("timestamp", { ascending: false })
        .limit(limit);
      if (isGuard) {
        query = query.eq("guard_id", actor.session.employee_id);
      }
      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    // REGISTRATION REQUESTS (Mode 1 Workflow)
    if (req.method === "GET" && path === "/registration-requests") {
      let query = supabase
        .from("registration_requests")
        .select("*")
        .order("submitted_at", { ascending: false });
      if (isGuard) {
        query = query.eq("submitted_by_guard_id", actor.session.employee_id);
      }
      const status = url.searchParams.get("status");
      if (status && status !== "ALL") query = query.eq("status", status);

      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);

      const items = await Promise.all(
        (data ?? []).map(async (r) => ({
          ...r,
          face_photo_url: await getSignedUrl(supabase, r.face_storage_path),
          vehicle_photo_url: await getSignedUrl(supabase, r.vehicle_storage_path),
        })),
      );
      return jsonResponse({ items });
    }

    if (req.method === "POST" && path === "/registration-requests") {
      if (isGuard && !actor.guardPermissions?.can_submit_registration_requests) {
        return jsonResponse({ error: "Forbidden: Registration request submission disabled for this guard" }, 403);
      }
      const body = await req.json().catch(() => ({}));
      const fullName = String(body.full_name || "").trim();
      if (!fullName) return jsonResponse({ error: "full_name is required" }, 400);

      const requestCode = `REQ-${Math.floor(100000 + Math.random() * 900000)}`;
      let facePath: string | null = null;
      if (body.face_image) {
        const up = await uploadImage(supabase, body.face_image, "requests", requestCode);
        if (!up.ok) return jsonResponse({ error: up.error }, 422);
        facePath = up.path || null;
      }
      let vehiclePath: string | null = null;
      if (body.vehicle_image) {
        const up = await uploadImage(supabase, body.vehicle_image, "requests", `${requestCode}-veh`);
        if (up.ok) vehiclePath = up.path || null;
      }

      const normPlate = normalizePlate(body.vehicle_plate);
      let duplicateWarning: string | null = null;
      if (body.phone) {
        const { data: dupP } = await supabase.from("persons").select("person_code, full_name").eq("phone", body.phone).maybeSingle();
        if (dupP) duplicateWarning = `Phone matches existing ${dupP.full_name} (${dupP.person_code})`;
      }
      if (!duplicateWarning && normPlate) {
        const { data: dupV } = await supabase.from("vehicles").select("license_plate").eq("normalized_plate", normPlate).maybeSingle();
        if (dupV) duplicateWarning = `Plate ${dupV.license_plate} is already registered`;
      }

      const notesObj = {
        text: body.additional_notes || "",
        face_embedding: Array.isArray(body.face_embedding) ? body.face_embedding : null,
        quality_score: normalizeQuality01(body.quality_score ?? 0.88),
        width: body.photo_width ?? 640,
        height: body.photo_height ?? 640,
      };

      const { data: reqRow, error: rErr } = await supabase
        .from("registration_requests")
        .insert({
          request_code: requestCode,
          submitted_by_guard_id: actor.session.employee_id,
          submitted_by_guard_name: actor.session.full_name,
          gate_id: body.gate_id || actor.guardRow?.assigned_gate_code || "G-01",
          full_name: fullName,
          phone: body.phone || null,
          category: normalizeCategory(body.category),
          purpose: String(body.purpose || "Campus Visit"),
          expected_duration: body.expected_duration || "4 Hours",
          face_storage_path: facePath,
          vehicle_plate: normPlate || null,
          vehicle_type: normalizeVehicleType(body.vehicle_type),
          vehicle_storage_path: vehiclePath,
          additional_notes: JSON.stringify(notesObj),
          duplicate_warning: duplicateWarning,
          status: "PENDING_APPROVAL",
        })
        .select()
        .single();

      if (rErr) return jsonResponse({ error: rErr.message }, 500);

      await createNotification(supabase, {
        recipient_role: "ADMIN",
        title: "New Registration Request",
        message: `${fullName}${normPlate ? ` (${normPlate})` : ""} submitted by Guard ${actor.session.full_name}.`,
        type: "REGISTRATION_REQUEST",
        severity: "MEDIUM",
        target_url: "/admin/enrollment?tab=approvals",
        metadata: { request_code: requestCode },
      });
      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: actor.session.role },
        "REGISTRATION_REQUEST_CREATED",
        "registration_requests",
        requestCode,
        { full_name: fullName, vehicle_plate: normPlate || null },
      );
      await broadcastEvent(supabase, "registration.request.created", {
        id: reqRow.id,
        request_code: requestCode,
        full_name: fullName,
      });

      return jsonResponse({ request: reqRow }, 201);
    }

    const reqActionMatch = path.match(/^\/registration-requests\/([^/]+)\/(approve|reject|request-info)$/);
    if (reqActionMatch && req.method === "POST") {
      if (!isAdmin) {
        return jsonResponse({ error: "Forbidden: Only Administrators can approve or reject requests" }, 403);
      }
      const reqId = decodeURIComponent(reqActionMatch[1]);
      const action = reqActionMatch[2];
      const body = await req.json().catch(() => ({}));
      const isUuid = /^[0-9a-f-]{36}$/i.test(reqId);

      const { data: reqRow } = await supabase
        .from("registration_requests")
        .select("*")
        .eq(isUuid ? "id" : "request_code", reqId)
        .maybeSingle();
      if (!reqRow) return jsonResponse({ error: "Registration request not found" }, 404);

      if (action === "reject") {
        const { data: updated } = await supabase
          .from("registration_requests")
          .update({
            status: "REJECTED",
            reviewed_by_admin_id: actor.session.employee_id,
            review_notes: body.review_notes || body.reason || "Rejected by Administrator",
            reviewed_at: new Date().toISOString(),
          })
          .eq("id", reqRow.id)
          .select()
          .single();

        await createNotification(supabase, {
          recipient_role: "GUARD",
          recipient_user_id: reqRow.submitted_by_guard_id,
          title: "Registration Request Rejected",
          message: `Request ${reqRow.request_code} (${reqRow.full_name}) was rejected.`,
          type: "REQUEST_REJECTED",
          severity: "MEDIUM",
        });
        await broadcastEvent(supabase, "registration.request.rejected", { id: reqRow.id, request_code: reqRow.request_code });
        return jsonResponse({ request: updated });
      }

      if (action === "request-info") {
        const { data: updated } = await supabase
          .from("registration_requests")
          .update({
            status: "ADDITIONAL_INFO_REQUIRED",
            requested_info_prompt: body.prompt || "Please capture clearer face photo and verify ID",
            reviewed_by_admin_id: actor.session.employee_id,
            reviewed_at: new Date().toISOString(),
          })
          .eq("id", reqRow.id)
          .select()
          .single();

        await createNotification(supabase, {
          recipient_role: "GUARD",
          recipient_user_id: reqRow.submitted_by_guard_id,
          title: "More Info Requested",
          message: `${reqRow.request_code}: ${body.prompt || "Additional verification details needed."}`,
          type: "REQUEST_INFO",
          severity: "MEDIUM",
        });
        return jsonResponse({ request: updated });
      }

      let parsedNotes: { text?: string; face_embedding?: number[]; quality_score?: number; width?: number; height?: number } = {};
      try {
        if (reqRow.additional_notes && reqRow.additional_notes.startsWith("{")) {
          parsedNotes = JSON.parse(reqRow.additional_notes);
        }
      } catch {
        parsedNotes = { text: reqRow.additional_notes || "" };
      }

      const personCode = `PER-${Math.floor(100000 + Math.random() * 900000)}`;
      const fullName = String(body.full_name || reqRow.full_name).trim();
      const accessStatus = String(body.access_status || "AUTHORIZED");
      const category = normalizeCategory(body.category || reqRow.category);
      const validUntil = body.valid_until || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

      const { data: newPerson, error: pErr } = await supabase
        .from("persons")
        .insert({
          person_code: personCode,
          full_name: fullName,
          category,
          department: String(body.department || reqRow.purpose || "Approved Visitor"),
          phone: body.phone || reqRow.phone || null,
          registration_status: "REGISTERED",
          access_status: accessStatus,
          enrollment_status: reqRow.face_storage_path && (body.face_embedding || parsedNotes.face_embedding) ? "PENDING" : "COMPLETED",
          creation_source: "ADMIN_CREATED",
          created_by_id: reqRow.submitted_by_guard_id,
          created_by_name: `Approved from ${reqRow.request_code} (${reqRow.submitted_by_guard_name})`,
          registration_notes: parsedNotes.text || reqRow.purpose || null,
          valid_from: new Date().toISOString(),
          valid_until: validUntil,
        })
        .select()
        .single();

      if (pErr || !newPerson) return jsonResponse({ error: pErr?.message || "Failed creating person" }, 500);

      await supabase.from("access_permissions").insert({
        person_id: newPerson.id,
        permitted_gates: Array.isArray(body.permitted_gates) && body.permitted_gates.length > 0
          ? body.permitted_gates
          : ["G-01", "G-02", "G-03", "G-04"],
        allowed_directions: ["ENTRY", "EXIT"],
        valid_from: new Date().toISOString(),
        valid_until: validUntil,
        is_active: true,
      });

      const embToUse = body.face_embedding || parsedNotes.face_embedding;
      if (reqRow.face_storage_path && embToUse) {
        await enrollPhotoAndBiometric(supabase, {
          personId: newPerson.id,
          personCode,
          actorId: actor.session.employee_id,
          existingStoragePath: reqRow.face_storage_path,
          embedding: embToUse,
          qualityScore: parsedNotes.quality_score ?? 0.88,
          width: parsedNotes.width ?? 640,
          height: parsedNotes.height ?? 640,
          captureMethod: "MOBILE_GUARD",
          isPrimary: true,
        });
      }

      const normPlate = normalizePlate(body.vehicle_plate || reqRow.vehicle_plate);
      if (normPlate) {
        const { data: existingVeh } = await supabase
          .from("vehicles")
          .select("*")
          .eq("normalized_plate", normPlate)
          .maybeSingle();
        let vehId = existingVeh?.id;
        if (!vehId) {
          const { data: createdVeh } = await supabase
            .from("vehicles")
            .insert({
              license_plate: normPlate,
              normalized_plate: normPlate,
              vehicle_type: normalizeVehicleType(body.vehicle_type || reqRow.vehicle_type),
              storage_path: reqRow.vehicle_storage_path || null,
              ownership_details: `${fullName} (${personCode})`,
              is_authorized: true,
              valid_until: validUntil,
            })
            .select()
            .single();
          vehId = createdVeh?.id;
        }
        if (vehId) {
          await supabase
            .from("person_vehicle_mapping")
            .upsert({ person_id: newPerson.id, vehicle_id: vehId, is_primary: true }, { onConflict: "person_id,vehicle_id" });
        }
      }

      const { data: updatedReq } = await supabase
        .from("registration_requests")
        .update({
          status: "APPROVED",
          reviewed_by_admin_id: actor.session.employee_id,
          review_notes: body.review_notes || "Approved by Administrator",
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", reqRow.id)
        .select()
        .single();

      await createNotification(supabase, {
        recipient_role: "GUARD",
        recipient_user_id: reqRow.submitted_by_guard_id,
        title: "Registration Approved",
        message: `${fullName} (${personCode}) approved and added to central database.`,
        type: "REQUEST_APPROVED",
        severity: "LOW",
        metadata: { person_code: personCode, request_code: reqRow.request_code },
      });

      await writeAuditLog(
        supabase,
        { id: actor.session.employee_id, email: actor.session.email, role: "ADMIN" },
        "REGISTRATION_REQUEST_APPROVED",
        "registration_requests",
        reqRow.request_code,
        { person_code: personCode, vehicle_plate: normPlate || null },
      );

      await broadcastEvent(supabase, "registration.request.approved", {
        request_code: reqRow.request_code,
        person_id: newPerson.id,
        person_code: personCode,
      });
      await broadcastEvent(supabase, "person.created", { person_id: newPerson.id, person_code: personCode });

      const { data: freshApproved } = await supabase.from("persons").select("*").eq("id", newPerson.id).single();
      const [hydratedPerson] = await hydratePersons(supabase, [freshApproved ?? newPerson]);
      return jsonResponse({ request: updatedReq, person: hydratedPerson });
    }

    // REAL-TIME ANALYTICS DASHBOARD
    if (req.method === "GET" && (path === "/analytics/dashboard" || path === "/dashboard/metrics")) {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);

      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);
      const startIso = startOfDay.toISOString();

      const [
        totalPeopleRes,
        authorizedPeopleRes,
        suspendedPeopleRes,
        failedEnrollmentRes,
        totalVehiclesRes,
        activeGuardsRes,
        pendingReqRes,
        todayLogsRes,
        todayVerifsRes,
        gatesRes,
        recentActivityRes,
      ] = await Promise.all([
        supabase.from("persons").select("*", { count: "exact", head: true }),
        supabase.from("persons").select("*", { count: "exact", head: true }).in("access_status", ["AUTHORIZED", "TEMPORARY"]),
        supabase.from("persons").select("*", { count: "exact", head: true }).in("access_status", ["SUSPENDED", "DENIED"]),
        supabase.from("persons").select("*", { count: "exact", head: true }).eq("enrollment_status", "FAILED"),
        supabase.from("vehicles").select("*", { count: "exact", head: true }),
        supabase.from("guards").select("*", { count: "exact", head: true }).eq("is_active", true).eq("account_status", "ACTIVE"),
        supabase.from("registration_requests").select("*", { count: "exact", head: true }).in("status", ["PENDING_APPROVAL", "ADDITIONAL_INFO_REQUIRED"]),
        supabase.from("entry_exit_logs").select("event_type, guard_decision, gate_code, timestamp").gte("timestamp", startIso),
        supabase.from("verification_results").select("status, access_decision, gate_id, created_at").gte("created_at", startIso),
        supabase.from("gate_locations").select("*").order("gate_code"),
        supabase.from("verification_results").select("*").order("created_at", { ascending: false }).limit(25),
      ]);

      const todayLogs = todayLogsRes.data ?? [];
      const todayVerifs = todayVerifsRes.data ?? [];
      const entriesToday = todayLogs.filter((l) => l.event_type === "ENTRY" && l.guard_decision !== "DENY_ENTRY").length;
      const exitsToday = todayLogs.filter((l) => l.event_type === "EXIT").length;
      const failedAttempts = todayVerifs.filter((v) => v.status !== "VERIFIED").length;
      const verifiedToday = todayVerifs.filter((v) => v.status === "VERIFIED").length;

      return jsonResponse({
        total_registered_people: totalPeopleRes.count ?? 0,
        authorized_people: authorizedPeopleRes.count ?? 0,
        suspended_people: suspendedPeopleRes.count ?? 0,
        failed_enrollments: failedEnrollmentRes.count ?? 0,
        total_vehicles: totalVehiclesRes.count ?? 0,
        active_guards: activeGuardsRes.count ?? 0,
        pending_registration_requests: pendingReqRes.count ?? 0,
        entries_today: entriesToday,
        exits_today: exitsToday,
        verifications_today: todayVerifs.length,
        verified_today: verifiedToday,
        failed_verification_attempts: failedAttempts,
        gates: gatesRes.data ?? [],
        recent_verifications: recentActivityRes.data ?? [],
      });
    }

    // NOTIFICATIONS & AUDIT LOGS
    if (req.method === "GET" && path === "/notifications") {
      let query = supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(50);
      if (isGuard) {
        query = query.or(`recipient_user_id.eq.${actor.session.employee_id},recipient_role.eq.ALL`);
      }
      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    if (req.method === "PATCH" && path === "/notifications/read-all") {
      if (isAdmin) {
        await supabase.from("notifications").update({ is_read: true }).eq("recipient_role", "ADMIN");
      } else {
        await supabase.from("notifications").update({ is_read: true }).eq("recipient_user_id", actor.session.employee_id);
      }
      return jsonResponse({ ok: true });
    }

    if (req.method === "GET" && path === "/audit-logs") {
      if (!isAdmin) return jsonResponse({ error: "Forbidden: Admin privileges required" }, 403);
      const limit = Math.min(Number(url.searchParams.get("limit") || 100), 300);
      const { data, error } = await supabase
        .from("audit_logs")
        .select("*")
        .order("timestamp", { ascending: false })
        .limit(limit);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ items: data ?? [] });
    }

    return jsonResponse({ error: `Route not found: ${req.method} ${path}` }, 404);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Internal server error" },
      500,
    );
  }
});
