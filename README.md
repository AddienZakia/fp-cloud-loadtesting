# Load Test Backend OMITS (k6)

Load test untuk `omits-be` (Express + Prisma) di K3s. Endpoint & data diambil dari
`BACKEND.md` dan dicocokkan dengan kode asli di `fp-cloud-be/src` + `prisma/seed`.

```
fp-cloud-loadtest/
├── main.js                  # skenario utama (pilih profil lewat -e PROFILE=...)
├── lib/config.js            # BASE_URL, akun, data seed, bobot traffic, profil beban
├── lib/api.js               # wrapper tiap endpoint + check
└── k8s/
    ├── backend-ingress.yaml # expose /api/v1 lewat Traefik
    └── hpa.yaml             # autoscaling omits-be (1-3 pod, CPU 70%)
```

## Campuran traffic per iterasi

| Aksi | Bobot | Endpoint |
|---|---|---|
| Cek pengumuman (publik) | 35% | `GET /participants/announcement` |
| Shortlink (publik) | 20% | `GET /links/o/:slug` |
| Health | 5% | `GET /health` |
| Sesi user | 20% | `GET /users/me`, `GET /participants/me`, `GET /regions/:code` |
| Admin cari peserta | 10% | `GET /users/me`, `GET /participants?search=...` |
| Daftar OMITS + bayar | 8% | `POST /participants` → `POST /payment` |
| Daftar MISSION + bayar | 2% | `POST /participants/bulk` → `POST /payment` |

Payment di backend hanya dummy (tidak memanggil Midtrans), jadi aman di-load test.
`-e WRITE=false` mematikan dua skenario write (bobotnya dibagi ke skenario baca).

Login dilakukan **sekali** di `setup()` (admin, nadia, dan user khusus `k6.loadtest@loadtest.omits.id`
yang otomatis di-register). Token dipakai ulang semua VU agar hasil tidak didominasi bcrypt.

## Profil beban

| `PROFILE` | Pola | Durasi | Tujuan |
|---|---|---|---|
| `smoke` | 2 VU | 30 dtk | Cek script & endpoint jalan |
| `load` | naik ke 20 VU, tahan 3 mnt | 5 mnt | Beban normal, baseline |
| `stress` | 20 → 50 → 80 VU | 12 mnt | Cari titik jenuh, **memicu HPA** |
| `spike` | 5 → 100 VU mendadak | ~3,5 mnt | Reaksi terhadap lonjakan |
| `soak` | 15 VU | 34 mnt | Stabilitas jangka panjang (memory leak, dsb.) |

## 1. Persiapan cluster (penting)

Dari output `kubectl get pods -A` kamu, cluster **belum sehat** untuk di-test:

- `omits-be` dan `omits-fe` `0/1 Running` → readiness probe gagal, Service tidak punya endpoint.
- `metrics-server` `0/1` → HPA dan `kubectl top` tidak akan jalan.
- `kube-state-metrics` `Unknown`, `svclb-traefik` di node `.100` `Unknown` → kemungkinan
  node worker (`.100`, RAM 1,9 GB tanpa swap) sempat kehabisan memori/restart.

Hasil load test di kondisi ini tidak valid. Cek dulu:

```bash
kubectl describe pod -n cloud-app -l app=omits-be | tail -30
kubectl logs -n cloud-app deploy/omits-be --tail=50
kubectl get events -A --sort-by=.lastTimestamp | tail -30
kubectl top nodes        # kalau error, metrics-server belum sehat
```

Pod yang nyangkut `Unknown`/`ContainerStatusUnknown` bisa dihapus agar dibuat ulang:

```bash
kubectl delete pod -n monitoring monitoring-grafana-69bf9797cd-9v9t2 --force
kubectl delete pod -n monitoring -l app.kubernetes.io/name=kube-state-metrics --force
```

Pastikan semua `READY` penuh sebelum lanjut.

## 2. Cek akses backend (konfigurasi BE/FE tidak diubah)

Cluster yang sedang jalan sudah meneruskan `/api/v1` lewat Traefik ke `omits-be`, jadi
**tidak ada konfigurasi BE/FE yang perlu diubah**. Cukup pastikan Traefik sehat:

```bash
kubectl get pods -n kube-system | grep -E "traefik|svclb"   # harus Running & READY penuh
curl -m 5 http://192.168.122.101/api/v1/health             # harus {"code":200,...}
```

Kalau Traefik nyangkut, cukup restart (tidak mengubah konfigurasi):
`kubectl rollout restart deploy/traefik -n kube-system`.

File di folder `k8s/` bersifat **opsional** dan tidak dipakai secara default:

| File | Kapan dipakai |
|---|---|
| `hpa.yaml` | Kalau ingin pod omits-be bertambah otomatis saat beban naik (bukti scaling). Menimpa `replicas` secara dinamis. |
| `backend-nodeport.yaml` | Cadangan kalau Traefik tidak bisa dipulihkan. Hanya menambah Service baru. |
| `backend-ingress.yaml` | Tidak diperlukan, routing `/api/v1` sudah ada di cluster. |

Pastikan database sudah di-seed (`pnpm db:seed`), karena test memakai akun & data seed.

## 3. Menjalankan k6

IP `192.168.122.x` adalah jaringan NAT libvirt, dan **tidak bisa dijangkau dari laptop
Windows ini** (sudah dicoba: timeout). Pilih salah satu:

**a. Jalankan dari laptop lewat SSH tunnel** (disarankan, k6 tidak memakan resource cluster):

