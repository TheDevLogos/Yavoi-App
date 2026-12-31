import {stripeReturnLinks} from './stripe-return-routing.mjs';
const status = document.querySelector('[role="status"]');
try {
  const links = stripeReturnLinks(location.search, location.origin);
  const button = document.querySelector('[data-return-app]');
  button.textContent = links.role === 'driver' ? 'Volver a Yavoi! Drive' : 'Volver a Yavoi! Pasajero';
  button.href = /Android/i.test(navigator.userAgent) ? links.intent : links.native;
  document.querySelector('[data-return-web]').href = links.web;
  status.textContent = 'Regresa a tu perfil. Yavoi! consultará en Stripe el resultado y actualizará tu cuenta.';
  if (/Android/i.test(navigator.userAgent) && !new URLSearchParams(location.search).has('manual')) {
    // Some browsers require a gesture; the visible button remains available.
    location.replace(links.intent);
  }
} catch (error) {
  status.textContent = error.message;
  document.querySelector('[data-return-app]').hidden = true;
}
