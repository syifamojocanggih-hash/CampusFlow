# Checklist Live Demo Produksi CampusFlow (1 Halaman)

Panduan ringkas pra-demo untuk memastikan deploy backend (Render/Railway/Docker), frontend (Vercel/Cloudflare Pages), MySQL (TiDB Cloud), Hugging Face ZeroGPU (`KinkSipak/campusflow-api`), dan Google Gemini berjalan mulus saat penjurian.

---

## 1. Verifikasi Environment Produksi (`T-1 Hari` / Sebelum Demo)

### Backend (`NODE_ENV=production`)
- [ ] `JWT_SECRET`: string acak >= 32 karakter (bukan nilai default dev; server gagal start jika lemah).
- [ ] `DATABASE_URL`: URL MySQL/TiDB Cloud non-localhost + `npx --prefix backend prisma migrate deploy` sudah dijalankan.
- [ ] `CORS_ORIGIN` atau `FRONTEND_URL`: berisi domain frontend deploy HTTPS (server gagal start di production bila hanya berisi `localhost`).
- [ ] `OLLAMA_ENABLED="false"` dan `OLLAMA_BASE_URL="https://kinksipak-campusflow-api.hf.space"` (Ollama localhost otomatis dilewati 0 ms saat nonaktif).
- [ ] `HF_TOKEN`: token Hugging Face (Read) terpasang agar antrean ZeroGPU lebih stabil.
- [ ] `GEMINI_API_KEY`: API key Google Gemini aktif untuk OCR/parsing KRS PDF & gambar.

### Frontend (`frontend/.env.production` / Dashboard Hosting)
- [ ] `VITE_USE_MOCK="false"` (agar aplikasi terhubung ke backend real).
- [ ] `VITE_API_BASE_URL="https://<domain-backend-anda>/api/v1"` (wajib diset sebelum build; jika kosong akan jatuh ke `http://localhost:4100/api/v1`).

---

## 2. Preflight Otomatis (`T-30 Menit` Sebelum Presentasi)

Jalankan skrip pra-demo dari mesin panitia/presenter (skrip menolak target `localhost`):

```bash
DEPLOY_API_URL="https://<domain-backend-anda>/api/v1" npm run predemo
```

Target kelulusan 6 cek (`PASS`):
1. `GET /api/v1/health/dependencies` -> `database=connected`, tanpa kebocoran `HF_TOKEN`/`GEMINI_API_KEY`.
2. Warm-up HF ZeroGPU Space (`/api/tags` atau `/gradio_api/info`) -> status OK (bangunkan Space jika sempat sleep).
3. `POST /api/v1/auth/demo` -> login akun demo menghasilkan JWT valid.
4. `POST /api/v1/ai-coach/generate` -> respon inferensi AI Coach dari ZeroGPU + pemanasan GPU selesai.
5. `POST /api/v1/ai-coach/generate` (kalimat krisis) -> `CRISIS_SAFETY_BYPASS` + rujukan Hotline `119` aktif lokal (<100 ms, kebal circuit breaker).
6. `POST /api/v1/schedule/parse-krs/preview` -> ekstraksi KRS sampel berhasil (`GEMINI_API` atau `LOCAL_FALLBACK`).

---

## 3. Protokol `T-10 Menit` & Mitigasi Live Jika Dependensi Bermasalah

- **Pemanasan HF ZeroGPU**: buka UI CoachView dan kirim 1 pesan ringan 5–10 menit sebelum giliran demo. Bila Space baru bangun di depan juri, UI menampilkan banner *"AI sedang bangun (±30 detik), mohon tunggu sebentar..."*.
- **Jika HF ZeroGPU lambat / kuota habis / 503**: circuit breaker terbuka otomatis setelah 3 kegagalan beruntun (cooldown 30 detik), AI Coach langsung berpindah ke **Clinical Fallback terstruktur** / **Academic Fallback** agar demo chat tetap responsif.
- **Jika Gemini API limit (`429`) / down (`503`)**: parser KRS backend otomatis turun ke **`LOCAL_FALLBACK`** (heuristik PDF/teks lokal) dan UI menampilkan label sumber *"Heuristik Lokal Backend (Fallback)"*. Siapkan 1 PDF KRS digital berbasis teks sebagai cadangan di desktop (hindari foto scan buram jika Gemini sedang limit).
- **Jika koneksi Crisis Gateway diuji juri**: gateway berjalan 100% lokal deterministik di backend tanpa memanggil LLM ataupun melewati circuit breaker eksternal.
