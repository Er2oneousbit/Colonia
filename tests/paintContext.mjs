/**
 * paintContext.mjs - a 2D canvas context that paints nothing, for tests that
 * only need art to run: every method is a no-op, gradients and text measures
 * give what the art asks of them.
 */
export function paintContext() {
  const noop = () => undefined;
  const has = {
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 0 }),
  };
  return new Proxy(has, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
}
