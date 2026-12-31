// Fixed destinations: callers cannot supply a redirect origin, scheme or package.
export function stripeReturnLinks(search, origin = 'https://yavoi-app.vercel.app') {
  const input = new URLSearchParams(search);
  const role = input.get('app');
  if (!['passenger', 'driver'].includes(role)) throw new Error('Enlace de regreso inválido.');
  const query = new URLSearchParams();
  if (role === 'passenger') {
    const state = input.get('electronic_setup');
    const session = input.get('setup_session_id');
    if (state === 'cancelled') query.set('electronic_setup', 'cancelled');
    else if (state === 'success' && /^cs_(test|live)_[A-Za-z0-9]+$/.test(session || '')) {
      query.set('electronic_setup', 'success');
      query.set('setup_session_id', session);
    } else throw new Error('El enlace de alta está incompleto. Abre tu perfil para revisar tus tarjetas.');
  } else query.set('stripe_connect_return', '1');
  const packageName = role === 'passenger' ? 'mx.yavoi.pasajero' : 'mx.yavoi.conductor';
  const web = new URL('/portal', origin);
  web.search = query.toString(); web.hash = 'profile';
  const fallback = new URL('/stripe-return', origin);
  fallback.search = input.toString(); fallback.searchParams.set('manual', '1');
  return {
    role, web: web.href,
    native: `${packageName}://stripe-return/complete?${query}`,
    intent: `intent://stripe-return/complete?${query}#Intent;scheme=${packageName};package=${packageName};S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`,
  };
}
