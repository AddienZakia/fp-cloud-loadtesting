import http from 'k6/http';
import { check, fail } from 'k6';
import { BASE_URL } from './config.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function authHeaders(token) {
  return { ...JSON_HEADERS, Authorization: `Bearer ${token}` };
}

// `name` dipakai sebagai tag supaya URL dinamis (id, slug, query) dikelompokkan
// jadi satu baris di summary/Grafana, bukan ratusan URL berbeda.
function params(name, token) {
  return {
    headers: token ? authHeaders(token) : JSON_HEADERS,
    tags: { name },
  };
}

function data(res) {
  try {
    return res.json('data');
  } catch (_) {
    return null;
  }
}

function expectStatus(res, name, status) {
  return check(res, { [`${name} status ${status}`]: (r) => r.status === status });
}

// ---------- Auth ----------

export function login(email, password) {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email, password }),
    params('POST /auth/login'),
  );
  if (res.status === 0) {
    fail(
      `Tidak ada respons dari ${BASE_URL} (${res.error}). ` +
        'Ini masalah koneksi, bukan password: cek tunnel SSH dan status pod omits-be / traefik.',
    );
  }
  if (res.status !== 200) {
    fail(`Login ${email} gagal: HTTP ${res.status} ${String(res.body).slice(0, 300)}`);
  }
  return res.json('data.token');
}

// Register user load test; kalau sudah ada (409) cukup login.
export function registerOrLogin(user) {
  const res = http.post(
    `${BASE_URL}/auth/register`,
    JSON.stringify(user),
    { ...params('POST /auth/register'), responseCallback: http.expectedStatuses(201, 409) },
  );
  if (res.status === 201) return res.json('data.token');
  return login(user.email, user.password);
}

// ---------- Public ----------

export function health() {
  const res = http.get(`${BASE_URL}/health`, params('GET /health'));
  if (res.status === 0) console.warn(`GET /health gagal: ${res.error}`);
  expectStatus(res, 'health', 200);
}

export function announcement(participantNumber, postal) {
  const res = http.get(
    `${BASE_URL}/participants/announcement?participant_number=${participantNumber}&postal=${postal}`,
    params('GET /participants/announcement'),
  );
  check(res, {
    'announcement status 200': (r) => r.status === 200,
    'announcement punya result': (r) => {
      const d = data(r);
      return !!d && (d.result === 'Lolos' || d.result === 'Tidak Lolos');
    },
  });
}

export function shortlink(slug) {
  const res = http.get(`${BASE_URL}/links/o/${slug}`, params('GET /links/o/:slug'));
  check(res, {
    'shortlink status 200': (r) => r.status === 200,
    'shortlink punya original_link': (r) => !!(data(r) || {}).original_link,
  });
}

// ---------- Authenticated ----------

export function usersMe(token) {
  const res = http.get(`${BASE_URL}/users/me`, params('GET /users/me', token));
  expectStatus(res, 'users/me', 200);
}

export function participantsMe(token) {
  const res = http.get(`${BASE_URL}/participants/me`, params('GET /participants/me', token));
  expectStatus(res, 'participants/me', 200);
}

export function region(token, code) {
  const res = http.get(`${BASE_URL}/regions/${code}`, params('GET /regions/:code', token));
  expectStatus(res, 'regions', 200);
}

export function adminListParticipants(token, search) {
  const q = `order_by=name&sort_by=asc&page=1&limit=10&search=${encodeURIComponent(search)}`;
  const res = http.get(`${BASE_URL}/participants?${q}`, params('GET /participants (admin)', token));
  expectStatus(res, 'admin list participants', 200);
}

export function createParticipant(token, body) {
  const res = http.post(
    `${BASE_URL}/participants`,
    JSON.stringify(body),
    params('POST /participants', token),
  );
  return expectStatus(res, 'create participant', 201) ? data(res) : null;
}

export function bulkCreateParticipants(token, body) {
  const res = http.post(
    `${BASE_URL}/participants/bulk`,
    JSON.stringify(body),
    params('POST /participants/bulk', token),
  );
  const ok = expectStatus(res, 'bulk create participants', 201);
  return ok ? (data(res) || {}).created_participants || null : null;
}

export function createPayment(token, body) {
  const res = http.post(
    `${BASE_URL}/payment`,
    JSON.stringify(body),
    params('POST /payment', token),
  );
  check(res, {
    'payment status 201': (r) => r.status === 201,
    'payment punya invoice': (r) => /^INV-/.test((data(r) || {}).invoice_number || ''),
  });
}
