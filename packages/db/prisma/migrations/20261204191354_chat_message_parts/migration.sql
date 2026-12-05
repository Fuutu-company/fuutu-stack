-- AlterTable
ALTER TABLE "app"."chat_message" ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "parts" JSONB;
