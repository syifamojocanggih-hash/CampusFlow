-- Official migration for PRD v4.0 tables (for clean empty-DB deploys) & performance indexes:
--   - ActiveBreakSession(userId, poseVerified, startTime)
--   - UserNotification(userId, isRead)

-- 1. Ensure User.targetRecoveryScore exists if migrating from initial schema
SET @has_target_rec = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND LOWER(table_name) = 'user'
    AND column_name = 'targetRecoveryScore'
);
SET @sql_target_rec = IF(
  @has_target_rec = 0,
  'ALTER TABLE `User` ADD COLUMN `targetRecoveryScore` DOUBLE NULL DEFAULT 40.0',
  'SELECT 1'
);
PREPARE stmt_target_rec FROM @sql_target_rec;
EXECUTE stmt_target_rec;
DEALLOCATE PREPARE stmt_target_rec;

-- 2. Ensure DailyFussionLog table exists on empty-DB migrations
CREATE TABLE IF NOT EXISTS `DailyFussionLog` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `logDate` DATE NOT NULL,
    `totalScreenTimeMins` INTEGER NOT NULL DEFAULT 0,
    `sleepHours` DOUBLE NOT NULL DEFAULT 7.0,
    `academicLoadScore` DOUBLE NOT NULL DEFAULT 0.0,
    `screenFatigueScore` DOUBLE NOT NULL DEFAULT 0.0,
    `recoveryScore` DOUBLE NOT NULL DEFAULT 0.0,
    `verifiedBreakCount` INTEGER NOT NULL DEFAULT 0,
    `burnoutIndex` DOUBLE NOT NULL DEFAULT 0.0,
    `status` VARCHAR(20) NOT NULL DEFAULT 'LOW',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `DailyFussionLog_userId_logDate_key`(`userId`, `logDate`),
    CONSTRAINT `DailyFussionLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 3. Ensure ActiveBreakSession table exists on empty-DB migrations
CREATE TABLE IF NOT EXISTS `ActiveBreakSession` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `startTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `durationMins` DOUBLE NOT NULL DEFAULT 2.0,
    `poseVerified` BOOLEAN NOT NULL DEFAULT false,
    `poseType` VARCHAR(50) NOT NULL DEFAULT 'OVERHEAD_STRETCH',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ActiveBreakSession_userId_startTime_idx`(`userId`, `startTime`),
    CONSTRAINT `ActiveBreakSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 4. Create ActiveBreakSession(userId, poseVerified, startTime) index if missing
SET @has_ab_perf_idx = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND LOWER(table_name) = 'activebreaksession'
    AND index_name = 'ActiveBreakSession_userId_poseVerified_startTime_idx'
);
SET @sql_ab_perf_idx = IF(
  @has_ab_perf_idx = 0,
  'CREATE INDEX `ActiveBreakSession_userId_poseVerified_startTime_idx` ON `ActiveBreakSession`(`userId`, `poseVerified`, `startTime`)',
  'SELECT 1'
);
PREPARE stmt_ab_perf_idx FROM @sql_ab_perf_idx;
EXECUTE stmt_ab_perf_idx;
DEALLOCATE PREPARE stmt_ab_perf_idx;

-- 5. Create UserNotification(userId, isRead) index if missing
SET @has_notif_read_idx = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND LOWER(table_name) = 'usernotification'
    AND index_name = 'UserNotification_userId_isRead_idx'
);
SET @sql_notif_read_idx = IF(
  @has_notif_read_idx = 0,
  'CREATE INDEX `UserNotification_userId_isRead_idx` ON `UserNotification`(`userId`, `isRead`)',
  'SELECT 1'
);
PREPARE stmt_notif_read_idx FROM @sql_notif_read_idx;
EXECUTE stmt_notif_read_idx;
DEALLOCATE PREPARE stmt_notif_read_idx;
