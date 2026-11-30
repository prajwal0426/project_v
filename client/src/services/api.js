const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
export const API_BASE_URL = (configuredApiBaseUrl || '/api').replace(/\/$/, '');

async function parseResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message = payload?.message || payload?.error || `Request failed (${response.status})`;
    throw new Error(message);
  }

  return payload;
}

export async function apiRequest(path, options = {}) {
  const { token, body, requestTimeoutMs, signal, ...requestOptions } = options;
  const headers = {
    ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...requestOptions.headers
  };
  const controller = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
    ? new AbortController()
    : null;
  let timedOut = false;
  let timeoutId;
  let abortHandler;

  if (controller && signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else {
      abortHandler = () => controller.abort(signal.reason);
      signal.addEventListener('abort', abortHandler, { once: true });
    }
  }
  if (controller) {
    timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs);
  }

  try {
    return await parseResponse(
      await fetch(`${API_BASE_URL}${path}`, {
        ...requestOptions,
        credentials: requestOptions.credentials ?? 'include',
        headers,
        signal: controller?.signal ?? signal,
        body: body instanceof FormData || typeof body === 'string' || body === undefined ? body : JSON.stringify(body)
      })
    );
  } catch (error) {
    if (timedOut) throw new Error('The request timed out. Please try again.');
    if (error instanceof TypeError) {
      throw new Error('API server is not reachable. Start the backend and try again.');
    }
    throw error;
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
    if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
  }
}

export const authApi = {
  session(token) {
    return apiRequest('/auth/session', { token });
  },
  legalRequirements() {
    return apiRequest('/auth/legal-requirements', { requestTimeoutMs: 10_000 });
  },
  startRegistrationOtp(body) {
    return apiRequest('/auth/registration-otp', { method: 'POST', body });
  },
  resendRegistrationOtp(body) {
    return apiRequest('/auth/registration-otp/resend', { method: 'POST', body });
  },
  acceptLegal(token, consent) {
    return apiRequest('/auth/legal-consent', { method: 'PATCH', token, body: consent });
  },
  login(role, credentials) {
    return apiRequest(`/auth/${role}/login`, { method: 'POST', body: credentials });
  },
  adminLogin(credentials) {
    return apiRequest('/auth/admin/login', { method: 'POST', body: credentials });
  },
  adminLogout(token) {
    return apiRequest('/auth/admin/logout', { method: 'POST', token });
  },
  register(role, formData) {
    return apiRequest(`/auth/${role}/register`, { method: 'POST', body: formData });
  },
  loginWithGoogle(tokenResponse) {
    return apiRequest('/auth/google', { method: 'POST', body: tokenResponse, requestTimeoutMs: 30_000 });
  }
};

export const dashboardApi = {
  get(role, token) {
    return apiRequest(`/dashboard/${role}`, { token });
  }
};

export const projectApi = {
  list() {
    return apiRequest('/projects');
  }
};

export const rankingApi = {
  list() {
    return apiRequest('/rankings');
  }
};

export const walletApi = {
  get(token) {
    return apiRequest('/wallet', { token });
  }
};

export const profileApi = {
  get(token) {
    return apiRequest('/profile', { token });
  },
  update(token, profile) {
    return apiRequest('/profile', { method: 'PATCH', token, body: profile });
  }
};

export const adminApi = {
  devices(token) {
    return apiRequest('/admin/devices', { token });
  },
  revokeDevice(deviceId, token) {
    return apiRequest(`/admin/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE', token });
  },
  listAccounts(kind, token, params = {}) {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')
    ).toString();
    return apiRequest(`/admin/${kind}${query ? `?${query}` : ''}`, { token });
  },
  getAccount(kind, id, token) {
    return apiRequest(`/admin/${kind}/${id}`, { token });
  },
  updateStatus(kind, id, token, body) {
    return apiRequest(`/admin/${kind}/${id}/status`, { method: 'PATCH', token, body });
  },
  updateRestrictions(kind, id, token, restrictions) {
    return apiRequest(`/admin/${kind}/${id}/restrictions`, { method: 'PATCH', token, body: { restrictions } });
  },
  forceLogout(kind, id, token) {
    return apiRequest(`/admin/${kind}/${id}/force-logout`, { method: 'POST', token });
  },
  requestPasswordReset(kind, id, token) {
    return apiRequest(`/admin/${kind}/${id}/password-reset`, { method: 'POST', token });
  },
  auditLogs(token) {
    return apiRequest('/admin/audit-logs', { token });
  }
};
