-- Idempotensi verifikasi Active Break per sesi lock.
-- Satu sesi lock hanya boleh menghasilkan satu baris ActiveBreakSession.
ALTER TABLE `ActiveBreakSession`
  ADD COLUMN `clientSessionId` VARCHAR(100) NULL;

CREATE UNIQUE INDEX `ActiveBreakSession_userId_clientSessionId_key`
  ON `ActiveBreakSession`(`userId`, `clientSessionId`);
