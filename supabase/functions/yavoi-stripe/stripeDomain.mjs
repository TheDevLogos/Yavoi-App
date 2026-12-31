// Contrato puro de Stripe Direct para Yavoi!. No contiene credenciales ni
// conoce clientes de otros productos. Los importes se conservan en centavos.
export const YAVOI_STRIPE_PLATFORM = "yavoi";
export const YAVOI_STRIPE_PRODUCT = "yavoi-viajes";
export const YAVOI_STRIPE_CURRENCY = "mxn";
export const YAVOI_CARD_MINIMUM_CENTS = 1000;
export const YAVOI_ISR_TRANSPORT_BPS = 210;
export const YAVOI_VAT_WITHHOLD_FRACTION_BPS = 5000;

export function stripeModeFromSecret(secret = "") {
  if (/^(sk|rk)_live_/.test(secret)) return "live";
  if (/^(sk|rk)_test_/.test(secret)) return "test";
  return null;
}

export function stripeModeFromPublishableKey(key = "") {
  if (/^pk_live_/.test(key)) return "live";
  if (/^pk_test_/.test(key)) return "test";
  return null;
}

export function stripeCredentialsConfigured(env) {
  const mode = stripeModeFromSecret(env("YAVOI_STRIPE_SECRET_KEY"));
  const requiredSecrets = [
    "YAVOI_STRIPE_CONNECTED_WEBHOOK_SECRET",
    "YAVOI_STRIPE_PLATFORM_WEBHOOK_SECRET",
    "YAVOI_STRIPE_V2_WEBHOOK_SECRET",
  ];
  return Boolean(
    mode &&
      mode === stripeModeFromPublishableKey(env("YAVOI_STRIPE_PUBLISHABLE_KEY")) &&
      requiredSecrets.every((name) => /^whsec_/.test(env(name) ?? "")) &&
      /^https:\/\//.test(env("YAVOI_APP_ORIGIN") ?? ""),
  );
}

export function normalizeRfc(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
}

// Comprueba estructura y dígito verificador. La verificación definitiva debe
// cotejarse con la constancia de situación fiscal antes de habilitar cobros.
export function validMexicanRfc(value) {
  const rfc = normalizeRfc(value);
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) return false;
  const dictionary = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";
  const body = rfc.slice(0, -1);
  if ([...body].some((letter) => !dictionary.includes(letter))) return false;
  let sum = 0;
  for (let index = 0; index < body.length; index += 1) {
    sum += dictionary.indexOf(body[index]) * (body.length - index + 1);
  }
  const remainder = 11 - (sum % 11);
  const expected = remainder === 11 ? "0" : remainder === 10 ? "A" : String(remainder);
  return rfc.endsWith(expected);
}

