-- DropForeignKey
ALTER TABLE "app"."audit_log" DROP CONSTRAINT "audit_log_organizationId_fkey";

-- DropIndex
DROP INDEX "app"."audit_log_createdAt_idx";

-- DropIndex
DROP INDEX "app"."audit_log_organizationId_idx";

-- DropIndex
DROP INDEX "app"."audit_log_userId_idx";

-- AlterTable
ALTER TABLE "app"."audit_log" ADD COLUMN     "actorId" TEXT,
ADD COLUMN     "actorType" TEXT,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "impersonatorId" TEXT,
ADD COLUMN     "outcome" TEXT NOT NULL DEFAULT 'success',
ADD COLUMN     "requestId" TEXT,
ADD COLUMN     "scope" TEXT,
ADD COLUMN     "severity" TEXT,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "targetId" TEXT,
ADD COLUMN     "targetType" TEXT;

-- CreateIndex
CREATE INDEX "audit_log_organizationId_createdAt_id_idx" ON "app"."audit_log"("organizationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_log_userId_createdAt_idx" ON "app"."audit_log"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "audit_log_createdAt_id_idx" ON "app"."audit_log"("createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_log_targetType_targetId_idx" ON "app"."audit_log"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "audit_log_actorId_idx" ON "app"."audit_log"("actorId");

-- CreateIndex
CREATE INDEX "audit_log_category_createdAt_idx" ON "app"."audit_log"("category", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "audit_log_expiresAt_idx" ON "app"."audit_log"("expiresAt");
