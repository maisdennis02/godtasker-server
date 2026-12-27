export const HEARD_FROM = ['google', 'play_store', 'friend', 'social', 'ai', 'other'];

const ASK_FOR_DAYS = 7;

// The client's note of where the visit came from, e.g. "google.com /missao".
export function signupSource(value) {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, 120) || null;
}

// Ask new accounts once how they found us; never pester older ones.
export function shouldAskHeardFrom(user) {
  if (user.heard_from || !user.createdAt) return false;
  return Date.now() - new Date(user.createdAt).getTime() < ASK_FOR_DAYS * 24 * 60 * 60 * 1000;
}