export function integerCents(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} no contiene un importe entero válido.`);
  return value;
}

export function roundedRate(cents, bps) {
  return Math.floor((cents * bps + 5000) / 10000);
}

/**
 * Toma exclusivamente el desglose final ya congelado por PostgreSQL. La
 * demanda, la espera, los ajustes y la propina ya están incorporados.
 */
export function buildStripeChargePlan({ breakdown, taxProfile, statePolicy = {}, livemode = false }) {
  if (!breakdown || typeof breakdown !== "object") throw new Error("El viaje no tiene un desglose final congelado.");
  const verifiedRfc = Boolean(
    taxProfile?.entity === "individual" &&
      taxProfile?.rfc_provided &&
      taxProfile?.verified_at &&
      validMexicanRfc(taxProfile?.rfc),
  );
  const amountCents = integerCents(breakdown.passenger_total_cents, "Total del viaje");
  const commissionCents = integerCents(breakdown.commission_cents, "Comisión Yavoi!");
  if (amountCents < YAVOI_CARD_MINIMUM_CENTS || amountCents > 300000) throw new Error("El total no puede cobrarse con Stripe.");

  const tipCents = integerCents(breakdown.tip_cents ?? 0, "Propina");
  const fareGrossCents = amountCents - tipCents;
  if (fareGrossCents < 0) throw new Error("La propina supera el total congelado.");
  const taxableBaseCents = integerCents(breakdown.taxable_base_cents ?? Math.floor((fareGrossCents + 8) / 16), "Base de IVA");
  const fareVatCents = integerCents(breakdown.fare_vat_cents ?? fareGrossCents - taxableBaseCents, "IVA del viaje");
  // La clasificación fiscal se toma del perfil validado al cobrar. Un RFC
  // capturado pero no acreditado no reduce la retención ni bloquea la cuenta.
  const isrBps = verifiedRfc ? YAVOI_ISR_TRANSPORT_BPS : 2000;
  const vatFractionBps = verifiedRfc ? YAVOI_VAT_WITHHOLD_FRACTION_BPS : 10000;
  const isrWithholdingCents = roundedRate(taxableBaseCents + tipCents, isrBps);
  const vatWithholdingCents = roundedRate(fareVatCents, vatFractionBps);

  const commissionBaseCents = integerCents(breakdown.commission_base_cents ?? Math.floor((commissionCents + 8) / 16), "Base de comisión");
  const commissionVatCents = integerCents(breakdown.commission_vat_cents ?? commissionCents - commissionBaseCents, "IVA de comisión");
  if (commissionBaseCents + commissionVatCents !== commissionCents) throw new Error("El IVA de la comisión no coincide con la comisión congelada.");
  const applicationFeeCents = commissionCents + isrWithholdingCents + vatWithholdingCents;
  if (applicationFeeCents + (breakdown.contractual_net_cents ?? 0) > amountCents && breakdown.contractual_net_cents != null) {
    // contractual_net puede incluir promociones financiadas aparte. No se usa para el cargo.
  }
  if (applicationFeeCents < 1 || applicationFeeCents >= amountCents) {
    throw new Error("La comisión y las retenciones no dejan un importe válido para depositar al conductor.");
  }

  let stateContributionCents = 0;
  if (statePolicy.enabled === true) {
    if (!statePolicy.authorization_reference || !Number.isInteger(statePolicy.rate_bps) || statePolicy.rate_bps < 0 || statePolicy.rate_bps > 5000) {
      throw new Error("La aportación estatal requiere autorización y tasa válidas.");
    }
    stateContributionCents = roundedRate(fareGrossCents, statePolicy.rate_bps);
  }
  return {
    amountCents,
    currency: "MXN",
    commissionCents,
    commissionBaseCents,
    commissionVatCents,
    isrWithholdingCents,
    vatWithholdingCents,
    applicationFeeCents,
    tipCents,
    stateContributionCents,
    statePolicy: {
      enabled: statePolicy.enabled === true,
      rate_bps: statePolicy.enabled === true ? statePolicy.rate_bps : 0,
      authorization_reference: statePolicy.enabled === true ? statePolicy.authorization_reference : "",
      effective_at: statePolicy.effective_at ?? null,
    },
    livemode: Boolean(livemode),
    withholdingStatus: verifiedRfc ? "rfc_verified_individual" : "no_verified_rfc",
    legalBasis: { isr: "LISR 113-A/113-C", isr_bps: isrBps, vat_withholding: "LIVA 1-A BIS/18-J", vat_fraction_bps: vatFractionBps },
  };
}

export function matchesYavoiStripeSale(charge, state) {
  return Boolean(
    charge?.stripe_account_id === state.accountId &&
    Boolean(charge.livemode) === Boolean(state.livemode) &&
    charge.id === state.metadataChargeId &&
    state.metadataPlatform === YAVOI_STRIPE_PLATFORM &&
    state.metadataProduct === YAVOI_STRIPE_PRODUCT &&
    charge.amount_cents === state.amountTotal &&
    String(state.currency ?? "").toLowerCase() === YAVOI_STRIPE_CURRENCY &&
    (state.paymentStatus !== "paid" || (charge.collection_model === "platform" ? 0 : charge.application_fee_cents) === (state.applicationFeeAmount ?? 0))
  );
}

export function canonicalPaid(state) {
  return Boolean(
    state.paymentStatus === "paid" &&
      state.sessionStatus === "complete" &&
      state.paymentIntentStatus === "succeeded" &&
      state.amountReceived === state.amountTotal &&
      /^pi_[A-Za-z0-9]+$/.test(state.paymentIntentId ?? "") &&
      /^ch_[A-Za-z0-9]+$/.test(state.chargeId ?? ""),
  );
}

/** Reparte una devolución real de Stripe entre los componentes ya retenidos. */
export function allocateStripeRefund(charge, refundedTotalCents, returnedFeeCents) {
  integerCents(refundedTotalCents, "Reembolso");
  integerCents(returnedFeeCents, "Comisión devuelta");
  if (refundedTotalCents > charge.amount_cents || returnedFeeCents > charge.application_fee_cents) throw new Error("La devolución excede el cargo original.");
  const weights = [charge.commission_base_cents, charge.commission_vat_cents, charge.isr_withholding_cents, charge.vat_withholding_cents];
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  if (returnedFeeCents > 0 && returnedFeeCents === charge.application_fee_cents) {
    return { commissionBaseCents: weights[0], commissionVatCents: weights[1], isrWithholdingCents: weights[2], vatWithholdingCents: weights[3] };
  }
  if (totalWeight === 0) throw new Error("El cargo no tiene componentes que devolver.");
  const exact = weights.map((weight) => (returnedFeeCents * weight) / totalWeight);
  const result = exact.map(Math.floor);
  let remainder = returnedFeeCents - result.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; remainder > 0; index = (index + 1) % order.length, remainder -= 1) result[order[index].index] += 1;
  return { commissionBaseCents: result[0], commissionVatCents: result[1], isrWithholdingCents: result[2], vatWithholdingCents: result[3] };
}

export function safeStripeErrorShape(error) {
  return {
    type: typeof error?.type === "string" ? error.type : "unknown",
    code: typeof error?.code === "string" ? error.code : null,
    param: typeof error?.param === "string" && /^[A-Za-z][A-Za-z0-9_\\[\\].]*$/.test(error.param) ? error.param : null,
    statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
    requestId: typeof error?.requestId === "string" ? error.requestId : null,
    ...(error?.code === 'invalid_fields' ? {
      field: typeof error.param === 'string' ? error.param : null,
      validation: String(error.message ?? '').replace(/(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9_]+/g, '[redacted]').slice(0, 700),
    } : {}),
  };
}

