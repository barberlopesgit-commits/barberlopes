-- Combos (serviços que juntam outros) e o item do plano VIP que pagou cada uso
-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "includes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "VipUsage" ADD COLUMN     "quotaServiceId" TEXT;

