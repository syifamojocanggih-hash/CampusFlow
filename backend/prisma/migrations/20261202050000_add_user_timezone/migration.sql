-- Additive safe migration: simpan preferensi zona waktu IANA per pengguna (default Asia/Jakarta)
ALTER TABLE `User` ADD COLUMN `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta';
