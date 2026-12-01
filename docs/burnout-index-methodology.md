# Metodologi, Audit Ilmiah, & Analisis Sensitivitas — Burnout Risk Index CampusFlow

Dokumen ini mendokumentasikan secara transparan rumus matematis aktual, sumber parameter terpusat, dasar literatur ilmiah (beserta pembedaan tegas antara bukti literatur vs. asumsi heuristik desain), hasil simulasi sensitivitas pada 600 profil mahasiswa sintetis, perbaikan *edge case*, serta rencana validasi empiris CampusFlow.

---

## 1. Sumber Konfigurasi Terpusat & Rumus Eksak di Kode

Seluruh konstanta, bobot penalti, plafon (*cap*), kurva eskalasi ujian (`EXAM_ESCALATION_CURVE`), batas domain fisik, dan ambang zona Burnout Risk Index sekarang dipusatkan dalam **satu berkas** di [shared/contracts/index.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L207-L261). Eksekusi perhitungan backend berada di [backend/src/services/burnoutScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts) (dengan sinkronisasi log harian di [burnoutSync.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutSync.ts#L80-L97), utilitas pratinjau client di [burnoutCalculator.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/frontend/src/utils/burnoutCalculator.ts), serta evaluasi komplementer 24-Hour Movement Triad & PSS di [clinicalScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts)).

### 1.1 Temuan Audit Arsitektur Rumus: Dua Lapisan Perhitungan

Dalam dokumentasi konseptual/PRD awal, indeks sering diringkas sebagai:

$$\text{Burnout Index}_{\text{PRD}} = (\text{Academic Load Score} + \text{Screen Time Fatigue}) - \text{Recovery Score}$$

Namun audit kode menunjukkan bahwa [calculateBurnoutRiskIndex](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L240-L304) menggunakan arsitektur **dua lapisan** agar skala tetap proporsional di rentang $0\text{–}100$:

1. **Lapisan Sub-Skor (Telemetry Sub-Scores):**
   - **Academic Load Score ($AL$)** — [calculateAcademicLoadScore](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L147-L178):
     $$AL = \sum_{i} \left(\text{SKS}_i \times w_i + P_{\text{ujian},i}\right)$$
     dengan $w_i = 1.0$ (teori) atau $w_i = 1.5$ (praktikum). Jika `isExamWeek = true` dan `examDate` valid tersedia, $P_{\text{ujian},i}$ mengikuti kurva `EXAM_ESCALATION_CURVE` (`H-0`: `+4.0`, `H-3..H-1`: `+3.0`, `H-7..H-4`: `+1.5`, `H-14..H-8`: `+0.5`, di luar rentang / sudah lewat: `0`). Jika `examDate` kosong/tidak valid, dipakai fallback `EXAM_PROXIMITY_PENALTY = 3.0`.
   - **Screen Time Fatigue ($ST$)** — [calculateScreenTimeFatigue](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L189-L198):
     $$ST = \max\left(0,\; H_{\text{screen}} - 8.0\right) \times 2.5$$
     dengan $H_{\text{screen}}$ disanitasi ke $[0, 24]$.
   - **Recovery Score ($RS$)** — [calculateRecoveryScore](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L212-L228):
     $$RS = \min\left(40,\; \frac{H_{\text{sleep}}}{8.0} \times 40\right) + (N_{\text{break}} \times 10.0)$$
     dengan $H_{\text{sleep}}$ disanitasi ke $[0, 24]$ (bila `null`/`undefined`/`NaN`, fallback ke `DEFAULT_MISSING_SLEEP_HOURS = 7.0`; nilai eksplisit `0` tetap dihitung `0`).

2. **Lapisan Kalibrasi Indeks Utama ($0\text{–}100$):**
   - $\text{AcademicStrain} = \min(40,\; AL \times 3.0)$
   - $\text{ScreenStrain} = \min\left(35,\; \min(H_{\text{screen}}, 8.0) \times 2.0 + ST \times 1.5\right)$
   - $\text{SleepDeficitStrain} = \min\left(35,\; \max(0,\; 8.0 - H_{\text{sleep}}) \times 6.0\right)$
   - $\text{BreakRelief} = \min(32,\; N_{\text{break}} \times 8.0)$
   - $\text{OptimalSleepBonus} = 5.0 \;\text{jika}\; H_{\text{sleep}} \ge 7.5,\; \text{selainnya}\; 0$
   - **Raw & Clamping:**
     $$\text{raw} = \text{AcademicStrain} + \text{ScreenStrain} + \text{SleepDeficitStrain} - \text{BreakRelief} - \text{OptimalSleepBonus}$$
     $$\text{BurnoutIndex} = \text{round}_2\Big(\min\big(100,\; \max(0,\; \text{raw})\big)\Big)$$
   - **Klasifikasi Zona:**
     - **LOW (Hijau / Aman):** $\text{BurnoutIndex} < 40$
     - **MODERATE (Kuning / Waspada):** $40 \le \text{BurnoutIndex} \le 75$
     - **HIGH (Merah / Burnout):** $\text{BurnoutIndex} > 75$

> [!IMPORTANT]
> **Pemisahan Sedentary & MVPA:** Dalam implementasi kode saat ini, `totalSedentaryHours` dan `totalMvpaMinutes` **tidak** masuk sebagai suku numerik langsung ke dalam `calculateBurnoutRiskIndex()`. Keduanya dihitung di modul terpisah [evaluate24HourTriad](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts#L98-L128) (dan `calculateActivityMets` di [clinicalScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts#L66-L72)) untuk mengklasifikasikan `triadPillarsMet` (`0–3`), `mvpaPerSedentaryRatio`, `sedentaryRiskStatus`, serta konteks mediator AI Coach.

---

## 2. Tabel Parameter, Bobot, Rentang, dan Lokasi Kode

| Parameter / Konstanta | Nilai / Rumus | Rentang Efektif | Status Justifikasi | Lokasi Kode |
| :--- | :--- | :--- | :--- | :--- |
| `THEORY_SKS_WEIGHT` | `1.0` poin / SKS | `>= 0` | Konsep didukung literatur; **angka `1.0` = asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L211](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L211) |
| `PRACTICUM_SKS_WEIGHT` | `1.5` poin / SKS | `>= 0` | Rasio 1.5x lab vs teori = **asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L212](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L212) |
| `EXAM_ESCALATION_CURVE` | `H-14..8: +0.5`, `H-7..4: +1.5`, `H-3..1: +3.0`, `H-0: +4.0` | `0..4.0` per MK | Arah kurva gradual didukung studi REM/test anxiety; **poin eksak = asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L256-L261](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L256-L261) |
| `EXAM_PROXIMITY_PENALTY` | `3.0` (fallback tanpa `examDate`) | `3.0` | **Asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L213](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L213) |
| `ACADEMIC_STRAIN_MULTIPLIER` & `CAP` | `* 3.0`, cap `40.0` (jenuh pada $AL \ge 13.33$) | `0..40.0` | **Asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L219-L220](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L219-L220) |
| `MAX_SAFE_SCREEN_HOURS` | `8.0` jam / hari | `0..24.0` jam | Selaras ambang sedentari `<= 8 jam` (Ross et al., 2020), namun untuk screen rekreasi guideline Ross et al. adalah `<= 3 jam`; konteks gabungan layar kuliah = **adaptasi desain** | [shared/contracts/index.ts#L209](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L209) |
| `SCREEN_FATIGUE_COEFFICIENT` | `2.5` per jam di atas `8.0` | `0..40.0` | **Asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L210](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L210) |
| `BASE_SCREEN_STRAIN_PER_HOUR`, `EXCESS_*`, `CAP` | `2.0/jam` (`<=8j`) + `ST * 1.5`, cap `35.0` (jenuh pada ~`13.07` jam) | `0..35.0` | **Asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L221-L223](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L221-L223) |
| `IDEAL_SLEEP_HOURS` | `8.0` jam (titik nol defisit & skor penuh 40) | `0..24.0` jam | Berada di tengah rentang rekomendasi dewasa muda 7–9 jam (Hirshkowitz et al., 2015) | [shared/contracts/index.ts#L215](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L215) |
| `SLEEP_RECOVERY_MAX_SCORE` | `40.0` | `0..40.0` | Hanya dipakai di sub-skor `recoveryScore` ($RS$), **asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L214](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L214) |
| `SLEEP_DEFICIT_MULTIPLIER` & `CAP` | `(8.0 - sleep) * 6.0`, cap `35.0` (jenuh di `<= 2.17` jam) | `0..35.0` | **Asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L224-L225](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L224-L225) |
| `OPTIMAL_SLEEP_BONUS_*` | `-5.0` jika `sleep >= 7.5` jam | `0` atau `-5.0` | `7.5` jam masuk rentang 7–9 jam (Hirshkowitz et al., 2015); besaran `-5.0` = **asumsi desain, belum tervalidasi** | [shared/contracts/index.ts#L228-L229](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L228-L229) |
| `ACTIVE_BREAK_SCORE_PER_SESSION` | `+10.0` poin di `RS`; `-8.0` relief di indeks (cap `32.0` / 4 sesi) | `RS`: `>=0`; Relief: `0..32.0` | Arah positif mikro-break didukung (Albulescu et al., 2022); **bobot +10 / -8 adalah asumsi insentif perilaku, belum tervalidasi klinis** | [shared/contracts/index.ts#L216](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L216), [L226-L227](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L226-L227) |
| `BURNOUT_THRESHOLD_LOW` / `HIGH` | `< 40` (LOW), `40–75` (MODERATE), `> 75` (HIGH) | `0..100` | **Asumsi desain, belum tervalidasi** terhadap MBI-SS / PSS-4 | [shared/contracts/index.ts#L238-L239](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L238-L239) |
| `DEFAULT_MISSING_SLEEP_HOURS` | `7.0` jam (bila data tidur hilang/`null`/`NaN`) | `7.0` | Batas bawah rentang sehat 7–9 jam (Hirshkowitz et al., 2015); **asumsi imputasi desain** | [shared/contracts/index.ts#L232](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L232), [burnoutSync.ts#L84-L86](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutSync.ts#L84-L86) |
| Triad Sedentary & MVPA *(terpisah)* | `MAX_SAFE_SEDENTARY_HOURS: 9.0`, `TRIAD_PILLAR_1_MVPA_MINS: 30`, `TARGET_MVPA_PER_SEDENTARY_HOUR: 25` | `0..3` pilar | Lihat §3 (ambang 9j & rasio 25 mnt/jam **perlu verifikasi** dari studi primer) | [shared/contracts/index.ts#L7-L21](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L7-L21), [clinicalScoring.ts#L98-L128](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts#L98-L128) |
| PSS-4 Cutoff *(konteks asesmen)* | `LOW < 6`, `MODERATE 6–7`, `HIGH 8–12`, `SEVERE >= 13` | `0..16` | PSS-4 tidak punya cutoff diagnostik universal (Warttig et al., 2013); **heuristik produk** | [clinicalScoring.ts#L23-L38](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts#L23-L38) |

---

## 3. Dukungan Literatur Ilmiah vs. Asumsi Desain Heuristik

> [!NOTE]
> Bagian ini hanya mencantumkan referensi nyata yang telah diverifikasi metadata/DOI-nya. Untuk sitasi yang angka ambangnya tidak tercantum langsung dalam abstrak/dokumen yang dapat diakses, atau untuk sitasi lama pada komentar kode yang DOI-nya perlu koreksi/verifikasi ulang, statusnya ditandai secara eksplisit **`perlu verifikasi`**.

| Konstruk / Komponen | Referensi Terverifikasi | Dukungan Empiris Sebenarnya | Yang Masih **Asumsi Desain / Perlu Verifikasi** |
| :--- | :--- | :--- | :--- |
| **Struktur Beban - Pemulihan (`Strain - Recovery`)** | **Meijman, T. F., & Mulder, G. (1998).** Psychological aspects of workload. Dalam *Handbook of Work and Organizational Psychology* (2nd ed., Vol. 2, pp. 5–33). Psychology Press. | Menjelaskan **Effort-Recovery (E-R) Model**: pengerahan usaha (*effort*) menghasilkan reaksi beban jangka pendek yang reversibel bila pemulihan memadai; pemulihan yang tidak cukup memicu akumulasi kelelahan kronis dan *burnout*. | Model E-R bersifat kerangka konseptual (*framework*), **bukan** persamaan linier dengan koefisien `3.0`, `6.0`, atau cap `40/35/32`. Penjumlahan linier & pengurangan pada indeks = **asumsi desain, belum tervalidasi**. |
| **Beban Studi / SKS & Dukungan Kampus** | **Olson, N. et al. (2023).** Study related factors associated with study engagement and student burnout among German university students. *Frontiers in Public Health*, DOI: [`10.3389/fpubh.2023.1168264`](https://doi.org/10.3389/fpubh.2023.1168264) *(catatan audit: komentar kode lama keliru menulis akhiran `1118244`)*.<br>**Andrade, D. et al. (2023).** Academic burnout among master and doctoral students during the COVID-19 pandemic. *Scientific Reports*, DOI: [`10.1038/s41598-023-31852-w`](https://doi.org/10.1038/s41598-023-31852-w). | Mendukung bahwa tuntutan studi (*study demands*) berasosiasi positif dengan *student burnout* (kerangka JD-R pada Olson et al., 2023), serta dukungan universitas dan kualitas tidur melindungi mahasiswa pascasarjana (Andrade et al., 2023). | Tidak ada jurnal yang menetapkan bahwa 1 SKS teori = `1.0` dan 1 SKS praktikum = `1.5`. Bobot `1.0x` vs `1.5x` = **asumsi desain, belum tervalidasi** (meski secara administratif jam tatap muka praktikum di PT Indonesia lazim lebih panjang per SKS — tetap perlu verifikasi kalibrasi beban kognitifnya). |
| **Eskalasi Pra-Ujian (`H-14 s/d H-0`)** | **Larios, E., & Lerner, I. (2024/2025).** Habitual rapid eye movement sleep predicts changes in test-anxiety levels weeks in advance. *Journal of Sleep Research*, 34(1), e14298. DOI: [`10.1111/jsr.14298`](https://doi.org/10.1111/jsr.14298). | Menunjukkan perubahan kecemasan ujian berkembang minggu-minggu menjelang ujian pada 52 mahasiswa dan berinteraksi dengan tidur REM sebelum ujian akhir. | Angka penalti berjenjang (`+0.5`, `+1.5`, `+3.0`, `+4.0`) dan batas tepat `H-14`, `H-7`, `H-3` = **asumsi desain, belum tervalidasi**. |
| **Durasi Tidur Dewasa Muda (`7–9 jam`, target `8 jam`)** | **Hirshkowitz, M. et al. (2015).** National Sleep Foundation's updated sleep duration recommendations: final report. *Sleep Health*, DOI: [`10.1016/j.sleh.2015.10.004`](https://doi.org/10.1016/j.sleh.2015.10.004) (dan metodologi: [`10.1016/j.sleh.2014.12.010`](https://doi.org/10.1016/j.sleh.2014.12.010)).<br>**Allen, H. K. et al. (2021).** Stress and Burnout Among Graduate Students: Moderation by Sleep Duration and Quality. *Int. J. Behav. Med.*, 28(1):21–28. DOI: [`10.1007/s12529-020-09867-8`](https://doi.org/10.1007/s12529-020-09867-8) *(catatan audit: komentar kode lama menulis akhiran `09942-3`)*. | Panel ahli NSF merekomendasikan **7–9 jam/hari** untuk dewasa muda (18–25 tahun). Allen et al. (2021) membuktikan durasi & kualitas tidur memoderasi (memperlemah) hubungan stres kelelahan akademik. | Memilih tepat `8.0` jam sebagai titik ideal, `7.5` jam sebagai ambang bonus, serta penalti linier `6.0` poin/jam hingga cap `35.0` = **asumsi desain, belum tervalidasi**. |
| **Durasi Layar & Sedentari Mahasiswa** | **Ross, R. et al. (2020).** Canadian 24-hour movement guidelines for adults (18–64 & 65+). *Appl. Physiol. Nutr. Metab.*, 45(10 Suppl. 2):S57–S102. DOI: [`10.1139/apnm-2020-0467`](https://doi.org/10.1139/apnm-2020-0467).<br>**Castro, O. et al. (2020).** How Sedentary Are University Students? A Systematic Review and Meta-Analysis. *Prevention Science*, 21(3):332–343. DOI: [`10.1007/s11121-020-01093-8`](https://doi.org/10.1007/s11121-020-01093-8). | Ross et al. (2020) merekomendasikan batas total waktu **sedentari `<= 8 jam/hari`** serta batas *recreational screen time* `<= 3 jam/hari`. Castro et al. (2020) mendokumentasikan tingginya perilaku sedentari mahasiswa secara sistematis *(angka rata-rata jam spesifik per subkelompok di Castro et al., 2020 **perlu verifikasi** dari teks lengkap)*. | Memakai `8.0` jam untuk **total durasi layar harian** (bukan sedentari umum, dan di atas rekomendasi 3 jam rekreasi), koefisien `2.5` & `1.5`, serta cap `35.0` = **asumsi desain, belum tervalidasi**. Sitasi *Alshahrani et al. (2025)* & *Xu et al. (2025)* serta *Mu et al. (2024)* di komentar kode lama **perlu verifikasi** karena string DOI-nya tidak cocok langsung pada pencarian indeksasi. |
| **WHO 24-Hour / Sedentary & MVPA (`clinicalScoring.ts`)** | **Bull, F. C. et al. (2020).** World Health Organization 2020 guidelines on physical activity and sedentary behaviour. *Br. J. Sports Med.*, 54(24):1451–1462. DOI: [`10.1136/bjsports-2020-102955`](https://doi.org/10.1136/bjsports-2020-102955).<br>**Barbosa, B. C. R. et al. (2024/2025).** Replacing sedentary behavior with physical activity reduces symptoms of anxiety and depression: a study with young adults. *BMC Public Health*, 25(1):2971. | WHO 2020 merekomendasikan `150–300` menit/minggu aktivitas intensitas sedang (~`21–43` menit/hari) atau `75–150` menit berat, **membatasi waktu sedentari**, serta penguatan otot `>= 2 hari/minggu`. Barbosa et al. mendukung model substitusi isotemporal pada mahasiswa/dewasa muda. | Target harian `30` menit MVPA sejalan batas bawah moderat WHO (~150 mnt / 5 hari); namun konstanta `MAX_SAFE_SEDENTARY_HOURS = 9.0`, `TARGET_MVPA_PER_SEDENTARY_HOUR = 25`, dan `SLEEP_MEDIATION_WEIGHT = 0.41` di `CLINICAL_CONSTANTS` masih **perlu verifikasi** sumber primernya. |
| **Active Break (`+10 RS` / `-8 Index`)** | **Albulescu, P. et al. (2022).** "Give me a break!" A systematic review and meta-analysis on the efficacy of micro-breaks. *PLOS ONE*, DOI: [`10.1371/journal.pone.0272460`](https://doi.org/10.1371/journal.pone.0272460). | Meta-analisis 22 sampel ($N = 2{,}335$): *micro-breaks* (`< 10 menit`) signifikan meningkatkan *vigor* ($d = 0.36$) dan menurunkan kelelahan ($d = 0.35$); efek ukuran termasuk **kecil-sedang** (*small-to-moderate*), dan tugas kognitif berat memerlukan jeda lebih panjang. | Bobot `+10` di *Recovery Score* dan `-8` per sesi (hingga `-32` poin) pada *Burnout Index* terlalu besar secara proporsional jika dimaknai sebagai efek klinis; angka ini adalah **asumsi desain insentif gamifikasi/perilaku, belum tervalidasi**. |
| **Instrumen Validasi Stres & Burnout** | **Cohen, S., Kamarck, T., & Mermelstein, R. (1983) / Cohen, S., & Williamson, G. (1988).**<br>**Warttig, S. L. et al. (2013).** New, normative, English-sample data for the Short Form Perceived Stress Scale (PSS-4). *J. Health Psychol.*, 18(12):1617–1628. DOI: [`10.1177/1359105313508346`](https://doi.org/10.1177/1359105313508346).<br>**Schaufeli, W. B. et al. (2002).** Burnout and engagement in university students (MBI-SS). *J. Cross-Cult. Psychol.*, DOI: [`10.1177/0022022102033005003`](https://doi.org/10.1177/0022022102033005003). | PSS-4 mengukur persepsi stres subjektif jangka pendek dengan data normatif $n=1{,}568$ (Warttig et al., 2013). MBI-SS adalah instrumen standar internasional *academic burnout* tiga dimensi (*Exhaustion, Cynicism, Efficacy*). | Cutoff PSS-4 (`>= 8`, `>= 13`) dan ambang Burnout Index (`40`, `75`) merupakan **asumsi desain, belum tervalidasi** sebagai kriteria diagnostik. |

---

## 4. Analisis Sensitivitas & Simulasi 600 Profil Mahasiswa Sintetis

Simulasi dijalankan secara deterministik (*seeded Mulberry32 PRNG*, `N = 600` profil) langsung terhadap fungsi [calculateBurnoutRiskIndex](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L240-L304) dengan variasi input: $1\text{–}5$ mata kuliah/hari ($1\text{–}4$ SKS, 30% praktikum, 35% punya jadwal ujian `H-0..H-14`), layar $1.0\text{–}16.0$ jam/hari, tidur $0.0\text{–}10.0$ jam/hari, dan *Active Break* $0\text{–}6$ sesi/hari.

### 4.1 Statistik Distribusi & Korelasi Dominansi Parameter ($N = 600$)

| Metrik Simulasi | Nilai Observasi | Interpretasi |
| :--- | :--- | :--- |
| Distribusi Zona | `LOW`: `272` (`45.3%`), `MODERATE`: `260` (`43.3%`), `HIGH`: `68` (`11.3%`) | Sebaran skor berkumpul di zona LOW–MODERATE; rata-rata `43.88`, SD `25.09`. |
| Rentang *Raw Score* (sebelum clamp) | `-25.02` s/d `110.0` | Tanpa clamping, rumus dapat turun di bawah `0` maupun menembus `100`. |
| Kasus Ter-clamp di `0` (`raw < 0`) | `33 / 600` (`5.5%`) | Terjadi saat beban ringan + tidur optimal (`-5`) + `2–4` Active Break (`-16..-32`). |
| Kasus Ter-clamp di `100` (`raw > 100`) | `11 / 600` (`1.83%`) | Maksimum teoritis $\text{cap } 40 + 35 + 35 = 110.0$ ketika seluruh strain mencapai plafon tanpa pemulihan. |

**Dominansi Parameter berdasarkan Korelasi Pearson ($r$) terhadap `burnoutIndex`, Standar Deviasi Komponen, dan Ayunan *One-at-a-Time* (OAT) dari Baseline (`AL=6, Screen=8j, Sleep=7j, Break=1 -> Base=32`):**

| Peringkat Dominansi | Parameter | Korelasi $r$ ke `burnoutIndex` | SD Kontribusi Komponen | Ayunan OAT Penuh (Min–Max) | Alasan Matematis |
| :---: | :--- | :---: | :---: | :---: | :--- |
| **1 (Paling Dominan)** | `sleepHours` | **`-0.602`** | **`13.55` poin** | **`40.0` poin** (`0j` vs `9j`) | Berpengaruh dua sisi: defisit menambah hingga `+35` (`6.0/jam`) **dan** `>=7.5j` memberi bonus `-5`. |
| **2** | `verifiedBreakCount` | **`-0.492`** | `11.98` poin | `32.0` poin (`0` vs `>=4` sesi) | Pengurangan linier tajam `-8.0` poin/sesi hingga 4 sesi (`-32`). |
| **3** | `totalScreenTimeHours` | **`+0.478`** | `11.59` poin | `31.0` poin (`2j` vs `14j`) | Penalti ganda di atas 8 jam (`2.0/jam` di `<=8j`, lalu efektif `3.75/jam` via `ST * 1.5`) hingga cap `35`. |
| **4** | `academicLoadScore` | **`+0.407`** | `11.79` poin | `40.0` poin (`0 SKS` vs beban `H-0` berat) | Cap `40` jenuh cukup cepat pada $AL \ge 13.33$ (mis. 8 SKS praktikum + ujian). |

### 4.2 Skenario Aneh & Temuan Anomali Kritis

| Skenario Uji | Input | Output Aktual (`burnoutIndex`, `status`) | Diagnosis Kelemahan / Anomali |
| :--- | :--- | :--- | :--- |
| **Skor mentah negatif** | `2 SKS teori`, layar `2.0j`, tidur `8.5j`, `4 break` | `raw = -27.0` $\rightarrow$ **`0` (`LOW`)** | Tanpa `clamp(0, 100)`, skor negatif tidak bermakna secara klinis. Sudah ditangani dengan clamping ketat. |
| **Skor mentah $> 100$** | `8 SKS praktikum` + `2 ujian H-0` ($AL=20$), layar `15.0j`, tidur `0.0j`, `0 break` | `raw = 110.0` $\rightarrow$ **`100` (`HIGH`)** | Plafon gabungan $(40+35+35=110)$ melebihi 100. Sudah ditangani dengan clamping ketat ke `100`. |
| **Tidur 0 jam tetap zona Hijau (`LOW`)** | `3 SKS teori` ($AL=3$), layar `6.0j`, **tidur `0.0j`**, `4 break` | `academicStrain=9 + screenStrain=12 + sleepDeficit=35 - breakRelief=32` = **`24` (`LOW`)** | **Anomali klinis penting:** (1) `SLEEP_DEFICIT_CAP = 35` jenuh pada $H_{\text{sleep}} \le 2.17$ jam, sehingga `0 jam` tidur mendapat penalti **identik** dengan `2.16 jam` tidur; (2) `-32` poin dari 4 kali Active Break 2 menit secara artifisial menutupi deprivasi tidur total (*total sleep deprivation*). |
| **Beban ujian H-0 tertutup Recovery** | `3 SKS teori (H-0)` + `3 SKS praktikum (H-0)` ($AL=15.5$), layar `6.0j`, tidur `8.0j`, `4 break` | `academicStrain=40 + screenStrain=12 - breakRelief=32 - sleepBonus=5` = **`15` (`LOW`)** | **Efek kompensasi berlebihan:** pada hari puncak ujian (`H-0`), bobot break (`-32`) + bonus tidur (`-5`) hampir menghapus seluruh plafon beban akademik (`40`), sehingga indeks turun drastis ke zona hijau meski mahasiswa berada pada hari paling kritis ujian. |

---

## 5. Perbaikan Edge Case & Sentralisasi Konfigurasi

Perubahan berikut telah diterapkan dan diverifikasi dengan unit test di [burnoutScoring.test.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.test.ts):

1. **Sentralisasi Konfigurasi Tunggal** di [shared/contracts/index.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L207-L261):
   - Memindahkan seluruh konstanta kalibrasi yang sebelumnya tertanam (*hardcoded*) di `burnoutScoring.ts` (`3.0`, `40`, `2.0`, `1.5`, `35`, `8.0`, `6.0`, `8.0`, `32`, `7.5`, `5.0`) serta `EXAM_ESCALATION_CURVE` ke `BURNOUT_CONSTANTS` dan `EXAM_ESCALATION_CURVE` di `shared/contracts/index.ts` (lalu diekspor ulang dari `burnoutScoring.ts` untuk kompatibilitas mundur, serta diselaraskan pada utilitas frontend [burnoutCalculator.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/frontend/src/utils/burnoutCalculator.ts)).
   - [burnoutSync.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutSync.ts#L84-L86) kini membaca `BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS` alih-alih literal `7.0`.
2. **Penanganan Data Hilang, `NaN`, `Infinity`, Nilai Negatif, & Batas Fisik (`0–24 jam`):**
   - Menambahkan helper `toFiniteNonNegative()` dan `sanitizeDailyHours()` di [burnoutScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts#L43-L58).
   - `schedules` yang `null`/`undefined`, item jadwal nullish, atau `creditHours` bernilai negatif/`NaN`/`Infinity` ditangani aman sebagai `0` alih-alih melempar error atau menyebarkan `NaN`.
   - `totalScreenTimeHours` dan `verifiedBreakCount` bernilai `null`/`undefined`/`NaN`/`Infinity`/negatif disanitasi ke `0`, dan jam harian dibatasi ke batas domain fisik `[0, 24]`.
   - `sleepHours` membedakan secara tegas **tidur `0` jam** (valid, dihitung defisit penuh) dari **data hilang (`null` / `undefined` / `NaN` / `Infinity`)** yang diimputasi aman ke `DEFAULT_MISSING_SLEEP_HOURS = 7.0`.
   - Hasil akhir `burnoutIndex` dijamin selalu terhingga (*finite*) dan ter-clamp ketat pada $[0, 100]$.

---

## 6. Keterbatasan & Rencana Validasi (Untuk Dokumen Lomba)

### 6.1 Keterbatasan Saat Ini

1. **Belum Terkalibrasi Secara Empiris pada Populasi Mahasiswa Target:** seluruh pengali kalibrasi (`3.0`, `6.0`, `-8.0`) dan ambang zona (`40` / `75`) merupakan **asumsi desain heuristik** untuk skala 0–100, belum diturunkan dari koefisien regresi atau analisis kurva ROC pada data lapangan mahasiswa Indonesia.
2. **Kompensasi Aditif Linear & Plafon Tidur:** secara aditif, 4 kali *Active Break* (`-32` poin) dapat mengimbangi deprivasi tidur ekstrem (`0–2 jam` tidur yang jenuh di `+35`), padahal secara fisiologis mikro-break tidak dapat menggantikan restorasi tidur malam. Untuk versi berikutnya disarankan menambahkan *non-compensatory floor/guard* (mis. tidur `< 4 jam` otomatis mencegah status `LOW`).
3. **Pemisahan Sedentary & MVPA dari Skor Numerik Indeks:** beban duduk statis (`totalSedentaryHours`) dan volume MVPA belum terintegrasi langsung ke `burnoutIndex` melainkan dievaluasi secara paralel melalui `triadPillarsMet` dan mediator AI Coach.
4. **Keterbatasan Pengukuran Harian & *Self-Report*:** durasi tidur, layar (*fallback manual*), serta skor PSS-4 rentan terhadap *recall bias* dan variasi musiman (minggu kuliah biasa vs. UTS/UAS).

### 6.2 Rencana Validasi Ilmiah Bertahap (Cohort Mahasiswa)

| Tahap | Desain & Sampel | Instrumen Pembanding (*Criterion*) | Analisis & Kriteria Keberhasilan |
| :--- | :--- | :--- | :--- |
| **Tahap 1 — Validitas Konkuren & Konvergen** | Studi potong-lintang (*cross-sectional*) pada **$N \ge 120$ mahasiswa S1/S2** lintas fakultas (komputasi, teknik, humaniora) selama 2 minggu aktif + minggu UTS/UAS. | **PSS-4** (Warttig et al., 2013) untuk persepsi stres akut dan **MBI-SS** (Schaufeli et al., 2002; subskala *Emotional Exhaustion* & *Cynicism*) untuk kelelahan akademik, plus log tidur & SKS aktual. | Korelasi peringkat Spearman $\rho \ge 0.40$ ($p < 0.01$) antara `burnoutIndex` mingguan dengan skor PSS-4 dan subskala *Exhaustion* MBI-SS. |
| **Tahap 2 — Kalibrasi Bobot & Ambang Zona** | Pemodelan regresi teratur (*Ridge / mixed-effects model* berulang per mahasiswa) pada log harian 14–28 hari. | Skor MBI-SS *Exhaustion* persentil teratas & PSS-4 $\ge 8$ sebagai label referensi risiko tinggi. | Mengganti bobot heuristik (`3.0`, `6.0`, `-8.0`) dengan koefisien terkalibrasi, meninjau batas `HIGH/MODERATE` melalui analisis kurva **ROC-AUC** (target `AUC >= 0.75`), dan memverifikasi aturan *non-compensatory* untuk tidur `< 5` jam. |
| **Tahap 3 — Validitas Prediktif & Uji Kegunaan** | Studi observasional prospektif 1 semester (pra-UTS hingga pasca-UAS) + kuisioner beban pengguna. | Perubahan skor MBI-SS antar-gelombang dan insiden *missed deadline* / *self-reported fatigue* di minggu berikutnya. | Menguji apakah kenaikan `burnoutIndex` selama $\ge 3$ hari berturut-turut memprediksi lonjakan gejala *exhaustion* MBI-SS pada minggu berikutnya tanpa *alarm fatigue* berlebihan (*false alarm rate* terukur). |
