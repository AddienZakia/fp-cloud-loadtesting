// Load test backend OMITS (omits-be) dengan k6.
//
// Contoh:
//   k6 run -e BASE_URL=http://192.168.122.101/api/v1 -e PROFILE=smoke main.js
//   k6 run -e BASE_URL=http://192.168.122.101/api/v1 -e PROFILE=stress main.js
//
// Lihat README.md untuk penjelasan profil & cara membaca hasil di Grafana.

import { sleep } from 'k6';
import exec from 'k6/execution';
import {
  ADMIN,
  ADMIN_SEARCH_TERMS,
  ANNOUNCEMENTS,
  BASE_URL,
  LOADTEST_USER,
  MIX,
  POSTALS,
  PROFILE,
  PROFILES,
  SHORTLINKS,
  USER,
} from './lib/config.js';
import * as api from './lib/api.js';

if (!PROFILES[PROFILE]) {
  throw new Error(`PROFILE "${PROFILE}" tidak dikenal. Pilih: ${Object.keys(PROFILES).join(', ')}`);
}

// Ambang batas (SLO). Untuk profil stress/spike wajar kalau ada yang gagal:
// tujuannya justru mencari titik jenuh, jadi angka ini dipakai sebagai acuan laporan.
export const options = {
  scenarios: {
    [PROFILE]: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: PROFILES[PROFILE],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1000'],
    'http_req_duration{name:GET /participants/announcement}': ['p(95)<800'],
    'http_req_duration{name:GET /links/o/:slug}': ['p(95)<500'],
    'http_req_duration{name:POST /participants}': ['p(95)<1500'],
    'http_req_duration{name:POST /payment}': ['p(95)<1500'],
    checks: ['rate>0.95'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  tags: { testid: `${PROFILE}-${new Date().toISOString().slice(0, 16)}` },
};

// Login sekali di awal; token (JWT 7 hari) dibagikan ke semua VU.
// Sengaja tidak login tiap iterasi agar beban tidak didominasi bcrypt.
export function setup() {
  const startedAt = Date.now();
  console.log(`========== MULAI  ${fmtTime(startedAt)}  (profil: ${PROFILE}) ==========`);
  api.health();
  return {
    startedAt,
    adminToken: api.login(ADMIN.email, ADMIN.password),
    userToken: api.login(USER.email, USER.password),
    writerToken: api.registerOrLogin(LOADTEST_USER),
  };
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function pickAction() {
  let r = Math.random() * 100;
  for (const [action, weight] of MIX) {
    if ((r -= weight) < 0) return action;
  }
  return MIX[0][0];
}

function uniq() {
  return `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${Date.now()}`;
}

function fakePhone() {
  return `08${Math.floor(1e9 + Math.random() * 9e9)}`;
}

const actions = {
  announcement() {
    const a = pick(ANNOUNCEMENTS);
    api.announcement(a.participant_number, a.postal);
  },

  shortlink() {
    api.shortlink(pick(SHORTLINKS));
  },

  health() {
    api.health();
  },

  // Meniru withAuth di frontend: buka halaman registrasi -> cek user & peserta, lalu lookup kode pos
  userSession(t) {
    api.usersMe(t.userToken);
    api.participantsMe(t.adminToken); // admin punya data peserta seed -> 200
    api.region(t.userToken, pick(POSTALS));
  },

  // Halaman /registrasi-penyisihan: admin mencari peserta
  adminSearch(t) {
    api.usersMe(t.adminToken);
    api.adminListParticipants(t.adminToken, pick(ADMIN_SEARCH_TERMS));
  },

  // Alur registrasi OMITS individu -> payment dummy
  registerOmits(t) {
    const id = uniq();
    const subType = pick(['SD', 'SMP', 'SMA']);
    const studentId = `K6${id}`.slice(0, 50);
    const p = api.createParticipant(t.writerToken, {
      name: `K6 Peserta ${id}`,
      user_id: null,
      email: `k6.${id}@loadtest.omits.id`,
      postal: pick(POSTALS),
      phone: fakePhone(),
      instance_name: 'SMA K6 Load Test',
      instance_address: 'Jl. Load Test No. 6',
      participant_detail: {
        guardian_phone: fakePhone(),
        student_id: studentId,
        student_id_url: 'https://example.com/k6-card.jpg',
        status: 'PAYMENT',
        type: 'OMITS',
        sub_type: subType,
      },
    });
    if (!p) return;
    sleep(0.5);
    api.createPayment(t.writerToken, {
      payment_method: pick(['QRIS', 'VA']),
      competition_type: 'OMITS',
      competition_sub_type: subType,
      details: [{ participant_id: p.id, participant_name: p.name, participant_student_id: studentId }],
    });
  },

  // Alur registrasi tim MISSION (2 orang) -> payment dummy
  registerMission(t) {
    const id = uniq();
    const members = [1, 2].map((n) => ({
      name: `K6 Mission ${id}-${n}`,
      user_id: null,
      email: `k6.m${n}.${id}@loadtest.omits.id`,
      phone: fakePhone(),
      participant_detail: {
        student_id: `K6M${n}${id}`.slice(0, 50),
        student_id_url: 'https://example.com/k6-ktm.jpg',
        guardian_phone: '',
      },
    }));
    const created = api.bulkCreateParticipants(t.writerToken, {
      postal: 60111,
      instance_name: 'Kampus K6 Load Test',
      instance_address: 'Jl. Load Test No. 6',
      status: 'PAYMENT',
      type: 'MISSION',
      sub_type: 'MISSION',
      participants: members,
    });
    if (!created) return;
    sleep(0.5);
    api.createPayment(t.writerToken, {
      payment_method: pick(['QRIS', 'VA']),
      competition_type: 'MISSION',
      competition_sub_type: 'MISSION',
      details: created.map((c, i) => ({
        participant_id: c.id,
        participant_name: c.name,
        participant_student_id: members[i].participant_detail.student_id,
      })),
    });
  },
};

export default function (tokens) {
  actions[pickAction()](tokens);
  // think time 0.5 - 1.5 detik, seperti user sungguhan
  sleep(0.5 + Math.random());
}

// Format jam lokal mesin yang menjalankan k6, mis. "2026-12-08 16:20:05 (UTC+07:00)"
function fmtTime(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const tz = `UTC${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} (${tz})`;
}

function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} menit ${s % 60} detik`;
}

export function teardown(data) {
  const endedAt = Date.now();
  // Beri jeda 1 menit sebelum & 3 menit sesudah agar scale-up dan scale-down HPA ikut terlihat
  const from = data.startedAt - 60 * 1000;
  const to = endedAt + 3 * 60 * 1000;
  // Satu console.log per baris supaya tetap rapi (logger k6 tidak mencetak "\n" sebagai baris baru)
  [
    '==================== WAKTU LOAD TEST ====================',
    `Profil  : ${PROFILE}`,
    `Target  : ${BASE_URL}`,
    `Mulai   : ${fmtTime(data.startedAt)}`,
    `Selesai : ${fmtTime(endedAt)}`,
    `Durasi  : ${fmtDuration(endedAt - data.startedAt)}`,
    'Grafana : tempel di akhir URL dashboard (ganti ? jadi & kalau URL sudah ada ?)',
    `          ?from=${from}&to=${to}`,
    '=========================================================',
  ].forEach((line) => console.log(line));
}
