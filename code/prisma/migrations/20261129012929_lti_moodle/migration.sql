-- Moodle / LTI 1.3 support: platforms, user and course links, gradebook
-- placements, single-use login state, one-time login tickets, the grade outbox
-- and the tool's own signing key. Purely additive.
--
-- NOTE: `prisma migrate dev` also emitted DROP INDEX
-- "KnowledgeChunk_embedding_hnsw_idx" here, as it does for every migration,
-- because a vector operator-class index cannot be expressed in schema.prisma and
-- reads as drift. Removed by hand: the index is kept (see
-- 20261128233600_recreate_embedding_hnsw_index).

-- CreateEnum
CREATE TYPE "LmsScoreMode" AS ENUM ('LATEST', 'BEST');

-- CreateEnum
CREATE TYPE "LmsGradeStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "LmsPlatform" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "authUrl" TEXT NOT NULL,
    "tokenUrl" TEXT NOT NULL,
    "jwksUrl" TEXT NOT NULL,
    "roleMap" JSONB NOT NULL,
    "gradePassback" BOOLEAN NOT NULL DEFAULT true,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LmsPlatform_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsUserLink" (
    "id" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "moodleUserId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LmsUserLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsCourseLink" (
    "id" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "moodleCourseId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "membershipsUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LmsCourseLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsResourceLink" (
    "id" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "resourceLinkId" TEXT NOT NULL,
    "moodleCourseId" TEXT NOT NULL,
    "moduleInstanceId" TEXT NOT NULL,
    "lineItemUrl" TEXT,
    "sendGrades" BOOLEAN NOT NULL DEFAULT true,
    "scoreMode" "LmsScoreMode" NOT NULL DEFAULT 'LATEST',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LmsResourceLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsLaunch" (
    "id" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "nonceHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "LmsLaunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsTicket" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "redirectTo" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LmsTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsGradeSync" (
    "id" TEXT NOT NULL,
    "resourceLinkId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "status" "LmsGradeStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LmsGradeSync_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LmsKey" (
    "id" TEXT NOT NULL DEFAULT 'current',
    "kid" TEXT NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "privateKeyCipher" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LmsKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LmsPlatform_issuer_clientId_key" ON "LmsPlatform"("issuer", "clientId");

-- CreateIndex
CREATE INDEX "LmsUserLink_userId_idx" ON "LmsUserLink"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsUserLink_platformId_moodleUserId_key" ON "LmsUserLink"("platformId", "moodleUserId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsUserLink_platformId_userId_key" ON "LmsUserLink"("platformId", "userId");

-- CreateIndex
CREATE INDEX "LmsCourseLink_courseId_idx" ON "LmsCourseLink"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsCourseLink_platformId_moodleCourseId_key" ON "LmsCourseLink"("platformId", "moodleCourseId");

-- CreateIndex
CREATE INDEX "LmsResourceLink_moduleInstanceId_idx" ON "LmsResourceLink"("moduleInstanceId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsResourceLink_platformId_resourceLinkId_key" ON "LmsResourceLink"("platformId", "resourceLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsLaunch_stateHash_key" ON "LmsLaunch"("stateHash");

-- CreateIndex
CREATE INDEX "LmsLaunch_expiresAt_idx" ON "LmsLaunch"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "LmsTicket_tokenHash_key" ON "LmsTicket"("tokenHash");

-- CreateIndex
CREATE INDEX "LmsTicket_expiresAt_idx" ON "LmsTicket"("expiresAt");

-- CreateIndex
CREATE INDEX "LmsGradeSync_status_createdAt_idx" ON "LmsGradeSync"("status", "createdAt");

-- CreateIndex
CREATE INDEX "LmsGradeSync_resourceLinkId_userId_idx" ON "LmsGradeSync"("resourceLinkId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "LmsKey_kid_key" ON "LmsKey"("kid");

-- AddForeignKey
ALTER TABLE "LmsUserLink" ADD CONSTRAINT "LmsUserLink_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "LmsPlatform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsUserLink" ADD CONSTRAINT "LmsUserLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsCourseLink" ADD CONSTRAINT "LmsCourseLink_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "LmsPlatform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsCourseLink" ADD CONSTRAINT "LmsCourseLink_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsResourceLink" ADD CONSTRAINT "LmsResourceLink_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "LmsPlatform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsResourceLink" ADD CONSTRAINT "LmsResourceLink_moduleInstanceId_fkey" FOREIGN KEY ("moduleInstanceId") REFERENCES "ModuleInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsLaunch" ADD CONSTRAINT "LmsLaunch_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "LmsPlatform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsTicket" ADD CONSTRAINT "LmsTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsGradeSync" ADD CONSTRAINT "LmsGradeSync_resourceLinkId_fkey" FOREIGN KEY ("resourceLinkId") REFERENCES "LmsResourceLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LmsGradeSync" ADD CONSTRAINT "LmsGradeSync_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
