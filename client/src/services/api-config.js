const API_PREFIX = '/api';

export function resolveApiBaseUrl(configuredBaseUrl) {
  const configured = typeof configuredBaseUrl === 'string' ? configuredBaseUrl.trim() : '';
  const baseUrl = (configured || API_PREFIX).replace(/\/+$/, '');

  if (!baseUrl || baseUrl === API_PREFIX || baseUrl.endsWith(API_PREFIX)) return baseUrl || API_PREFIX;
  return `${baseUrl}${API_PREFIX}`;
}
