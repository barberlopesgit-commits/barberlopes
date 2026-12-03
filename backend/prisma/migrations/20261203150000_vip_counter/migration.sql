-- Plano VIP pago no balcão: o item da venda guarda o pagamento aprovado que ele gerou
-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "paymentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "SaleItem_paymentId_key" ON "SaleItem"("paymentId");

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

