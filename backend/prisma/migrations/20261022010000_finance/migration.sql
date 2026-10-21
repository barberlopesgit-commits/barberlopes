-- CreateEnum
CREATE TYPE "EntryType" AS ENUM ('INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "EntryStatus" AS ENUM ('PENDING', 'SETTLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "Activity" AS ENUM ('BARBERSHOP', 'VIP', 'STORE', 'EVENTS', 'OTHER');

-- CreateEnum
CREATE TYPE "CommissionStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "FinancialEntry" (
    "id" TEXT NOT NULL,
    "type" "EntryType" NOT NULL,
    "activity" "Activity" NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "date" TEXT NOT NULL,
    "dueDate" TEXT,
    "settledOn" TEXT,
    "status" "EntryStatus" NOT NULL DEFAULT 'PENDING',
    "method" TEXT,
    "notes" TEXT,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionRule" (
    "id" TEXT NOT NULL,
    "barberId" TEXT,
    "serviceId" TEXT,
    "percentBps" INTEGER,
    "fixedCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommissionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Commission" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "barberId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "baseCents" INTEGER NOT NULL,
    "commissionCents" INTEGER NOT NULL,
    "rule" TEXT NOT NULL,
    "status" "CommissionStatus" NOT NULL DEFAULT 'PENDING',
    "payoutId" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Commission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionPayout" (
    "id" TEXT NOT NULL,
    "barberId" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "paidOn" TEXT NOT NULL,
    "method" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommissionPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinancialEntry_type_date_idx" ON "FinancialEntry"("type", "date");

-- CreateIndex
CREATE INDEX "FinancialEntry_activity_date_idx" ON "FinancialEntry"("activity", "date");

-- CreateIndex
CREATE INDEX "FinancialEntry_status_idx" ON "FinancialEntry"("status");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialEntry_sourceType_sourceId_key" ON "FinancialEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionRule_barberId_serviceId_key" ON "CommissionRule"("barberId", "serviceId");

-- CreateIndex
CREATE INDEX "Commission_barberId_date_idx" ON "Commission"("barberId", "date");

-- CreateIndex
CREATE INDEX "Commission_status_idx" ON "Commission"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Commission_appointmentId_serviceId_key" ON "Commission"("appointmentId", "serviceId");

-- AddForeignKey
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "CommissionPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionPayout" ADD CONSTRAINT "CommissionPayout_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Valores coerentes: lançamento positivo e taxa entre 0 e o valor; regra com exatamente um tipo (percentual 0-100% ou fixo).
ALTER TABLE "FinancialEntry" ADD CONSTRAINT "FinancialEntry_amount_check" CHECK ("amountCents" > 0 AND "feeCents" >= 0 AND "feeCents" <= "amountCents");
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_value_check" CHECK ((("percentBps" IS NOT NULL) <> ("fixedCents" IS NOT NULL)) AND ("percentBps" IS NULL OR "percentBps" BETWEEN 0 AND 10000) AND ("fixedCents" IS NULL OR "fixedCents" >= 0));
ALTER TABLE "Commission" ADD CONSTRAINT "Commission_value_check" CHECK ("baseCents" >= 0 AND "commissionCents" >= 0);
-- A regra "geral" (sem barbeiro e sem serviço) é única: o UNIQUE comum não impede dois NULLs.
CREATE UNIQUE INDEX "CommissionRule_default_key" ON "CommissionRule" ((1)) WHERE "barberId" IS NULL AND "serviceId" IS NULL;
CREATE UNIQUE INDEX "CommissionRule_barber_only_key" ON "CommissionRule" ("barberId") WHERE "serviceId" IS NULL;
CREATE UNIQUE INDEX "CommissionRule_service_only_key" ON "CommissionRule" ("serviceId") WHERE "barberId" IS NULL;
