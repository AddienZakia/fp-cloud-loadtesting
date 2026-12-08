// Konfigurasi & data uji. Semua bisa di-override lewat environment variable (-e KEY=VALUE).

export const BASE_URL = (__ENV.BASE_URL || 'http://192.168.122.101/api/v1').replace(/\/+$/, '');
export const PROFILE = (__ENV.PROFILE || 'smoke').toLowerCase();
// WRITE=false untuk mematikan skenario yang menulis ke DB (registrasi + payment dummy)
export const WRITE_ENABLED = (__ENV.WRITE || 'true').toLowerCase() !== 'false';

// Akun dari prisma/seed/index.ts (password sama semua)
export const ADMIN = {
  email: __ENV.ADMIN_EMAIL || 'admin@omits.id',
  password: __ENV.ADMIN_PASSWORD || 'Omits19th!',
};
export const USER = {
  email: __ENV.USER_EMAIL || 'nadia@omits.id',
  password: __ENV.USER_PASSWORD || 'Omits19th!',
};
// User khusus load test, dibuat via /auth/register (auto-verified) supaya data
// hasil write tidak mengotori akun seed.
export const LOADTEST_USER = {
  name: 'K6 Load Test',
  email: __ENV.LT_EMAIL || 'k6.loadtest@loadtest.omits.id',
  password: __ENV.LT_PASSWORD || 'LoadTest123!',
};

// Pasangan participant_number + postal yang valid dari seed
export const ANNOUNCEMENTS = [
  { participant_number: '180203001', postal: 40123 }, // SEMI_FINAL -> Lolos
  { participant_number: '180203002', postal: 40124 }, // VERIFIED   -> Tidak Lolos
  { participant_number: '180103001', postal: 60111 }, // SEMI_FINAL
  { participant_number: '180103002', postal: 60272 }, // REGISTERED
  { participant_number: '180302001', postal: 10110 }, // PENDING
  { participant_number: '180401001', postal: 55281 }, // SEMI_FINAL (SD)
  { participant_number: '180004001', postal: 60111 }, // MISSION
];

export const SHORTLINKS = ['pengumuman', 'omits-19th', 'omits', 'mission', 'registrasi'];

export const POSTALS = [60111, 60272, 40123, 40124, 10110, 55281, 50275, 65145, 80234, 90245];

export const ADMIN_SEARCH_TERMS = ['Nadia', 'SMAN', 'Surabaya', 'Bandung', '1802', 'K6 Peserta'];

// Bobot campuran traffic (total = 100). Dibuat menyerupai trafik nyata saat hari pengumuman:
// mayoritas baca publik, sebagian user login, sedikit admin & pendaftaran.
export const MIX = WRITE_ENABLED
  ? [
      ['announcement', 35],
      ['shortlink', 20],
      ['health', 5],
      ['userSession', 20],
      ['adminSearch', 10],
      ['registerOmits', 8],
      ['registerMission', 2],
    ]
  : [
      ['announcement', 40],
      ['shortlink', 22],
      ['health', 5],
      ['userSession', 22],
      ['adminSearch', 11],
    ];

// Profil beban. Disesuaikan dengan cluster kecil (1 pod BE limit 400m CPU, worker 2 GB RAM).
// Naikkan angkanya kalau HPA sudah aktif dan ingin melihat pod bertambah lebih banyak.
export const PROFILES = {
  smoke: [{ duration: '30s', target: 2 }],
  load: [
    { duration: '1m', target: 20 },
    { duration: '3m', target: 20 },
    { duration: '1m', target: 0 },
  ],
  stress: [
    { duration: '2m', target: 20 },
    { duration: '3m', target: 50 },
    { duration: '3m', target: 80 },
    { duration: '2m', target: 80 },
    { duration: '2m', target: 0 },
  ],
  spike: [
    { duration: '30s', target: 5 },
    { duration: '20s', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '20s', target: 5 },
    { duration: '1m', target: 5 },
    { duration: '10s', target: 0 },
  ],
  soak: [
    { duration: '2m', target: 15 },
    { duration: '30m', target: 15 },
    { duration: '2m', target: 0 },
  ],
};
