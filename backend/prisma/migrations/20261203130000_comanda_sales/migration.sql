-- Comanda: itens vendidos no balcão (produto, avulso, VIP, evento) e comissão de venda
-- CreateEnum
CREATE TYPE "SaleItemKind" AS ENUM ('PRODUCT', 'CUSTOM', 'VIP', 'EVENT');

-- AlterTable
ALTER TABLE "AppointmentService" ADD COLUMN     "extra" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Commission" ADD COLUMN     "saleItemId" TEXT,
ALTER COLUMN "appointmentId" DROP NOT NULL,
ALTER COLUMN "serviceId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Sale" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "appointmentId" TEXT,
    "userId" TEXT,
    "customerName" TEXT,
    "method" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaleItem" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "kind" "SaleItemKind" NOT NULL,
    "description" TEXT NOT NULL,
    "variantId" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "sellerBarberId" TEXT,
    "commissionBps" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SaleItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Sale_number_key" ON "Sale"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Sale_appointmentId_key" ON "Sale"("appointmentId");

-- CreateIndex
CREATE INDEX "Sale_date_idx" ON "Sale"("date");

-- CreateIndex
CREATE INDEX "SaleItem_saleId_idx" ON "SaleItem"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "Commission_saleItemId_key" ON "Commission"("saleItemId");

-- AddForeignKey
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_sellerBarberId_fkey" FOREIGN KEY ("sellerBarberId") REFERENCES "Barber"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Toda comissão tem origem: serviço de um atendimento ou item vendido no balcão.
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_source_check" CHECK (("appointmentId" IS NOT NULL AND "serviceId" IS NOT NULL) OR "saleItemId" IS NOT NULL);
-- Venda nunca negativa.
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_values_check" CHECK ("qty" > 0 AND "unitPriceCents" >= 0 AND "totalCents" >= 0 AND "commissionBps" BETWEEN 0 AND 10000);
