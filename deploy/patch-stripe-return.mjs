import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
if (!root) throw Error('Usage: node deploy/patch-stripe-return.mjs PRESERVED_DEPLOYMENT');
const original = fs.readFileSync(path.join(root, 'assets/portal-Cfsj2kSx.js'), 'utf8');
const before = 'd.setOnExit?.(()=>{l.remove(),r.textContent=`Verificación cerrada. Actualiza tu perfil para consultar el estado.`})';
const after = 'd.setOnExit?.(()=>{l.remove(),r.textContent=`Consultando el estado de tu cuenta en Stripe…`,window.YavoiStripeReturn.finishDriver()})';
if (original.split(before).length !== 2) throw Error('Expected one known embedded-onboarding exit handler');
let patched = original.replace(before, after);
// Legacy callback messages must also depend on an authenticated verification.
patched = patched.replace('d===`success`?`Tarjeta guardada. Ya puedes usar pago electrónico.`', 'd===`success`?`Consulta tus tarjetas para confirmar el alta.`');
fs.writeFileSync(path.join(root, 'assets/portal-stripe-return-v1.js'), patched);
for (const file of ['stripe-return-routing.mjs', 'stripe-return-page.js', 'stripe-return-client.js']) fs.copyFileSync(new URL(file, import.meta.url), path.join(root, 'assets', file));
fs.copyFileSync(new URL('stripe-return.html', import.meta.url), path.join(root, 'stripe-return.html'));
fs.writeFileSync(path.join(root, 'assets/operations-v5-entry.js'), 'import "./operations-enhancement-v5.js";\nawait import("./stripe-return-client.js");\nawait import("./portal-stripe-return-v1.js");\n');
const sw = path.join(root, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('yavoi-shell-v10-operations-v5', 'yavoi-shell-v11-stripe-return'));
