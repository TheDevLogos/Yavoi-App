import Stripe from "npm:stripe@23.3.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";
import {
  YAVOI_STRIPE_PLATFORM,
  YAVOI_STRIPE_PRODUCT,
  allocateStripeRefund,
  canonicalPaid,
  matchesYavoiStripeSale,
  safeStripeErrorShape,
  stripeCredentialsConfigured,
  stripeModeFromSecret,
} from "./stripeDomain.mjs";

const env = (name: string) => Deno.env.get(name) ?? "";
const supabaseUrl = env("SUPABASE_URL");
const appOrigin = env("YAVOI_APP_ORIGIN").replace(/\/$/, "");
const admin = createClient(supabaseUrl, env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

class PublicError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

function stripeMode(): "test" | "live" {
  const mode = stripeModeFromSecret(env("YAVOI_STRIPE_SECRET_KEY"));
  if (!mode) throw new PublicError("Stripe no está configurado para Yavoi!.", 503);
  return mode;
}

function assertConfigured() {
  if (!stripeCredentialsConfigured(env)) throw new PublicError("La configuración de Stripe para Yavoi! está incompleta.", 503);
  return stripeMode();
}

let client: Stripe | null = null;
function stripe() {
  if (!client) {
    client = new Stripe(env("YAVOI_STRIPE_SECRET_KEY"), {
      apiVersion: (env("YAVOI_STRIPE_API_VERSION") || "2026-11-18.endive") as Stripe.LatestApiVersion,
      appInfo: { name: "Yavoi!", version: "2.0.0", url: appOrigin },
      timeout: 15000,
      maxNetworkRetries: 2,
    });
  }
  return client;
}

function providerError(error: unknown, fallback: string): PublicError {
  console.error(JSON.stringify({ event: "yavoi_stripe_provider_error", ...safeStripeErrorShape(error) }));
  return new PublicError(fallback, 502);
}

async function service(action: string, data: Record<string, unknown> = {}) {
  const result = await admin.rpc("yavoi_stripe_service", { command: action, payload: data });
  if (result.error) {
    console.error(JSON.stringify({ event: "yavoi_stripe_storage_error", action, code: result.error.code ?? "unknown" }));
    if (result.error.code === "P0001") throw new PublicError(result.error.message, 409);
    if (result.error.code === "42501") throw new PublicError(result.error.message, 403);
    throw new PublicError("No se pudo actualizar el registro de Stripe.", 503);
  }
  return result.data;
}

function normalizeCharge(value: any) {
  if (!value?.id) throw new PublicError("Cobro Stripe no encontrado.", 404);
  return {
    ...value,
    amount_cents: Number(value.amount_cents),
    commission_cents: Number(value.commission_cents),
    commission_base_cents: Number(value.commission_base_cents),
    commission_vat_cents: Number(value.commission_vat_cents),
    isr_withholding_cents: Number(value.isr_withholding_cents),
    vat_withholding_cents: Number(value.vat_withholding_cents),
    application_fee_cents: Number(value.application_fee_cents),
    refunded_cents: Number(value.refunded_cents),
    fee_refunded_cents: Number(value.fee_refunded_cents),
    state_contribution_cents: Number(value.state_contribution_cents),
  };
}

function chargeOptions(charge: any): Stripe.RequestOptions {
  return charge.collection_model === "platform" ? {} : { stripeAccount: charge.stripe_account_id };
}
function chargeAccount(charge: any) { return charge.collection_model === "platform" ? "platform" : charge.stripe_account_id; }
function chargeFee(charge: any) { return charge.collection_model === "platform" ? 0 : charge.application_fee_cents; }

let retentionVerifiedUntil = 0;
async function assertPlatformRetention(charge: any) {
  if (charge.collection_model !== "platform" || Date.now() < retentionVerifiedUntil) return;
  const settings: any = await stripe().balanceSettings.retrieve();
  if (settings.payments?.payouts?.schedule?.interval !== "manual") {
    throw new PublicError("Los pagos electrónicos están temporalmente en preparación. Contacta a Operaciones.", 503);
  }
  retentionVerifiedUntil = Date.now() + 30000;
}

async function refreshRecipient(accountId: string) {
  const account: any = await stripe().accounts.retrieve(accountId);
  let v2: any = await (stripe().v2.core.accounts as any).retrieve(accountId, { include: ["configuration.recipient", "defaults"] });
  if (!v2.configuration?.recipient) {
    v2 = await (stripe().v2.core.accounts as any).update(accountId, {
      dashboard: v2.dashboard, defaults: { responsibilities: {
        fees_collector: v2.defaults.responsibilities.fees_collector,
        losses_collector: v2.defaults.responsibilities.losses_collector,
      } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      include: ["configuration.recipient", "defaults"],
    });
  }
  const balanceSettings: any = await stripe().balanceSettings.retrieve({}, { stripeAccount: accountId });
  if (balanceSettings.payments?.payouts?.schedule?.interval !== "manual") {
    await stripe().balanceSettings.update({ payments: { payouts: { schedule: { interval: "manual" } } } }, { stripeAccount: accountId });
  }
  const verified: any = await stripe().accounts.retrieve(accountId);
  const verifiedSettings: any = await stripe().balanceSettings.retrieve({}, { stripeAccount: accountId });
  return { ...verified, manual_payouts_verified: verifiedSettings.payments?.payouts?.schedule?.interval === "manual",
    recipient_transfers_active: v2.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active" };
}

function accountFlags(account: any, deactivate = false) {
  const due = account?.requirements?.currently_due ?? account?.requirements?.past_due ?? [];
  return {
    active: deactivate ? false : !account?.deleted,
    transfers_enabled: Boolean(account?.recipient_transfers_active),
    payout_schedule_manual: Boolean(account?.manual_payouts_verified),
    charges_enabled: Boolean(account?.charges_enabled),
    payouts_enabled: Boolean(account?.payouts_enabled),
    details_submitted: Boolean(account?.details_submitted),
    requirements_due: Array.isArray(due) ? due.slice(0, 30).map((item: unknown) => String(item).slice(0, 80)) : [],
    disabled_reason: String(account?.requirements?.disabled_reason ?? "").slice(0, 300),
  };
}

async function authenticate(req: Request): Promise<{ user: any; client: SupabaseClient }> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  if (!token) throw new PublicError("Inicia sesión para continuar.", 401);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new PublicError("Inicia sesión para continuar.", 401);
  const key = env("SUPABASE_ANON_KEY") || env("SUPABASE_PUBLISHABLE_KEY");
  return {
    user: data.user,
    client: createClient(supabaseUrl, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } }),
  };
}

