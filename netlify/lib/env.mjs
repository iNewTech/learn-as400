// Environment access for the AI track functions. On Netlify (Functions v2)
// values come from Netlify.env; scripts and local runs fall back to
// process.env. Tests pass a plain object or a function instead, so nothing
// global is read while they run. Values are trimmed, and blank means unset.

const clean = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** Returns `(name) => string | undefined` for an object, a function or the platform. */
export function envReader(env) {
  if (typeof env === 'function') return (name) => clean(env(name));
  if (env && typeof env === 'object') return (name) => clean(env[name]);
  return (name) => clean(globalThis.Netlify?.env?.get(name) ?? process.env[name]);
}
