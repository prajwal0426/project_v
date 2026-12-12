const WEB_CLIENT_ID_PATTERN = /^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/i;
const PLACEHOLDER_PATTERN = /^(?:mock|replace|your|example|placeholder|test)(?:[-_]|$)/i;

export const GOOGLE_AUTH_CONFIGURATION_MESSAGE =
  'Google sign-in is unavailable. Configure VITE_GOOGLE_CLIENT_ID with a valid Google Web client ID.';

export function resolveGoogleClientId(value) {
  if (typeof value !== 'string') return '';
  const clientId = value.trim();
  if (!clientId || PLACEHOLDER_PATTERN.test(clientId) || !WEB_CLIENT_ID_PATTERN.test(clientId)) return '';
  return clientId;
}

export const googleClientId = resolveGoogleClientId(import.meta.env?.VITE_GOOGLE_CLIENT_ID);
