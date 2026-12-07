-- CreateTable
CREATE TABLE "app"."credit_member_usage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "meterKey" TEXT NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "included" INTEGER NOT NULL DEFAULT 0,
    "consumed" INTEGER NOT NULL DEFAULT 0,
    "cap" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_member_usage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_member_usage_organizationId_meterKey_idx" ON "app"."credit_member_usage"("organizationId", "meterKey");

-- CreateIndex
CREATE INDEX "credit_member_usage_userId_idx" ON "app"."credit_member_usage"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "credit_member_usage_organizationId_userId_meterKey_key" ON "app"."credit_member_usage"("organizationId", "userId", "meterKey");

-- AddForeignKey
ALTER TABLE "app"."credit_member_usage" ADD CONSTRAINT "credit_member_usage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "auth"."organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."credit_member_usage" ADD CONSTRAINT "credit_member_usage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "auth"."user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
