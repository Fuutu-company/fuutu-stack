-- AlterTable
ALTER TABLE "app"."credit_event" ADD COLUMN     "actorUserId" TEXT;

-- CreateIndex
CREATE INDEX "credit_event_organizationId_actorUserId_createdAt_idx" ON "app"."credit_event"("organizationId", "actorUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "app"."credit_event" ADD CONSTRAINT "credit_event_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "auth"."user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