```powershell
# terminal 1: forward port 18080 laptop (8080 bentrok dengan XAMPP) -> 192.168.122.101:80 lewat host OpenNebula
ssh -L 127.0.0.1:18080:192.168.122.101:80 <user>@<ip-host-opennebula>

# terminal 2
cd D:\fp-cloud\fp-cloud-loadtest
k6 run --log-format raw -e BASE_URL=http://127.0.0.1:18080/api/v1 -e PROFILE=smoke main.js
```

**b. Jalankan dari host OpenNebula** (mesin yang menjalankan VM) dengan k6 terinstal di sana,
pakai `BASE_URL=http://192.168.122.101/api/v1`.

Hindari menjalankan k6 di dalam VM cluster itu sendiri: k6 akan berebut CPU/RAM dengan pod
yang sedang diukur.

Urutan yang disarankan, simpan ringkasan tiap run untuk laporan:

```powershell
mkdir results
k6 run --log-format raw -e BASE_URL=http://127.0.0.1:18080/api/v1 -e PROFILE=smoke  main.js
k6 run --log-format raw -e BASE_URL=http://127.0.0.1:18080/api/v1 -e PROFILE=load   --summary-export results/load.json   main.js
k6 run --log-format raw -e BASE_URL=http://127.0.0.1:18080/api/v1 -e PROFILE=stress --summary-export results/stress.json main.js
k6 run --log-format raw -e BASE_URL=http://127.0.0.1:18080/api/v1 -e PROFILE=spike  --summary-export results/spike.json  main.js
```

Beri jeda 3-5 menit antar run agar HPA turun lagi ke 1 replica.

Selama stress/spike, pantau di VM:

```bash
kubectl get hpa -n cloud-app -w
kubectl get pods -n cloud-app -w
```

## 4. Yang dilihat di Grafana

Backend tidak punya endpoint `/metrics`, jadi Prometheus hanya melihat sisi infrastruktur.
Latency, RPS, dan error rate diambil dari output k6. Query PromQL untuk panel:

| Panel | PromQL |
|---|---|
| CPU per pod BE | `sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="cloud-app",container="omits-be"}[1m]))` |
| Memory per pod BE | `sum by (pod) (container_memory_working_set_bytes{namespace="cloud-app",container="omits-be"})` |
| Jumlah replica (aktual vs target) | `kube_horizontalpodautoscaler_status_current_replicas{namespace="cloud-app"}` dan `..._desired_replicas` |
| CPU throttling | `sum by (pod) (rate(container_cpu_cfs_throttled_periods_total{namespace="cloud-app",container="omits-be"}[1m]))` |
| Restart pod | `kube_pod_container_status_restarts_total{namespace="cloud-app"}` |
| CPU node | `1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[1m]))` |
| RAM node tersedia | `node_memory_MemAvailable_bytes` |

Dashboard bawaan kube-prometheus-stack *Kubernetes / Compute Resources / Namespace (Pods)*
dengan namespace `cloud-app` sudah cukup untuk CPU & memory. Panel replica butuh
`kube-state-metrics` dalam keadaan sehat.

### (Opsional) Kirim metrik k6 ke Prometheus

Agar latency & RPS k6 tampil di Grafana berdampingan dengan CPU/replica:

```bash
helm upgrade monitoring prometheus-community/kube-prometheus-stack -n monitoring \
  --reuse-values --set prometheus.prometheusSpec.enableRemoteWriteReceiver=true
```

Expose Prometheus (NodePort/port-forward) lalu jalankan:

```powershell
$env:K6_PROMETHEUS_RW_SERVER_URL="http://localhost:9090/api/v1/write"
$env:K6_PROMETHEUS_RW_TREND_STATS="p(95),p(99),avg"
k6 run -o experimental-prometheus-rw -e BASE_URL=... -e PROFILE=stress main.js
```

Lalu import dashboard Grafana ID **19665** (k6 Prometheus) dan filter dengan label `testid`.

## 5. Membersihkan data hasil test

Skenario write membuat peserta & order baru. Semuanya memakai domain email
`@loadtest.omits.id`, jadi bisa dihapus dengan SQL berikut (jalankan di Postgres):

```sql
BEGIN;
CREATE TEMP TABLE lt_p ON COMMIT DROP AS
  SELECT id FROM participants WHERE email LIKE '%@loadtest.omits.id';
CREATE TEMP TABLE lt_o ON COMMIT DROP AS
  SELECT DISTINCT order_id FROM order_details WHERE participant_id IN (SELECT id FROM lt_p);

DELETE FROM payment_histories WHERE order_id IN (SELECT order_id FROM lt_o);
DELETE FROM order_details     WHERE order_id IN (SELECT order_id FROM lt_o);
DELETE FROM orders            WHERE invoice_number IN (SELECT order_id FROM lt_o);
DELETE FROM teams   WHERE leader_id IN (SELECT id FROM lt_p) OR member_id IN (SELECT id FROM lt_p);
DELETE FROM details WHERE participant_id IN (SELECT id FROM lt_p);
DELETE FROM participants WHERE id IN (SELECT id FROM lt_p);
COMMIT;
```

Counter nomor peserta (`participant_counter_code.last_number`) ikut naik dan tidak di-reset
oleh query di atas.

## Catatan keterbatasan scaling

- Cache shortlink ada di memori per pod (`src/utils/cache.ts`), jadi tiap replica punya cache
  sendiri dan cache miss pertama di pod baru akan ke DB.
- PVC `local-path` (ReadWriteOnce) mengikat semua replica ke node yang sama. Untuk scaling
  lintas node perlu storage shared (NFS/S3) atau menghapus volume upload.
- Database Postgres tidak ikut di-scale. Kalau CPU pod BE rendah tapi latency tinggi,
  bottleneck-nya kemungkinan di DB atau koneksi Prisma.