function configuredForEnvironment(profile: any, mode: "test" | "live") {
  return (profile.environment === "production") === (mode === "live");
}

async function ensureConnectedAccount(user: any, mode: "test" | "live") {
  assertConfigured();
  const existing = await service("account_get", { user_id: user.id });
  if (existing?.stripe_account_id) {
    const account = await refreshRecipient(existing.stripe_account_id);
    await service("account_update", { stripe_account_id: account.id, livemode: mode === "live", ...accountFlags(account) });
    return existing;
  }
  if (!user.email) throw new PublicError("Agrega un correo a tu cuenta antes de conectar Stripe.", 422);
  const displayName = String(user.user_metadata?.full_name ?? user.user_metadata?.name ?? user.email.split("@")[0] ?? "Conductor").slice(0, 100);
  let created: any;
  let account: any;
  try {
    created = await (stripe().v2.core.accounts as any).create({
      contact_email: user.email,
      display_name: displayName,
      identity: { country: "mx" },
      dashboard: "none",
      defaults: { currency: "mxn", responsibilities: { fees_collector: "application", losses_collector: "application" } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      metadata: { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_driver_id: user.id },
      include: ["configuration.recipient", "defaults", "requirements"],
    }, { apiVersion: "2026-11-18.endive", idempotencyKey: `yavoi-driver-account-${user.id}-${mode}-recipient-v2` });
    const view = await refreshRecipient(created.id);
    account = { ...view, livemode: created.livemode };
  } catch (error) {
    if (error instanceof PublicError) throw error;
    throw providerError(error, "Stripe no pudo crear la cuenta de cobro del conductor.");
  }
  if (account.id !== created.id || Boolean(account.livemode) !== (mode === "live")) throw new PublicError("Stripe devolvió una cuenta de otro ambiente.", 502);
  return service("account_save", { user_id: user.id, stripe_account_id: account.id, ...accountFlags(account) });
}

function publicWallet(wallet: any) {
  return {
    profile_ready_for_payments: Boolean(wallet?.profile_ready),
    has_payment_method: Array.isArray(wallet?.methods) && wallet.methods.length > 0,
    payment_methods: Array.isArray(wallet?.methods) ? wallet.methods : [],
    default_payment_method_id: wallet?.default_method_id ?? null,
    active_electronic_trip: Boolean(wallet?.active_electronic_trip),
  };
}

async function ensurePlatformCustomer(user: any, mode: "test" | "live") {
  let wallet = await service("wallet_get", { user_id: user.id });
  if (wallet.customer_id) return wallet;
  if (!wallet.profile_ready) throw new PublicError("Completa tus datos generales, fotografía y aceptaciones del perfil antes de agregar una tarjeta.", 409);
  let customer: any;
  try {
    customer = await stripe().customers.create({
      email: user.email || undefined,
      name: String(user.user_metadata?.full_name ?? user.user_metadata?.name ?? "Pasajero Yavoi!").slice(0, 100),
      metadata: { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_user_id: user.id },
    }, { idempotencyKey: `yavoi-customer-${user.id}-${mode}-v1` });
  } catch (error) {
    throw providerError(error, "No se pudo preparar tu cuenta de pago electrónico.");
  }
  if (!/^cus_[A-Za-z0-9]+$/.test(customer?.id ?? "") || Boolean(customer.livemode) !== (mode === "live")) throw new PublicError("El servicio devolvió una cuenta de pago electrónico inválida.", 502);
  await service("customer_save", { user_id: user.id, provider_customer_id: customer.id, livemode: mode === "live" });
  wallet = await service("wallet_get", { user_id: user.id });
  return wallet;
}

async function syncElectronicWallet(user: any, mode: "test" | "live") {
  let wallet = await service("wallet_get", { user_id: user.id });
  if (!wallet.customer_id) return wallet;
  let methods: any = { data: [] };
  try {
    methods = await stripe().paymentMethods.list({ customer: wallet.customer_id, type: "card", limit: 30 });
  } catch (error) {
    throw providerError(error, "No se pudieron consultar tus métodos de pago electrónicos.");
  }
  const list = (methods.data ?? []).map((method: any) => ({
    id: method.id, brand: method.card?.brand ?? "card", last4: method.card?.last4 ?? "", exp_month: method.card?.exp_month,
    exp_year: method.card?.exp_year, funding: method.card?.funding ?? "", created: method.created,
  }));
  wallet = await service("payment_methods_sync", { user_id: user.id, methods: list, livemode: mode === "live" });
  return wallet;
}

async function beginElectronicSetup(user: any, mode: "test" | "live", requestKey: string) {
  const customer = await ensurePlatformCustomer(user, mode);
  if (!/^[0-9a-f-]{36}$/i.test(requestKey)) throw new PublicError("Solicitud de alta inválida.", 400);
  let setup: any = await service("setup_begin", { user_id: user.id, request_key: requestKey });
  if (setup.provider_session_id && setup.checkout_url && Date.parse(setup.expires_at) > Date.now()) return { url: setup.checkout_url };
  const metadata = { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_user_id: user.id, yavoi_setup_id: setup.id };
  let session: any;
  try {
    session = await stripe().checkout.sessions.create({
      mode: "setup", allowed_payment_method_types: ["card"], currency: "mxn", customer: customer.customer_id,
      setup_intent_data: { metadata }, metadata,
      success_url: `${appOrigin}/stripe-return?app=passenger&electronic_setup=success&setup_session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appOrigin}/stripe-return?app=passenger&electronic_setup=cancelled`, locale: "es-419",
    } as any, { idempotencyKey: `yavoi-setup-${setup.id}-checkout-v3` });
  } catch (error) {
    throw providerError(error, "No se pudo abrir el alta segura de pago electrónico.");
  }
  if (Boolean(session.livemode) !== (mode === "live") || !/^https:\/\//.test(session.url ?? "") || !/^cs_(test|live)_[A-Za-z0-9]+$/.test(session.id ?? "")) throw new PublicError("El alta de pago electrónico devolvió una sesión inválida.", 502);
  await service("setup_saved", { user_id: user.id, setup_id: setup.id, session_id: session.id, url: session.url, expires_at: new Date(Number(session.expires_at) * 1000).toISOString() });
  return { url: session.url };
}

async function completeElectronicSetup(user: any, mode: "test" | "live", sessionId: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) throw new PublicError("Enlace de alta inválido.", 400);
  const wallet = await service("wallet_get", { user_id: user.id });
  if (!wallet.customer_id) throw new PublicError("Esta alta no pertenece a tu cuenta.", 403);
  let session: any;
  try { session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent"] }); }
  catch (error) { throw providerError(error, "No se pudo confirmar el alta. Vuelve a consultar desde tu perfil."); }
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (session.mode !== "setup" || Boolean(session.livemode) !== (mode === "live") || customerId !== wallet.customer_id ||
      session.metadata?.platform !== YAVOI_STRIPE_PLATFORM || session.metadata?.product !== YAVOI_STRIPE_PRODUCT ||
      session.metadata?.yavoi_user_id !== user.id) throw new PublicError("Esta alta no pertenece a tu cuenta.", 403);
  const intent = session.setup_intent;
  if (session.status !== "complete" || !intent || typeof intent !== "object" || intent.status !== "succeeded") {
    return { completed: false, ...publicWallet(wallet) };
  }
  const intentCustomer = typeof intent.customer === "string" ? intent.customer : intent.customer?.id;
  if (intentCustomer !== wallet.customer_id || Boolean(intent.livemode) !== (mode === "live")) throw new PublicError("El alta no corresponde a tu cuenta.", 403);
  const synced = await syncElectronicWallet(user, mode);
  return { completed: true, ...publicWallet(synced) };
}

function canonicalFromSession(session: any, accountId: string) {
  const intent = session?.payment_intent && typeof session.payment_intent === "object" ? session.payment_intent : null;
  const charge = intent?.latest_charge && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  return {
    accountId,
    livemode: Boolean(session?.livemode),
    sessionId: String(session?.id ?? ""),
    metadataChargeId: typeof session?.metadata?.yavoi_charge_id === "string" ? session.metadata.yavoi_charge_id : null,
    metadataPlatform: typeof session?.metadata?.platform === "string" ? session.metadata.platform : null,
    metadataProduct: typeof session?.metadata?.product === "string" ? session.metadata.product : null,
    paymentIntentId: typeof session?.payment_intent === "string" ? session.payment_intent : intent?.id ?? null,
    paymentIntentStatus: String(intent?.status ?? ""),
    paymentStatus: String(session?.payment_status ?? "unpaid"),
    sessionStatus: String(session?.status ?? "open"),
    amountTotal: Number.isInteger(session?.amount_total) ? session.amount_total : null,
    amountReceived: Number.isInteger(intent?.amount_received) ? intent.amount_received : null,
    currency: typeof session?.currency === "string" ? session.currency : null,
    applicationFeeAmount: Number.isInteger(intent?.application_fee_amount) ? intent.application_fee_amount : null,
    chargeId: charge?.id ?? null,
    providerCharge: charge,
  };
}

async function applyProviderCosts(charge: any, intent: any) {
  if (charge.provider_cost_verified_at && charge.funds_available_at || !["paid", "partially_refunded", "refunded", "disputed"].includes(charge.state) || !intent?.id) return;
  try {
    const fresh: any = await stripe().paymentIntents.retrieve(intent.id, { expand: ["latest_charge.balance_transaction"] }, chargeOptions(charge));
    const providerCharge = fresh.latest_charge && typeof fresh.latest_charge === "object" ? fresh.latest_charge : null;
    const transaction = providerCharge?.balance_transaction && typeof providerCharge.balance_transaction === "object" ? providerCharge.balance_transaction : null;
    if (!transaction || transaction.currency !== "mxn" || !Number.isInteger(transaction.fee) || !Number.isInteger(transaction.net)) return;
    await service("cost_update", { charge_id: charge.id, provider_fee_cents: transaction.fee, net_received_cents: transaction.net, available_on: transaction.available_on });
  } catch (error) {
    console.error(JSON.stringify({ event: "yavoi_stripe_cost_pending", chargeId: charge.id, ...safeStripeErrorShape(error) }));
  }
}

async function reconcileCharge(chargeValue: any, forcedSessionId?: string) {
  const charge = normalizeCharge(chargeValue);
  const sessionId = forcedSessionId ?? charge.latest_session_id;
  if (!sessionId) return null;
  let session: any;
  try {
    session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge.balance_transaction"] }, chargeOptions(charge));
  } catch (error) {
    throw providerError(error, "No se pudo consultar el pago en Stripe. Intenta actualizar.");
  }
  const state = canonicalFromSession(session, chargeAccount(charge));
  const comparable = { ...charge, livemode: Boolean(charge.livemode), stripe_account_id: chargeAccount(charge) };
  if (!matchesYavoiStripeSale(comparable, state)) {
    console.error(JSON.stringify({ event: "yavoi_stripe_payment_mismatch", chargeId: charge.id, sessionId, paid: state.paymentStatus === "paid" }));
    throw new PublicError("Stripe devolvió datos que no coinciden con el viaje. No se acreditó el pago.", 409);
  }
  const paid = canonicalPaid(state);
  const result = await service("payment_apply", {
    charge_id: charge.id,
    account_id: state.accountId,
    livemode: state.livemode,
    session_id: state.sessionId,
    payment_intent_id: state.paymentIntentId,
    provider_charge_id: state.chargeId,
    amount_total: state.amountTotal,
    amount_received: state.amountReceived,
    currency: state.currency,
    application_fee_amount: state.applicationFeeAmount,
    session_status: state.sessionStatus,
    payment_status: state.paymentStatus,
    payment_intent_status: state.paymentIntentStatus,
    paid,
  });
  if (paid) await applyProviderCosts({ ...charge, state: "paid" }, session.payment_intent);
  return result;
}

async function reconcileRefund(chargeValue: any, providerChargeId: string) {
  const charge = normalizeCharge(chargeValue);
  let providerCharge: any;
  try {
    providerCharge = await stripe().charges.retrieve(providerChargeId, { expand: ["application_fee"] }, chargeOptions(charge));
  } catch (error) {
    throw providerError(error, "No se pudo verificar el reembolso en Stripe.");
  }
  const refunded = Number(providerCharge.amount_refunded) || 0;
  let feeRefunded = charge.collection_model === "platform" ? Math.round(charge.application_fee_cents * refunded / charge.amount_cents) : 0;
  const feeId = typeof providerCharge.application_fee === "string" ? providerCharge.application_fee : providerCharge.application_fee?.id;
  if (feeId && charge.collection_model !== "platform") {
    try {
      const fee: any = await stripe().applicationFees.retrieve(feeId, {}, chargeOptions(charge));
      feeRefunded = Number(fee.amount_refunded) || 0;
    } catch (error) {
      throw providerError(error, "No se pudo verificar la devolución de comisión y retenciones.");
    }
  }
  const before = allocateStripeRefund(charge, charge.refunded_cents, charge.fee_refunded_cents);
  const after = allocateStripeRefund(charge, refunded, feeRefunded);
  const delta = {
    commissionBaseCents: after.commissionBaseCents - before.commissionBaseCents,
    commissionVatCents: after.commissionVatCents - before.commissionVatCents,
    isrWithholdingCents: after.isrWithholdingCents - before.isrWithholdingCents,
    vatWithholdingCents: after.vatWithholdingCents - before.vatWithholdingCents,
  };
  if (Object.values(delta).some((value) => value < 0)) throw new PublicError("El reembolso acumulado disminuyó en Stripe.", 409);
  return service("refund_apply", { charge_id: charge.id, provider_charge_id: providerChargeId, livemode: charge.livemode, refunded_cents: refunded, fee_refunded_cents: feeRefunded, allocation_delta: delta });
}

function providerChargeId(intent: any): string | null {
  if (typeof intent?.latest_charge === "string") return intent.latest_charge;
  return typeof intent?.latest_charge?.id === "string" ? intent.latest_charge.id : null;
}

async function applyAutomaticIntent(chargeValue: any, intentValue: any, tripId: string) {
  const charge = normalizeCharge(chargeValue);
  const intent = typeof intentValue === "string"
    ? await stripe().paymentIntents.retrieve(intentValue, { expand: ["latest_charge.balance_transaction"] }, chargeOptions(charge))
    : intentValue;
  if (Boolean(intent.livemode) !== Boolean(charge.livemode) || intent.metadata?.yavoi_charge_id !== charge.id ||
      intent.metadata?.platform !== YAVOI_STRIPE_PLATFORM || intent.metadata?.product !== YAVOI_STRIPE_PRODUCT || intent.amount !== charge.amount_cents || String(intent.currency).toLowerCase() !== "mxn" || (intent.application_fee_amount ?? 0) !== chargeFee(charge)) {
    await service("autocharge_manual", { trip_id: tripId, charge_id: charge.id, code: "provider_mismatch", error: "El cobro automático no coincide con el viaje." });
    return;
  }
  if (intent.status === "succeeded") {
    const providerId = providerChargeId(intent);
    if (!providerId) {
      await service("autocharge_retry", { trip_id: tripId, error: "Stripe confirmó el pago sin identificador de cargo." });
      return;
    }
    await service("payment_apply", {
      charge_id: charge.id, account_id: chargeAccount(charge), livemode: charge.livemode, session_id: null,
      payment_intent_id: intent.id, provider_charge_id: providerId, amount_total: charge.amount_cents, amount_received: intent.amount_received,
      currency: "mxn", application_fee_amount: intent.application_fee_amount ?? 0, session_status: "complete", payment_status: "paid",
      payment_intent_status: "succeeded", paid: true,
    });
    await applyProviderCosts({ ...charge, state: "paid" }, intent);
    await service("autocharge_finish", { trip_id: tripId, status: "completed" });
    return;
  }
  if (intent.status === "processing") {
    await service("payment_apply", {
      charge_id: charge.id, account_id: chargeAccount(charge), livemode: charge.livemode, session_id: null,
      payment_intent_id: intent.id, amount_total: charge.amount_cents, amount_received: intent.amount_received ?? 0,
      currency: "mxn", application_fee_amount: intent.application_fee_amount ?? 0, session_status: "", payment_status: "",
      payment_intent_status: "processing", paid: false,
    });
    await service("autocharge_processed", { trip_id: tripId });
    return;
  }
  if (["requires_action", "requires_payment_method", "canceled"].includes(intent.status)) {
    if (intent.status === "requires_action") {
      try { await stripe().paymentIntents.cancel(intent.id, {}, chargeOptions(charge)); } catch { /* La recuperación hospedada verificará el estado antes de cobrar. */ }
    }
    await service("autocharge_manual", { trip_id: tripId, charge_id: charge.id, code: intent.status, error: "Tu banco solicita confirmar este pago. Completa el cobro desde el viaje." });
    return;
  }
  await service("autocharge_retry", { trip_id: tripId, error: `Pago automático pendiente (${intent.status}).` });
}

async function processAutocharge() {
  let jobs: any[] = [];
  try { jobs = await service("autocharge_batch"); } catch (error) { console.error(JSON.stringify({ event: "yavoi_autocharge_batch_failed", ...safeStripeErrorShape(error) })); return; }
  for (const job of jobs ?? []) {
    const tripId = String(job.trip_id);
    let charge: any = null;
    try {
      const material = await service("autocharge_material", { trip_id: tripId });
      if (!material?.customer_id || !material?.provider_payment_method_id) {
        await service("autocharge_finish", { trip_id: tripId, status: "failed", error: "El viaje no tiene una tarjeta o cuenta de pago electrónico asociada." });
        continue;
      }
      charge = normalizeCharge(await service("checkout_prepare", { user_id: material.passenger_id, trip_id: tripId }));
      if (["paid", "partially_refunded", "refunded", "disputed"].includes(charge.state)) { await service("autocharge_finish", { trip_id: tripId, status: charge.state === "paid" ? "completed" : "failed" }); continue; }
      if (charge.state === "action_required") { await service("autocharge_finish", { trip_id: tripId, status: "failed", error: charge.autocharge_error_message || "Se requiere confirmación manual." }); continue; }
      await assertPlatformRetention(charge);
      if (charge.payment_intent_id && ["processing", "pending"].includes(charge.state)) {
        await applyAutomaticIntent(charge, charge.payment_intent_id, tripId);
        continue;
      }
      let cloned: any = { id: material.provider_payment_method_id, type: "card" };
      if (charge.collection_model !== "platform") {
      try {
        cloned = await stripe().paymentMethods.create({
          customer: material.customer_id, payment_method: material.provider_payment_method_id,
          metadata: { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_charge_id: charge.id },
        } as any, { ...chargeOptions(charge), idempotencyKey: `yavoi-clone-${charge.id}` });
      } catch (error) {
        const shape = safeStripeErrorShape(error);
        const pendingIntent = (error as any)?.payment_intent;
        if (pendingIntent?.id && ["requires_action", "requires_confirmation"].includes(pendingIntent.status)) {
          try { await stripe().paymentIntents.cancel(pendingIntent.id, {}, chargeOptions(charge)); } catch { /* La recuperación verificará el estado. */ }
        }
        if (shape.type === "card_error" || shape.type === "invalid_request_error") {
          await service("autocharge_manual", { trip_id: tripId, charge_id: charge.id, code: shape.code || shape.type, error: "No se pudo usar tu tarjeta guardada. Actualízala o completa el pago." });
        } else await service("autocharge_retry", { trip_id: tripId, error: "No se pudo preparar la tarjeta. Reintentaremos automáticamente." });
        continue;
      }
      }
      if (cloned?.type !== "card" || !/^pm_[A-Za-z0-9]+$/.test(cloned?.id ?? "")) {
        await service("autocharge_manual", { trip_id: tripId, charge_id: charge.id, code: "invalid_clone", error: "La tarjeta guardada requiere actualización." });
        continue;
      }
      let intent: any;
      try {
        intent = await stripe().paymentIntents.create({
          amount: charge.amount_cents, currency: "mxn", payment_method: cloned.id, payment_method_types: ["card"],
          confirm: true, off_session: true,
          ...(charge.collection_model === "platform" ? { customer: material.customer_id } : { application_fee_amount: charge.application_fee_cents }),
          description: "Viaje Yavoi!", metadata: { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_charge_id: charge.id, yavoi_trip_id: tripId },
        } as any, { ...chargeOptions(charge), idempotencyKey: `yavoi-autocharge-${charge.id}` });
      } catch (error) {
        const shape = safeStripeErrorShape(error);
        if (shape.type === "card_error" || shape.type === "invalid_request_error") {
          await service("autocharge_manual", { trip_id: tripId, charge_id: charge.id, code: shape.code || shape.type, error: "Tu tarjeta no pudo completar el cobro automático. Confirma o actualiza tu método de pago." });
        } else await service("autocharge_retry", { trip_id: tripId, error: "No se pudo confirmar el cobro automático. Reintentaremos automáticamente." });
        continue;
      }
      await applyAutomaticIntent(charge, intent, tripId);
    } catch (error) {
      console.error(JSON.stringify({ event: "yavoi_autocharge_failed", tripId, chargeId: charge?.id ?? null, ...safeStripeErrorShape(error) }));
      if (charge?.id) await service("autocharge_retry", { trip_id: tripId, error: "No se pudo conciliar el cobro automático. Reintentaremos." }).catch(() => {});
    }
  }
}

async function processEvent(event: any): Promise<boolean> {
  if (event.event_type.startsWith("payment_intent.")) {
    let charge = await service("charge_by_payment_intent", { payment_intent_id: event.object_id });
    const intent: any = await stripe().paymentIntents.retrieve(event.object_id, { expand: ["latest_charge.balance_transaction"] }, event.account_id === "platform" ? {} : event.account_id === "platform" ? {} : { stripeAccount: event.account_id });
    if (intent.metadata?.platform !== YAVOI_STRIPE_PLATFORM || intent.metadata?.product !== YAVOI_STRIPE_PRODUCT) return false;
    if (!charge?.id && /^[0-9a-f-]{36}$/i.test(intent.metadata?.yavoi_charge_id ?? "")) charge = await service("charge_get", { charge_id: intent.metadata.yavoi_charge_id });
    if (!charge?.id || charge.livemode !== event.livemode || chargeAccount(charge) !== event.account_id) return false;
    await applyAutomaticIntent(charge, intent, charge.trip_id);
    return true;
  }
  if (event.event_type.startsWith("checkout.session.")) {
    const charge = await service("charge_by_session", { session_id: event.object_id });
    if (!charge?.id || charge.livemode !== event.livemode || chargeAccount(charge) !== event.account_id) return false;
    await reconcileCharge(charge, event.object_id);
    return true;
  }
  if (event.event_type === "charge.refunded") {
    const charge = await service("charge_by_provider_charge", { provider_charge_id: event.object_id, livemode: event.livemode });
    if (!charge?.id || chargeAccount(charge) !== event.account_id) return false;
    await reconcileRefund(charge, event.object_id);
    return true;
  }
  if (event.event_type.startsWith("charge.dispute.")) {
    let dispute: any;
    try {
      dispute = await stripe().disputes.retrieve(event.object_id, {}, event.account_id === "platform" ? {} : { stripeAccount: event.account_id });
    } catch (error) {
      throw providerError(error, "No se pudo consultar la disputa en Stripe.");
    }
    const providerChargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
    const charge = await service("charge_by_provider_charge", { provider_charge_id: providerChargeId, livemode: event.livemode });
    if (!charge?.id || chargeAccount(charge) !== event.account_id) return false;
    await service("dispute_apply", { charge_id: charge.id, provider_charge_id: providerChargeId, livemode: event.livemode, dispute_id: dispute.id, dispute_status: dispute.status });
    return true;
  }
  if (event.event_type === "account.updated" || (event.scope === "platform_v2" && event.event_type.startsWith("v2.core.account"))) {
    const known = await service("account_known", { stripe_account_id: event.account_id, livemode: event.livemode });
    if (!known?.known) return false;
    let account: any;
    try {
      account = await refreshRecipient(event.account_id);
    } catch (error) {
      throw providerError(error, "No se pudo actualizar la cuenta conectada.");
    }
    if (account.id !== event.account_id) throw new PublicError("La cuenta consultada no coincide.", 502);
    await service("account_update", { stripe_account_id: event.account_id, livemode: event.livemode, ...accountFlags(account, event.event_type === "v2.core.account.closed") });
    return true;
  }
  return false;
}

async function reconcilePlatform() {
  const batch = await service("platform_reconcile_batch");
  for (const row of batch ?? []) {
    try {
      let charge = normalizeCharge(await service("charge_get", { charge_id: row.id }));
      if (charge.latest_session_id && !["paid", "partially_refunded", "disputed"].includes(charge.state)) await reconcileCharge(charge);
      else if (charge.payment_intent_id && !["paid", "partially_refunded", "disputed"].includes(charge.state)) await applyAutomaticIntent(charge, charge.payment_intent_id, charge.trip_id);
      charge = normalizeCharge(await service("charge_get", { charge_id: row.id }));
      if (charge.provider_charge_id) {
        await applyProviderCosts(charge, { id: charge.payment_intent_id });
        const provider: any = await stripe().charges.retrieve(charge.provider_charge_id);
        if (provider.amount_refunded > charge.refunded_cents) await reconcileRefund(charge, provider.id);
        if (provider.disputed || charge.dispute_id) {
          const disputes: any = await stripe().disputes.list({ charge: provider.id, limit: 1 } as any);
          if (disputes.data[0]) await service("dispute_apply", { charge_id: charge.id, provider_charge_id: provider.id, livemode: charge.livemode, dispute_id: disputes.data[0].id, dispute_status: disputes.data[0].status });
        }
      }
    } catch (error) { console.error(JSON.stringify({ event: "yavoi_platform_reconcile_pending", chargeId: row.id, ...safeStripeErrorShape(error) })); }
    finally { await service("platform_checked", { charge_id: row.id }); }
  }
}

async function processPending() {
  const events = await service("inbox_batch");
  for (const event of events ?? []) {
    try {
      await processEvent(event);
      await service("inbox_done", { event_id: event.event_id });
    } catch (error) {
      console.error(JSON.stringify({ event: "yavoi_stripe_event_failed", eventId: event.event_id, eventType: event.event_type, ...safeStripeErrorShape(error) }));
      await service("inbox_fail", { event_id: event.event_id, error: error instanceof Error ? error.message : "Error de conciliación" });
    }
  }
}

async function webhook(req: Request) {
  const raw = await req.text();
  const signature = req.headers.get("stripe-signature") ?? "";
  if (!raw || !signature || !stripeCredentialsConfigured(env)) return new Response(null, { status: 400 });
  const destinations: [string, string][] = [
    ["connected", env("YAVOI_STRIPE_CONNECTED_WEBHOOK_SECRET")],
    ["platform", env("YAVOI_STRIPE_PLATFORM_WEBHOOK_SECRET")],
    ["platform_v2", env("YAVOI_STRIPE_V2_WEBHOOK_SECRET")],
  ];
  let event: any = null;
  let scope = "";
  for (const [candidateScope, secret] of destinations) {
    try {
      if (candidateScope === "connected") {
        event = await stripe().webhooks.constructEventAsync(raw, signature, secret, undefined, Stripe.createSubtleCryptoProvider());
      } else {
        try {
          event = await stripe().webhooks.constructEventAsync(raw, signature, secret, undefined, Stripe.createSubtleCryptoProvider());
        } catch {
          await stripe().webhooks.signature!.verifyHeaderAsync(
            raw, signature, secret, undefined, Stripe.createSubtleCryptoProvider(),
          );
          event = JSON.parse(raw);
        }
      }
      scope = candidateScope;
      break;
    } catch {
      event = null;
    }
  }
  if (!event?.id || !/^evt_[A-Za-z0-9]+$/.test(event.id)) return new Response(null, { status: 400 });
  if (Boolean(event.livemode) !== (stripeMode() === "live")) return new Response(null, { status: 400 });
  if (scope === "connected" && !/^acct_[A-Za-z0-9]+$/.test(event.account ?? "")) return new Response(null, { status: 400 });
  if (scope === "platform_v2" && event.account) return new Response(null, { status: 400 });
  if (scope === "platform_v2" && event.object !== "v2.core.event") return new Response(null, { status: 400 });

  const object = event.data?.object;
  const recognized = scope === "connected"
    ? event.type.startsWith("checkout.session.") || ["account.updated", "charge.refunded", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed"].includes(event.type)
    : scope === "platform" ? event.type === "account.updated" || event.type.startsWith("checkout.session.") || ["payment_intent.succeeded", "payment_intent.processing", "charge.refunded", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed"].includes(event.type)
    : ["v2.core.account.updated", "v2.core.account.closed"].includes(event.type) || event.type.startsWith("v2.core.account[");
  if (!recognized) return new Response(null, { status: 204 });
  let accountId = scope === "connected" ? event.account : scope === "platform" && event.type !== "account.updated" ? (event.account ?? "platform") : object?.id ?? event.related_object?.id;
  if (scope === "platform_v2") accountId = event.related_object?.type === "v2.core.account" ? event.related_object.id : "";
  if (accountId && accountId !== "platform") {
    const known = await service("account_known", { stripe_account_id: accountId, livemode: Boolean(event.livemode) });
    if (!known?.known) return new Response(null, { status: 204 });
  }
  await service("inbox_put", { event_id: event.id, event_type: event.type, scope, account_id: accountId, object_id: object?.id ?? accountId ?? "", livemode: Boolean(event.livemode) });
  await processPending();
  return new Response(null, { status: 200 });
}

function response(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
}

async function action(req: Request) {
  const { user, client: userClient } = await authenticate(req);
  let body: any;
  try { body = await req.json(); } catch { throw new PublicError("Solicitud inválida.", 400); }
  const actionName = String(body?.action ?? "");
  const profileResult = await userClient.rpc("yavoi_stripe", { command: "profile", payload: {} });
  if (profileResult.error) throw new PublicError(profileResult.error.message, profileResult.error.code === "42501" ? 403 : 400);
  const profile = profileResult.data;
  const configured = stripeCredentialsConfigured(env);
  const mode = configured ? stripeMode() : null;
  const environmentMatches = Boolean(mode && configuredForEnvironment(profile, mode));

  if (actionName === "profile") {
    const wallet = await service("wallet_get", { user_id: user.id });
    return { ...profile, ...publicWallet(wallet), stripeConfigured: configured && environmentMatches, mode: environmentMatches ? mode : null, publishableKey: environmentMatches ? env("YAVOI_STRIPE_PUBLISHABLE_KEY") : null };
  }
  if (!configured || !environmentMatches || !mode) throw new PublicError("Stripe no corresponde al ambiente habilitado de Yavoi!.", 503);
  if (actionName === "complete_payment_method_setup") {
    return completeElectronicSetup(user, mode, String(body.sessionId ?? ""));
  }
  if (actionName === "refresh_connected_account") {
    const account = await service("account_get", { user_id: user.id });
    if (!account?.stripe_account_id) throw new PublicError("Aún no tienes una cuenta Stripe vinculada.", 409);
    const refreshed = await refreshRecipient(account.stripe_account_id);
    await service("account_update", { stripe_account_id: refreshed.id, livemode: mode === "live", ...accountFlags(refreshed) });
    const result = await userClient.rpc("yavoi_stripe", { command: "profile", payload: {} });
    if (result.error) throw new PublicError("No se pudo actualizar el estado de tu cuenta.", 503);
    return result.data;
  }
  if (actionName === "sync_payment_methods") {
    const wallet = await syncElectronicWallet(user, mode);
    return publicWallet(wallet);
  }
  if (actionName === "add_payment_method") {
    const requestKey = /^[0-9a-f-]{36}$/i.test(String(body.requestKey ?? "")) ? String(body.requestKey) : crypto.randomUUID();
    return beginElectronicSetup(user, mode, requestKey);
  }
  if (actionName === "default_payment_method") {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.methodId ?? ""))) throw new PublicError("Método de pago inválido.", 400);
    await service("payment_method_default", { user_id: user.id, method_id: body.methodId });
    return publicWallet(await service("wallet_get", { user_id: user.id }));
  }
  if (actionName === "remove_payment_method") {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.methodId ?? ""))) throw new PublicError("Método de pago inválido.", 400);
    const removed = await service("payment_method_remove", { user_id: user.id, method_id: body.methodId });
    try { await stripe().paymentMethods.detach(removed.provider_payment_method_id); } catch (error) { throw providerError(error, "No se pudo eliminar la tarjeta. Intenta de nuevo."); }
    return publicWallet(await syncElectronicWallet(user, mode));
  }
  if (actionName === "connect") {
    if (!profile.connect_available) throw new PublicError("Completa la validación fiscal y de conductor antes de vincular Stripe.", 409);
    return ensureConnectedAccount(user, mode);
  }
  if (actionName === "account_session") {
    if (!profile.connect_available) throw new PublicError("La cuenta conectada no está habilitada para este conductor.", 403);
    const account = await ensureConnectedAccount(user, mode);
    if(body.expectedAccountId && body.expectedAccountId!==account.stripe_account_id)throw new PublicError('Inicia sesión con el perfil de conductor vinculado a este enlace.',403);
    try {
      const session = await stripe().accountSessions.create({ account: account.stripe_account_id, components: { account_onboarding: { enabled: true }, account_management: { enabled: true }, notification_banner: { enabled: true }, ...(body.component === "documents" ? { documents: { enabled: true } } : {}) } as any });
      return { clientSecret: session.client_secret, publishableKey: env("YAVOI_STRIPE_PUBLISHABLE_KEY") };
    } catch (error) { throw providerError(error, "Stripe no pudo abrir tu cuenta de cobro."); }
  }
  if (actionName === "checkout") {
    const tripId = String(body.tripId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new PublicError("Viaje inválido.", 400);
    const charge = normalizeCharge(await service("checkout_prepare", { user_id: user.id, trip_id: tripId }));
    if (charge.livemode !== (mode === "live")) throw new PublicError("El viaje pertenece a otro ambiente de Stripe.", 409);
    await assertPlatformRetention(charge);
    const begun = await service("checkout_begin", { charge_id: charge.id });
    if (begun.busy) throw new PublicError("Estamos preparando el pago. Intenta de nuevo en unos segundos.", 409);
    if (begun.resume) return { url: begun.attempt.checkout_url, chargeId: charge.id };
    const sharedMetadata = { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_charge_id: charge.id, yavoi_trip_id: tripId };
    let session: any;
    try {
      session = await stripe().checkout.sessions.create({
        mode: "payment", allowed_payment_method_types: ["card"],
        line_items: [{ price_data: { currency: "mxn", unit_amount: charge.amount_cents, product_data: { name: "Viaje Yavoi!", description: "Servicio de transporte terrestre de pasajeros" } }, quantity: 1 }],
        client_reference_id: charge.id,
        metadata: sharedMetadata,
        payment_intent_data: { ...(charge.collection_model === "platform" ? {} : { application_fee_amount: charge.application_fee_cents }), description: "Viaje Yavoi!", metadata: sharedMetadata },
        success_url: `${appOrigin}/portal?stripe_return=1&trip_id=${tripId}&session_id={CHECKOUT_SESSION_ID}#trip/${tripId}`,
        cancel_url: `${appOrigin}/portal?stripe_cancelled=1&trip_id=${tripId}#trip/${tripId}`,
        expires_at: Math.floor(Date.parse(begun.attempt.expires_at) / 1000),
        locale: "es-419", submit_type: "pay",
      } as any, { ...chargeOptions(charge), idempotencyKey: `${begun.attempt.idempotency_key}-checkout-v2` });
    } catch (error) {
      if (["invalid_request_error", "StripeInvalidRequestError"].includes((error as any)?.type)) await service("checkout_failed", { attempt_id: begun.attempt.id });
      throw providerError(error, "Stripe no pudo iniciar el pago. Intenta de nuevo.");
    }
    if (session.livemode !== (mode === "live") || session.amount_total !== charge.amount_cents || session.currency !== "mxn" || !/^https:\/\//.test(session.url ?? "")) throw new PublicError("Stripe devolvió una sesión o importe distinto.", 502);
    await service("checkout_saved", { charge_id: charge.id, attempt_id: begun.attempt.id, session_id: session.id, checkout_url: session.url });
    return { url: session.url, chargeId: charge.id };
  }
  if (actionName === "sync") {
    const tripId = String(body.tripId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new PublicError("Viaje inválido.", 400);
    try { await processAutocharge(); } catch (error) { console.error(JSON.stringify({ event: "yavoi_autocharge_sync_error", tripId, ...safeStripeErrorShape(error) })); }
    const current = await userClient.rpc("yavoi_stripe", { command: "trip", payload: { trip_id: tripId } });
    if (current.error) throw new PublicError(current.error.message, 403);
    if (current.data?.id && ["pending", "processing", "action_required", "created", "failed", "expired"].includes(current.data.state)) {
      const charge = await service("charge_get", { charge_id: current.data.id });
      await reconcileCharge(charge);
    }
    const latest = await userClient.rpc("yavoi_stripe", { command: "trip", payload: { trip_id: tripId } });
    if (latest.error) throw new PublicError(latest.error.message, 403);
    return latest.data;
  }
  if (actionName === "refund" || actionName === "remittance_record") {
    const operations = await userClient.rpc("yavoi_stripe", { command: "operations", payload: {} });
    if (operations.error || !operations.data) throw new PublicError("Operaciones con verificación en dos pasos requerida.", 403);
    if (actionName === "remittance_record") return service("remittance_record", { ...body.record, user_id: user.id });
    if (!/^[0-9a-f-]{36}$/i.test(String(body.chargeId ?? "")) || !/^[0-9a-f-]{36}$/i.test(String(body.requestKey ?? ""))) throw new PublicError("Falta la clave idempotente del reembolso.", 400);
    const charge = normalizeCharge(await service("charge_get", { charge_id: body.chargeId }));
    if (!["paid", "partially_refunded"].includes(charge.state) || !charge.payment_intent_id) throw new PublicError("No hay un pago confirmado que reembolsar.", 409);
    const remaining = charge.amount_cents - charge.refunded_cents;
    const amount = Number.isSafeInteger(body.amountCents) ? body.amountCents : remaining;
    if (amount <= 0 || amount > remaining) throw new PublicError("Importe de reembolso inválido.", 400);
    try {
      const refund = await stripe().refunds.create({ payment_intent: charge.payment_intent_id, amount, ...(charge.collection_model === "platform" ? {} : { refund_application_fee: true }), reason: "requested_by_customer", metadata: { platform: YAVOI_STRIPE_PLATFORM, product: YAVOI_STRIPE_PRODUCT, yavoi_charge_id: charge.id, yavoi_request_key: body.requestKey } }, { ...chargeOptions(charge), idempotencyKey: `yavoi-refund-${charge.id}-${body.requestKey}` });
      await reconcileRefund(charge, charge.provider_charge_id);
      return { ok: true, refundId: refund.id, status: refund.status, message: "Stripe recibió el reembolso. El estado se actualizará al conciliar." };
    } catch (error) { throw providerError(error, "Stripe no pudo procesar el reembolso."); }
  }
  throw new PublicError("Acción Stripe no disponible.", 404);
}

function workerAuthorized(req: Request) {
  const supplied = req.headers.get("x-yavoi-worker") ?? req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  const expected = env("YAVOI_STRIPE_WORKER_SECRET");
  if (expected.length < 32 || supplied.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  return difference === 0;
}

async function configureWalletWebhooks() {
  const expectedUrl = `${supabaseUrl}/functions/v1/yavoi-stripe/webhook`;
  const endpoints = await stripe().webhookEndpoints.list({ limit: 100 });
  const required = ["account.updated", "checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired",
    "payment_intent.succeeded", "payment_intent.processing", "charge.refunded", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed"];
  const matching = endpoints.data.filter(endpoint => endpoint.url === expectedUrl);
  for (const endpoint of matching) {
    const enabled = endpoint.enabled_events.includes("*") ? ["*"] : [...new Set([...endpoint.enabled_events, ...required])];
    await stripe().webhookEndpoints.update(endpoint.id, { enabled_events: enabled as any, disabled: false });
  }
  const platform: any = await stripe().accounts.retrieve(null);
  const settings: any = await stripe().balanceSettings.retrieve();
  return { ok: matching.length > 0, endpoints: matching.map(e => e.id), platformId: platform.id,
    platformCountry: platform.country, platformPayoutSchedule: settings.payments?.payouts?.schedule?.interval,
    message: matching.length ? "Suscripciones de Yavoi actualizadas" : "No hay un destino v1 con la URL exacta de Yavoi" };
}

Deno.serve(async (req) => {
  const incoming = req.headers.get("Origin") ?? "";
  const allowed = [appOrigin, "https://localhost", "http://localhost", "capacitor://localhost", "ionic://localhost"];
  if (incoming && !allowed.includes(incoming)) return new Response(null, { status: 403 });
  const cors: Record<string, string> = incoming ? { "Access-Control-Allow-Origin": incoming, Vary: "Origin" } : {};
  if (req.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "webhook") { if (req.method !== "POST") return new Response(null, { status: 405 }); return await webhook(req); }
    if (route === "configure") {
      if (req.method !== "POST" || !workerAuthorized(req)) return response({ message: "No autorizado." }, 401, cors);
      return response(await configureWalletWebhooks(), 200, cors);
    }
    if (route === "reconcile") {
      if (req.method !== "POST" || !workerAuthorized(req)) return response({ message: "No autorizado." }, 401, cors);
      assertConfigured();
      const accounts = await service("recipient_accounts");
      for (const item of accounts ?? []) {
        try {
          const account = await refreshRecipient(item.stripe_account_id);
          await service("account_update", { stripe_account_id: account.id, livemode: stripeMode() === "live", ...accountFlags(account) });
        } catch (error) { console.error(JSON.stringify({ event: "yavoi_recipient_sync_pending", accountId: item.stripe_account_id, ...safeStripeErrorShape(error) })); }
      }
      await processPending(); await processAutocharge(); await reconcilePlatform();
      const payoutResponse = await fetch(`${supabaseUrl}/functions/v1/driver-payouts`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-yavoi-worker": env("YAVOI_STRIPE_WORKER_SECRET") },
        body: JSON.stringify({ action: "process" }),
      });
      if (!payoutResponse.ok) throw new PublicError("No se pudo ejecutar el trabajador de retiros", 503);
      return response({ ok: true }, 200, cors);
    }
    if (req.method !== "POST") return response({ message: "Método no permitido." }, 405, cors);
    return response(await action(req), 200, cors);
  } catch (error) {
    if (error instanceof PublicError) return response({ message: error.message }, error.status, cors);
    console.error(JSON.stringify({ event: "yavoi_stripe_unexpected_error", ...safeStripeErrorShape(error) }));
    return response({ message: "No se pudo completar la operación con Stripe. Intenta de nuevo." }, 500, cors);
  }
});

