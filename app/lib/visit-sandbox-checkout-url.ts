// A Checkout URL is a temporary credential: use it only in the current page.
export function visitSandboxCheckoutUrl(value: unknown) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password
      || !/^\/(?:c\/)?pay\//.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}
