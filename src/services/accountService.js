async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(data?.error || `Request failed (${response.status})`);
    err.status = response.status;
    throw err;
  }
  return data;
}

export function fetchAuthMe() {
  return requestJson('/api/auth/me', { method: 'GET' });
}

export function registerAccount({ identifier, password, displayName }) {
  return requestJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ identifier, password, displayName }),
  });
}

export function loginAccount({ identifier, password }) {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier, password }),
  });
}

export function exchangeFirebaseToken({ idToken, displayName = '' }) {
  return requestJson('/api/auth/firebase', {
    method: 'POST',
    body: JSON.stringify({ idToken, displayName }),
  });
}

export function createAppAuthTicket({ idToken, displayName = '' }) {
  return requestJson('/api/auth/app-ticket', {
    method: 'POST',
    body: JSON.stringify({ idToken, displayName }),
  });
}

export function redeemAppAuthTicket({ ticket }) {
  return requestJson('/api/auth/app-ticket/redeem', {
    method: 'POST',
    body: JSON.stringify({ ticket }),
  });
}

export function resetPasswordWithRecovery({ identifier, recoveryCode, newPassword }) {
  return requestJson('/api/auth/recovery/reset', {
    method: 'POST',
    body: JSON.stringify({ identifier, recoveryCode, newPassword }),
  });
}

export function regenerateAccountRecoveryCodes({ idToken = '', currentPassword = '' }) {
  return requestJson('/api/auth/recovery-codes/regenerate', {
    method: 'POST',
    body: JSON.stringify({ idToken, currentPassword }),
  });
}

export function changeAccountPassword({ currentPassword, newPassword }) {
  return requestJson('/api/auth/password/change', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export function revokeOtherAccountSessions() {
  return requestJson('/api/auth/sessions/revoke', {
    method: 'POST',
  });
}

export function logoutAccount() {
  return requestJson('/api/auth/logout', { method: 'POST' });
}

export function fetchAccountState() {
  return requestJson('/api/user/state', { method: 'GET' });
}

export function syncAccountBatch(payload) {
  return requestJson('/api/user/sync', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function addAccountWatchlist(item) {
  return requestJson('/api/user/watchlist', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function removeAccountWatchlist(item) {
  const type = item.mediaType === 'tv' ? 'tv' : 'movie';
  return requestJson(`/api/user/watchlist/${type}/${item.id}`, {
    method: 'DELETE',
  });
}

export function fetchAccountHistoryPage({ limit = 20, offset = 0 } = {}) {
  return requestJson(`/api/user/history?limit=${limit}&offset=${offset}`, { method: 'GET' });
}

export function recordAccountHistory(entry) {
  return requestJson('/api/user/history', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function deleteAccountHistoryItem(entry) {
  const type = entry.mediaType === 'tv' ? 'tv' : 'movie';
  const qs =
    type === 'tv' && entry.season !== undefined && entry.episode !== undefined
      ? `?season=${entry.season}&episode=${entry.episode}`
      : '';
  return requestJson(`/api/user/history/${type}/${entry.id}${qs}`, {
    method: 'DELETE',
  });
}

export function saveAccountProgress(entry) {
  return requestJson('/api/user/progress', {
    method: 'PUT',
    body: JSON.stringify(entry),
  });
}

export function dismissAccountContinue(entry) {
  const type = entry.mediaType === 'tv' ? 'tv' : 'movie';
  const qs =
    type === 'tv' && entry.season !== undefined && entry.episode !== undefined
      ? `?season=${entry.season}&episode=${entry.episode}`
      : '';
  return requestJson(`/api/user/progress/continue/${type}/${entry.id}${qs}`, {
    method: 'DELETE',
  });
}

export function saveAccountPreferences(partial) {
  return requestJson('/api/user/preferences', {
    method: 'PUT',
    body: JSON.stringify(partial),
  });
}
