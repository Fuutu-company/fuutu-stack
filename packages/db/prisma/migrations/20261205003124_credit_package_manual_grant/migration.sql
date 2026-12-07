-- AlterTable
ALTER TABLE "app"."credit_package" ADD COLUMN     "category" TEXT,
ADD COLUMN     "customerNote" TEXT,
ADD COLUMN     "revokedAt" TIMESTAMP(3);
