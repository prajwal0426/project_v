import './env.js';

export function getAdminAuthConfig() {
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;

  if (!username || typeof password !== 'string' || !password.trim()) return null;
  return { username, password };
}

export function getAdminAuthConfigurationStatus() {
  return {
    usernameConfigured: Boolean(process.env.ADMIN_USERNAME?.trim()),
    passwordConfigured: typeof process.env.ADMIN_PASSWORD === 'string' && Boolean(process.env.ADMIN_PASSWORD.trim())
  };
}
