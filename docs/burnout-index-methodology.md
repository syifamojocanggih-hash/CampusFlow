# Metodologi, Audit Ilmiah, & Analisis Sensitivitas — Burnout Risk Index CampusFlow

Dokumen ini mendokumentasikan secara transparan rumus matematis aktual, sumber parameter terpusat, dasar literatur ilmiah (beserta pembedaan tegas antara bukti literatur vs. asumsi heuristik desain), hasil simulasi sensitivitas pada 600 profil mahasiswa sintetis, perbaikan *edge case*, serta rencana validasi empiris CampusFlow.

---

## 1. Sumber Konfigurasi Terpusat & Rumus Eksak di Kode

Seluruh konstanta, bobot penalti, plafon (*cap*), kurva eskalasi ujian (`EXAM_ESCALATION_CURVE`), aturan *safety floor*, batas domain fisik, dan ambang zona Burnout Risk Index dipusatkan dalam **satu berkas** di [shared/contracts/index.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/contracts/index.ts#L204-L320). Implementasi perhitungan **tunggal** berada di [shared/burnout/burnoutEngine.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/burnout/burnoutEngine.ts), lalu diimpor langsung oleh backend ([burnoutScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/burnoutScoring.ts)) maupun frontend ([burnoutCalculator.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/frontend/src/utils/burnoutCalculator.ts)) sehingga *drift* rumus antar-klien dan server mustahil terjadi (terbukti lewat tes paritas 300 profil acak + kasus ekstrem). Evaluasi komplementer *24-Hour Movement Triad* (sedentary & MVPA) serta PSS tetap diproses terpisah di [clinicalScoring.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts).

### 1.1 Arsitektur Rumus Aktual: Dua Lapisan + Redaman Break + Safety Floor

Dalam dokumentasi konseptual awal, indeks pernah diringkas terlalu sederhana sebagai $(\text{AL} + \text{ST}) - \text{RS}$. Seluruh dokumen (termasuk [README.md](file:///c:/Users/ASUS/Documents/code/CampusFlow/README.md#L67-L115) dan [PRD.md](file:///c:/Users/ASUS/Documents/code/CampusFlow/docs/universal/PRD.md#L32-L71)) kini diselaraskan dengan implementasi aktual di [calculateBurnoutRiskIndex](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/burnout/burnoutEngine.ts#L198-L290):

1. **Lapisan Sub-Skor (Telemetry Sub-Scores):**
   - **Academic Load Score ($AL$)** — [calculateAcademicLoadScore](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/burnout/burnoutEngine.ts#L102-L133):
     $$AL = \sum_{i} \left(\text{SKS}_i \times w_i + P_{\text{ujian},i}\right)$$
     dengan $w_i = 1.0$ (teori) atau $w_i = 1.5$ (praktikum). Jika `isExamWeek = true` dan `examDate` valid tersedia, $P_{\text{ujian},i}$ mengikuti kurva `EXAM_ESCALATION_CURVE` (`H-0`: `+4.0`, `H-3..H-1`: `+3.0`, `H-7..H-4`: `+1.5`, `H-14..H-8`: `+0.5`, di luar rentang / sudah lewat: `0`). Jika `examDate` kosong/tidak valid, dipakai fallback `EXAM_PROXIMITY_PENALTY = 3.0`.
   - **Screen Time Fatigue ($ST$)** — [calculateScreenTimeFatigue](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/burnout/burnoutEngine.ts#L138-L148):
     $$ST = \max\left(0,\; H_{\text{screen}} - 8.0\right) \times 2.5$$
     dengan $H_{\text{screen}}$ disanitasi ke $[0, 24]$.
   - **Recovery Score ($RS$)** — [calculateRecoveryScore](file:///c:/Users/ASUS/Documents/code/CampusFlow/shared/burnout/burnoutEngine.ts#L153-L169):
     $$RS = \min\left(40,\; \frac{H_{\text{sleep}}}{8.0} \times 40\right) + (N_{\text{break}} \times 10.0)$$
     dengan $H_{\text{sleep}}$ disanitasi ke $[0, 24]$ (bila `null`/`undefined`/`NaN`, fallback ke `DEFAULT_MISSING_SLEEP_HOURS = 7.0`; nilai eksplisit `0` tetap dihitung `0`).

2. **Lapisan Kalibrasi Indeks ($0\text{–}100$) & Redaman Proporsional *Break Relief*:**
   - $\text{AcademicStrain} = \min(40,\; AL \times 3.0)$
   - $\text{ScreenStrain} = \min\left(35,\; \min(H_{\text{screen}}, 8.0) \times 2.0 + ST \times 1.5\right)$
   - $\text{SleepDeficitStrain} = \min\left(35,\; \max(0,\; 8.0 - H_{\text{sleep}}) \times 6.0\right)$
   - $\text{RawBreakRelief} = \min(32,\; N_{\text{break}} \times 8.0)$
   - **Redaman Proporsional Defisit Tidur:** agar *micro-break* 2 menit tidak menebus deprivasi tidur total secara artifisial:
     $$\text{reliefFactor} = 1 - \frac{\text{SleepDeficitStrain}}{35.0} \times (1 - 0.25) \in [0.25,\; 1.0]$$
     $$\text{EffectiveBreakRelief} = \text{RawBreakRelief} \times \text{reliefFactor}$$
   - $\text{OptimalSleepBonus} = 5.0 \;\text{jika}\; H_{\text{sleep}} \ge 7.5,\; \text{selainnya}\; 0$
   - **Raw & Clamping:**
     $$\text{raw} = \text{AcademicStrain} + \text{ScreenStrain} + \text{SleepDeficitStrain} - \text{EffectiveBreakRelief} - \text{OptimalSleepBonus}$$
     $$\text{BurnoutIndex}_{\text{raw}} = \text{round}_2\Big(\min\big(100,\; \max(0,\; \text{raw})\big)\Big)$$

3. **Lapisan *Safety Floor* Non-Kompensatoris *(Aturan Desain Klinis)*:**
   Semua ambang disimpan di `BURNOUT_CONSTANTS` (`CRITICAL_SLEEP_HOURS = 4.0`, `CRITICAL_EXAM_MAX_DAYS = 2`, `SAFETY_FLOOR_MODERATE_SCORE = 40.0`, `SAFETY_FLOOR_HIGH_SCORE = 76.0`). Jika skor mentah di bawah batas aman pada kondisi kritis berikut, zona & skor minimum otomatis dinaikkan dan dikembalikan via field `floorApplied: true` + `floorReason` (ditampilkan langsung pada kartu `TriadDashboard`):
   - **Tidur $< 4.0$ jam (`3.9` jam memicu; `4.0` jam tidak):** zona minimal **`MODERATE` (Kuning, $\ge 40$)** apa pun jumlah *Active Break*.
   - **Ujian kritis `H-0` s/d `H-2` (`0 <= daysUntil <= 2`):** zona minimal **`MODERATE` (Kuning, $\ge 40$)**. *Catatan kritik desain:* pemicu menggunakan jendela hari ujian aktual `H-0..H-2` secara langsung tanpa mensyaratkan beban SKS menyentuh `ACADEMIC_STRAIN_CAP = 40`, karena mahasiswa dengan 1 ujian penting hari-H (`AL = 6`) yang tidur 8 jam + 4 break seharusnya tetap tidak diklasifikasikan `"aman / LOW"` pada hari ujiannya.
   - **Kombinasi tidur $< 4.0$ jam DAN ujian $\le \text{H-2}$:** zona minimal **`HIGH` (Merah, $\ge 76$)**.

> [!IMPORTANT]
> **Pemisahan Sedentary & MVPA (Evaluasi Paralel):** Dalam implementasi kode, `totalSedentaryHours` dan `totalMvpaMinutes` **tidak** menjadi suku numerik di dalam `calculateBurnoutRiskIndex()`. Keduanya dievaluasi secara paralel pada modul **24-Hour Movement Triad** ([evaluate24HourTriad](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/src/services/clinicalScoring.ts#L98-L132)) untuk menghitung `triadPillarsMet` (`0–3`), `mvpaPerSedentaryRatio`, `sedentaryRiskStatus`, serta konteks intervensi AI Coach.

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
| **Active Break (`+10 RS` / `-8 Index` & redaman defisit tidur)** | **Albulescu, P. et al. (2022).** "Give me a break!" A systematic review and meta-analysis on the efficacy of micro-breaks. *PLOS ONE*, DOI: [`10.1371/journal.pone.0272460`](https://doi.org/10.1371/journal.pone.0272460). | Meta-analisis 22 sampel ($N = 2{,}335$): *micro-breaks* (`< 10 menit`) **berkaitan dengan peningkatan *vigor* ($d = 0.36$) dan penurunan kelelahan / *fatigue* ($d = 0.35$)** dengan ukuran efek kecil-sedang (bukan klaim langsung "menurunkan burnout"). | Bobot `+10` di *Recovery Score* dan `-8` per sesi (diredam hingga `25%` saat defisit tidur maksimal) adalah **asumsi desain insentif perilaku, belum tervalidasi klinis**. |
| **Instrumen Validasi Stres & Burnout** | **Cohen, S., Kamarck, T., & Mermelstein, R. (1983) / Cohen, S., & Williamson, G. (1988).**<br>**Warttig, S. L. et al. (2013).** New, normative, English-sample data for the Short Form Perceived Stress Scale (PSS-4). *J. Health Psychol.*, 18(12):1617–1628. DOI: [`10.1177/1359105313508346`](https://doi.org/10.1177/1359105313508346).<br>**Schaufeli, W. B. et al. (2002).** Burnout and engagement in university students (MBI-SS). *J. Cross-Cult. Psychol.*, DOI: [`10.1177/0022022102033005003`](https://doi.org/10.1177/0022022102033005003). | PSS-4 mengukur persepsi stres subjektif jangka pendek dengan data normatif $n=1{,}568$ (Warttig et al., 2013). MBI-SS adalah instrumen standar internasional *academic burnout* tiga dimensi (*Exhaustion, Cynicism, Efficacy*). | Cutoff PSS-4 (`>= 8`, `>= 13`) dan ambang Burnout Index (`40`, `75`) merupakan **asumsi desain, belum tervalidasi** sebagai kriteria diagnostik. |

---

## 4. Analisis Sensitivitas Model & Simulasi 600 Profil Mahasiswa Sintetis

> [!NOTE]
> **Status Metodologis:** Simulasi di bawah ini adalah **analisis sensitivitas model** (*seeded synthetic simulation* via [sim-burnout-sensitivity.ts](file:///c:/Users/ASUS/Documents/code/CampusFlow/backend/scripts/sim-burnout-sensitivity.ts), PRNG *Mulberry32*, `N = 600` profil), **bukan validasi empiris/klinis** terhadap mahasiswa nyata. Parameter sintetis: `1–5` mata kuliah/hari (`1–4` SKS, 30% praktikum, 35% ujian `H-0..H-14`), layar `1.0–16.0` jam/hari, tidur `0.0–10.0` jam/hari, dan *Active Break* `0–6` sesi/hari.

### 4.1 Perbandingan Distribusi Sebelum vs. Sesudah *Safety Floor* & Redaman Break ($N = 600$)

| Metrik Simulasi (`N = 600`) | Model Lama *(Pra-Safety Floor)* | Model Baru *(Redaman Break + Safety Floor)* | Perubahan / Dampak |
| :--- | :--- | :--- | :--- |
| **Distribusi Zona `LOW` (Hijau)** | `268` (`44.67%`) | `171` (`28.50%`) | Turun `-97` profil (seluruh kasus berisiko tinggi berpindah dari "aman") |
| **Distribusi Zona `MODERATE` (Kuning)** | `263` (`43.83%`) | `286` (`47.67%`) | Naik `+23` profil |
| **Distribusi Zona `HIGH` (Merah)** | `69` (`11.50%`) | `143` (`23.83%`) | Naik `+74` profil |
| **Rata-rata Skor ± SD** | `43.85 ± 25.11` | `52.03 ± 26.76` | Pergeseran konservatif `+8.18` poin ke arah kehati-hatian |
| **Profil Tidur `< 4` Jam di Zona `LOW`** | **`40` kasus (Anomali)** | **`0` (`NOL`)** | **100% tertutup** oleh redaman & floor `>= 40` |
| **Profil Ujian `H-0` di Zona `LOW`** | **`21` kasus (Anomali)** | **`0` (`NOL`)** | **100% tertutup** oleh floor ujian `H-0..H-2` |
| **Tidur `< 4` Jam + Ujian `<= H-2` tidak `HIGH`** | **`27` kasus (Anomali)** | **`0` (`NOL`)** | **100% dinaikkan** ke zona minimal `HIGH (>= 76)` |
| **Profil Terpicu *Safety Floor* (`floorApplied`)** | — | `56 / 600` (`9.33%`) | Alasan eksplisit ditampilkan lewat `floorReason` |

### 4.2 Skenario Aneh & Penyelesaian Anomali

| Skenario Uji | Input | Sebelum Perbaikan | Sesudah Perbaikan (`burnoutEngine.ts`) |
| :--- | :--- | :--- | :--- |
| **Skor mentah negatif** | `2 SKS teori`, layar `2.0j`, tidur `8.5j`, `4 break` | `0` (`LOW`) | **`0` (`LOW`)**, `floorApplied: false` |
| **Skor mentah $> 100$** | `8 SKS praktikum + 2 H-0`, layar `15.0j`, tidur `0.0j`, `0 break` | `100` (`HIGH`) | **`100` (`HIGH`)** |
| **Tidur `0 jam` + `4 break`** | `3 SKS teori`, layar `6.0j`, tidur `0.0j`, `4 break` | `24` (`LOW`) *(Anomali)* | **`48` (`MODERATE`)** — `breakRelief` diredam ke `25%` (`-8`) |
| **Tidur `3.9 jam` super-ringan + `4 break`** | `1 SKS teori`, layar `1.0j`, tidur `3.9j`, `4 break` | `< 40` (`LOW`) *(Anomali)* | **`40` (`MODERATE`)**, `floorApplied: true` (*"Zona dinaikkan karena tidur < 4 jam"*) |
| **Ujian `H-0` + tidur `8j` + `4 break`** | `3 SKS teori + 3 SKS praktikum (H-0)`, layar `6.0j`, tidur `8.0j`, `4 break` | `15` (`LOW`) *(Anomali)* | **`40` (`MODERATE`)**, `floorApplied: true` (*"Zona dinaikkan karena ujian mendekat (H-0 s/d H-2)"*) |
| **Kombinasi tidur `3.9j` + ujian `H-2` + `4 break`** | `2 SKS teori (H-2)`, layar `2.0j`, tidur `3.9j`, `4 break` | `< 76` (`LOW/MODERATE`) | **`76` (`HIGH`)**, `floorApplied: true` (*"Zona dinaikkan ke Risiko Tinggi karena tidur < 4 jam dan ujian <= H-2"*) |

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
2. **Solusi Terimplementasi — Redaman Break Relief & Safety Floor Non-Kompensatoris:** `breakRelief` diredam hingga `25%` saat defisit tidur berada pada cap maksimum, dan *safety floor* memastikan tidur `< 4 jam` atau ujian `H-0..H-2` tidak pernah masuk zona `LOW` (atau naik ke `HIGH` bila bersamaan), disertai transparansi alasan (`floorReason`) di UI `TriadDashboard`. *(Catatan desain: batas `40`/`75` dan pengali kalibrasi tetap perlu kalibrasi statistik pada kohort nyata di §6.2).*
3. **Pemisahan Sedentary & MVPA dari Skor Numerik Indeks:** beban duduk statis (`totalSedentaryHours`) dan volume MVPA belum terintegrasi langsung ke `burnoutIndex` melainkan dievaluasi secara paralel melalui `triadPillarsMet` dan mediator AI Coach.
4. **Keterbatasan Pengukuran Harian & *Self-Report*:** durasi tidur, layar (*fallback manual*), serta skor PSS-4 rentan terhadap *recall bias* dan variasi musiman (minggu kuliah biasa vs. UTS/UAS).

### 6.2 Rencana Validasi Ilmiah Bertahap (Cohort Mahasiswa)

| Tahap | Desain & Sampel | Instrumen Pembanding (*Criterion*) | Analisis & Kriteria Keberhasilan |
| :--- | :--- | :--- | :--- |
| **Tahap 1 — Validitas Konkuren & Konvergen** | Studi potong-lintang (*cross-sectional*) pada **$N \ge 120$ mahasiswa S1/S2** lintas fakultas (komputasi, teknik, humaniora) selama 2 minggu aktif + minggu UTS/UAS. | **PSS-4** (Warttig et al., 2013) untuk persepsi stres akut dan **MBI-SS** (Schaufeli et al., 2002; subskala *Emotional Exhaustion* & *Cynicism*) untuk kelelahan akademik, plus log tidur & SKS aktual. | Korelasi peringkat Spearman $\rho \ge 0.40$ ($p < 0.01$) antara `burnoutIndex` mingguan dengan skor PSS-4 dan subskala *Exhaustion* MBI-SS. |
| **Tahap 2 — Kalibrasi Bobot & Ambang Zona** | Pemodelan regresi teratur (*Ridge / mixed-effects model* berulang per mahasiswa) pada log harian 14–28 hari. | Skor MBI-SS *Exhaustion* persentil teratas & PSS-4 $\ge 8$ sebagai label referensi risiko tinggi. | Mengganti bobot heuristik (`3.0`, `6.0`, `-8.0`) dengan koefisien terkalibrasi, meninjau batas `HIGH/MODERATE` melalui analisis kurva **ROC-AUC** (target `AUC >= 0.75`), dan memverifikasi aturan *non-compensatory* untuk tidur `< 5` jam. |
| **Tahap 3 — Validitas Prediktif & Uji Kegunaan** | Studi observasional prospektif 1 semester (pra-UTS hingga pasca-UAS) + kuisioner beban pengguna. | Perubahan skor MBI-SS antar-gelombang dan insiden *missed deadline* / *self-reported fatigue* di minggu berikutnya. | Menguji apakah kenaikan `burnoutIndex` selama $\ge 3$ hari berturut-turut memprediksi lonjakan gejala *exhaustion* MBI-SS pada minggu berikutnya tanpa *alarm fatigue* berlebihan (*false alarm rate* terukur). |
