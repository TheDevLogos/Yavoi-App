import {t as db} from './client-CjOFT06E.js';
async function call(action, body = {}) {
  const {data, error} = await db.functions.invoke('yavoi-stripe', {body: {action, ...body}});
  if (error || data?.error) throw new Error('No se pudo confirmar con Stripe. Abre tu perfil y vuelve a consultar.');
  return data;
}
const url = new URL(location.href);
const setup = url.searchParams.get('electronic_setup');
const sessionId = url.searchParams.get('setup_session_id');
const connect = url.searchParams.has('stripe_connect_return');
let feedback = '';
// Remove the success claim before the existing profile UI can trust the URL.
if (setup || connect) {
  url.searchParams.delete('electronic_setup'); url.searchParams.delete('setup_session_id');
  url.searchParams.delete('stripe_connect_return'); url.hash = 'profile';
  history.replaceState(null, '', url);
  if (setup === 'cancelled') feedback = 'Saliste del alta de tarjeta. Consulta tus tarjetas en el perfil antes de volver a intentarlo.';
  else try {
    if (connect) {
      const profile = await call('refresh_connected_account');
      feedback = profile.account?.status === 'connected'
        ? 'Tu cuenta Stripe está lista. Ya puedes continuar en Yavoi! Drive.'
        : 'Regresaste a Yavoi! Drive. Stripe aún está revisando tu cuenta o solicita información. Revisa los requisitos en tu perfil.';
    } else if (setup === 'success') {
      const result = await call('complete_payment_method_setup', {sessionId});
      feedback = result.completed
        ? 'Tarjeta guardada y confirmada con Stripe. Ya puedes continuar en Yavoi!.'
        : 'Stripe aún no confirma el alta de la tarjeta. Revisa tus métodos de pago en el perfil.';
    }
  } catch (error) { feedback = error.message; }
}
window.YavoiStripeReturn = {
  finishDriver() {
    const target = new URL(location.href);
    target.searchParams.set('stripe_connect_return', '1'); target.hash = 'profile';
    location.replace(target.href);
  },
};
if (feedback) {
  const show = () => {
    const root = document.querySelector('#page-content');
    if (!root || document.querySelector('[data-stripe-return-feedback]')) return;
    const message = document.createElement('p'); message.dataset.stripeReturnFeedback = '';
    message.className = 'panel'; message.setAttribute('role', 'status'); message.textContent = feedback;
    root.prepend(message);
  };
  new MutationObserver(show).observe(document.documentElement, {childList: true, subtree: true}); show();
}
