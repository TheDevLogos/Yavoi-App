import { communicationAllowed, communicationTtl, personalizeCommunication } from "./policy.js";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";

const url = Deno.env.get("SUPABASE_URL") || "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const vapidPublic = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY") || "";
const vapidPrivate = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY") || "";
const firebaseServiceAccountJson = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON") || "";
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

function b64url(value: Uint8Array | string) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function firebaseAccessToken() {
  const account = JSON.parse(firebaseServiceAccountJson || "{}");
  if (!account.project_id || !account.client_email || !account.private_key) throw Error("Firebase no está configurado.");
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const unsigned = `${head}.${claims}`;
  const pem = String(account.private_key).replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const bytes = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = b64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned))));
  const response = await fetch("https://oauth2.googleapis.com/token", { signal: AbortSignal.timeout(10000), method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }) });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw Error(`FCM_AUTH_${String(result.error || response.status)}`);
  return { projectId: String(account.project_id), token: String(result.access_token) };
}

function imageUrl(path: string | null) {
  if (!path) return undefined;
  return `${url}/storage/v1/object/public/yavoi-marketing/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function mapInBatches<T, R>(items: T[], batchSize: number, send: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    results.push(...await Promise.all(items.slice(offset, offset + batchSize).map(send)));
  }
  return results;
}

async function sendNative(token: string, credentials: { projectId: string; token: string }, message: Record<string, unknown>, app: string) {
  const image = imageUrl(message.image_path as string | null);
  const ttlSeconds = Math.min(message.demand_zone_id ? 300 : 86400, communicationTtl(String(message.ends_at)));
  const notification = { title: message.title, body: message.body, ...(image ? { image } : {}) };
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`, {
    method: "POST", signal: AbortSignal.timeout(10000),
    headers: { authorization: `Bearer ${credentials.token}`, "content-type": "application/json" },
    body: JSON.stringify({ ...(message.validate_only ? { validate_only: true } : {}), message: {
      token, notification,
      data: { target: "inbox", message_id: String(message.id), app },
      android: { priority: "HIGH", ttl: `${ttlSeconds}s`, notification: { channel_id: ["safety", "service", "payment"].includes(String(message.category)) ? "yavoi_safety" : "yavoi_updates", tag: `yavoi-communication-${message.id}`, ...(image ? { image } : {}) } },
      apns: { headers: { "apns-expiration": String(Math.floor(Date.now() / 1000) + ttlSeconds) }, payload: { aps: { "mutable-content": 1, sound: "default" } }, ...(image ? { fcm_options: { image } } : {}) },
    } }),
  });
  if (response.ok) return { ok: true, expired: false, error: "" };
  const failure = await response.json().catch(() => ({}));
  const code = failure.error?.details?.find((detail: { errorCode?: string }) => detail.errorCode)?.errorCode || failure.error?.status || String(response.status);
  return { ok: false, expired: code === "UNREGISTERED", error: String(code) };
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  const allowedOrigins = new Set(["https://yavoi-pasajero.vercel.app", "https://yavoi-app.vercel.app", "https://localhost", "http://localhost"]);
  const corsHeaders = allowedOrigins.has(origin) ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-yavoi-communications-worker",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  } : { Vary: "Origin" };
  const json = (body: unknown, init: ResponseInit = {}) => Response.json(body, {
    ...init,
    headers: { ...Object.fromEntries(new Headers(init.headers)), ...corsHeaders },
  });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Método no permitido" }, { status: 405 });
  const workerToken = request.headers.get("x-yavoi-communications-worker") || "";
  if (workerToken) {
    const { data: verified, error } = await admin.rpc("verify_yavoi_communications_worker_token", { supplied_token: workerToken });
    if (error || verified !== true) return json({ error: "Trabajador no autorizado" }, { status: 401 });
  } else {
    const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
    const { data: authResult, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !authResult.user) return json({ error: "Sesión inválida" }, { status: 401 });
    let claims: Record<string, unknown> = {};
    try { claims = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { /* rejected below */ }
    const { data: operator } = await admin.from("profiles").select("role,suspended").eq("id", authResult.user.id).maybeSingle();
    if (claims.aal !== "aal2" || operator?.role !== "admin" || operator.suspended) return json({ error: "Operaciones requiere verificación en dos pasos" }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  if (body.action === "validate_fcm") {
    try {
      const credentials = await firebaseAccessToken();
      if (credentials.projectId !== "yavoi-4a7af") return json({error:"Proyecto Firebase incorrecto"},{status:409});
      const {data: devices,error} = await admin.from("native_push_tokens").select("id,token,app_id").in("app_id",["mx.yavoi.conductor","mx.yavoi.pasajero"]);
      if(error) return json({error:"No se pudieron consultar dispositivos"},{status:500});
      const results = await mapInBatches(devices || [], 10, async d => {
        try {
          const r=await sendNative(d.token,credentials,{id:"validation-only",title:"Verificación Yavoi!",body:"Validación técnica sin entrega.",category:"news",ends_at:new Date(Date.now()+3600000).toISOString(),validate_only:true},d.app_id);
          let removed = false;
          let cleanupError = false;
          if (body.prune_unregistered === true && r.error === "UNREGISTERED") {
            // Delete only the exact token FCM just rejected, preserving concurrent re-registration.
            const cleanup = await admin.from("native_push_tokens").delete().eq("id",d.id).eq("token",d.token).select("id");
            removed = !cleanup.error && Boolean(cleanup.data?.length);
            cleanupError = Boolean(cleanup.error);
          }
          return {app:d.app_id,ok:r.ok,error:r.error,removed,cleanup_error:cleanupError};
        } catch {return {app:d.app_id,ok:false,error:"NETWORK_ERROR"};}
      });
      return json({project_id:credentials.projectId,validate_only:true,sent:0,results});
    } catch {return json({error:"FCM_VALIDATION_AUTH_FAILED"},{status:502});}
  }
  const messageId = String(body.message_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return json({ error: "Mensaje inválido" }, { status: 400 });
  const { data: message, error: messageError } = await admin.from("communication_messages").select("id,audience,recipient_id,category,title,body,image_path,send_push,ends_at,is_system,demand_zone_id,demand_period_started_at").eq("id", messageId).maybeSingle();
  if (messageError) return json({ error: "No se pudo consultar el aviso" }, { status: 500 });
  if (!message || !message.send_push) return json({ error: "Trabajo no encontrado" }, { status: 404 });
  if (Date.parse(message.ends_at) <= Date.now()) return json({ error: "El mensaje ya no está vigente" }, { status: 409 });
  if (message.demand_zone_id || (message.is_system && message.title === "Demanda normalizada")) {
    const validity = await admin.rpc("yavoi_demand_message_valid", {target_message_id:messageId});
    if (validity.error) return json({error:"No se pudo verificar la vigencia de demanda"},{status:500});
    if (validity.data !== true) {
      await admin.from("communication_push_jobs").update({state:"complete",last_error:"Periodo de demanda terminado; aviso omitido",claim_token:null,claim_expires_at:null,updated_at:new Date().toISOString()}).eq("message_id",messageId);
      return json({ok:true,more:false,skipped:"demand_ended",delivered:0,failed:0});
    }
  }
  const { data: claim, error: claimError } = await admin.rpc("claim_yavoi_communications_push_job", { target_message_id: messageId });
  if (claimError) return json({ error: "No se pudo reservar el envío push" }, { status: 500 });
  if (!claim?.claimed) {
    if (claim?.not_found) return json({ error: "Trabajo no encontrado" }, { status: 404 });
    return json({ ok: true, more: false, processing: Boolean(claim?.processing), delivered: Number(claim?.delivered_count || 0), failed: Number(claim?.failed_count || 0) }, { status: claim?.complete ? 200 : 202 });
  }
  const job = {
    id: String(claim.job_id),
    claim_token: String(claim.claim_token),
    last_profile_id: claim.last_profile_id ? String(claim.last_profile_id) : null,
    delivered_count: Number(claim.delivered_count || 0),
    failed_count: Number(claim.failed_count || 0),
  };
  let query = admin.from("profiles").select("id,role,full_name").eq("suspended", false).in("role", ["passenger", "driver"]).order("id", { ascending: true }).limit(50);
  if (message.recipient_id) query = query.eq("id", message.recipient_id);
  else if (message.audience !== "all") query = query.eq("role", message.audience);
  if (job.last_profile_id) query = query.gt("id", job.last_profile_id);
  const { data: recipients, error: recipientsError } = await query;
  if (recipientsError) return json({ error: recipientsError.message }, { status: 500 });
  if (!recipients?.length) {
    const { data: completed, error: completeError } = await admin.from("communication_push_jobs")
      .update({ state: "complete", last_error: null, claim_token: null, claim_expires_at: null, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("claim_token", job.claim_token).select("id");
    if (completeError || !completed?.length) return json({ error: "El turno de envío venció; la cola lo reintentará." }, { status: 409 });
    return json({ ok: true, more: false, delivered: job.delivered_count, failed: job.failed_count });
  }
  const ids = recipients.map((item) => item.id);
  const [prefsResult, webResult, nativeResult] = await Promise.all([
    admin.from("communication_push_preferences").select("profile_id,marketing_enabled,demand_enabled").in("profile_id", ids),
    admin.from("device_push_subscriptions").select("id,profile_id,endpoint,p256dh,auth").in("profile_id", ids),
    admin.from("native_push_tokens").select("id,profile_id,token,app_id").in("profile_id", ids),
  ]);
  if (prefsResult.error || webResult.error || nativeResult.error) return json({ error: "No se pudieron consultar los dispositivos" }, { status: 500 });
  const preferences = new Map((prefsResult.data || []).map(row => [row.profile_id, row]));
  const allowed = new Set(recipients.filter(person => communicationAllowed(message, preferences.get(person.id), person.role)).map(person => person.id));
  const web = (webResult.data || []).filter((row) => allowed.has(row.profile_id));
  const native = (nativeResult.data || []).filter((row) => allowed.has(row.profile_id) && (row.app_id === "universal" || row.app_id === (recipients.find((person) => person.id === row.profile_id)?.role === "driver" ? "mx.yavoi.conductor" : "mx.yavoi.pasajero")));
  let delivered = 0;
  let failed = 0;
  const failures: string[] = [];
  if (web.length && vapidPublic && vapidPrivate) {
    webpush.setVapidDetails("mailto:soporte@yavoi.app", vapidPublic, vapidPrivate);
    const results = await mapInBatches(web, 20, async (subscription) => {
      try {
        const copy=personalizeCommunication(message,recipients.find(p=>p.id===subscription.profile_id));
        const payload=JSON.stringify({title:copy.title,body:copy.body,image:imageUrl(message.image_path),target:'inbox',tag:`yavoi-communication-${message.id}`,actions:[{action:'open',title:'Ver mensaje'}]});
        await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, { TTL: Math.min(message.demand_zone_id ? 300 : 86400, communicationTtl(message.ends_at)), urgency: "high", timeout: 10000 });
        return true;
      } catch (error) {
        if ([404, 410].includes(Number((error as { statusCode?: number }).statusCode))) await admin.from("device_push_subscriptions").delete().eq("id", subscription.id);
        return false;
      }
    });
    delivered += results.filter(Boolean).length;
    failed += results.filter((ok) => !ok).length;
  } else failed += web.length;
  if (native.length && firebaseServiceAccountJson) {
    try {
      const credentials = await firebaseAccessToken();
      const results = await mapInBatches(native, 20, async device => {
        try {
          const result = await sendNative(device.token, credentials, personalizeCommunication(message,recipients.find(p=>p.id===device.profile_id)), device.app_id);
          if (result.expired) await admin.from("native_push_tokens").delete().eq("id", device.id);
          if (!result.ok) failures.push(result.error);
          return result.ok;
        } catch { failures.push("FCM_NETWORK_ERROR"); return false; }
      });
      delivered += results.filter(Boolean).length;
      failed += results.filter((ok) => !ok).length;
    } catch (error) { failed += native.length; failures.push(error instanceof Error && /^FCM_AUTH_|^Firebase no está/.test(error.message) ? error.message : "FCM_CREDENTIAL_ERROR"); }
  } else if (native.length) { failed += native.length; failures.push("FIREBASE_NOT_CONFIGURED"); }
  const lastId = recipients.at(-1)?.id || job.last_profile_id;
  const more = recipients.length === 50 && !message.recipient_id;
  const { data: updated, error: updateError } = await admin.from("communication_push_jobs").update({
    last_profile_id: lastId,
    state: more ? "sending" : "complete",
    delivered_count: job.delivered_count + delivered,
    failed_count: job.failed_count + failed,
    last_error: failed ? `${failed} dispositivos sin entrega${failures.length ? `: ${[...new Set(failures)].join(", ")}` : " en este lote"}`
      : !delivered && !job.delivered_count && !more ? "Sin dispositivos habilitados: revisar permiso, registro y preferencias de la audiencia." : null,
    claim_token: null,
    claim_expires_at: null,
    updated_at: new Date().toISOString(),
  }).eq("id", job.id).eq("claim_token", job.claim_token).select("id");
  if (updateError || !updated?.length) return json({ error: "El turno de envío venció; la cola lo reintentará." }, { status: 409 });
  return json({ ok: true, more, delivered: job.delivered_count + delivered, failed: job.failed_count + failed });
});
