-- Idempotent base table creation for clean/empty database deploys before 20261118083000_add_exam_date_to_academic_schedule
CREATE TABLE IF NOT EXISTS `AcademicSchedule` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `dayOfWeek` INTEGER NOT NULL,
    `subjectName` VARCHAR(120) NOT NULL,
    `creditHours` DOUBLE NOT NULL DEFAULT 2.0,
    `isPracticum` BOOLEAN NOT NULL DEFAULT false,
    `isExamWeek` BOOLEAN NOT NULL DEFAULT false,
    `classType` VARCHAR(20) NOT NULL DEFAULT 'teori',
    `startTime` VARCHAR(10) NULL,
    `endTime` VARCHAR(10) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AcademicSchedule_userId_dayOfWeek_idx`(`userId`, `dayOfWeek`),
    CONSTRAINT `AcademicSchedule_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
