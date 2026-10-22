-- CreateEnum
CREATE TYPE "RegistrationStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'CANCELLED', 'REFUNDED', 'PAYMENT_REVIEW');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "capacity" INTEGER,
ADD COLUMN     "feeCents" INTEGER,
ADD COLUMN     "registrationOpen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "seatsTaken" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "registrationId" TEXT;

-- CreateTable
CREATE TABLE "EventRegistration" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "participantName" TEXT NOT NULL,
    "artistName" TEXT,
    "phone" TEXT NOT NULL,
    "notes" TEXT,
    "eventTitle" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "seatHeld" BOOLEAN NOT NULL DEFAULT true,
    "idempotencyKey" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EventRegistration_number_key" ON "EventRegistration"("number");

-- CreateIndex
CREATE INDEX "EventRegistration_eventId_status_idx" ON "EventRegistration"("eventId", "status");

-- CreateIndex
CREATE INDEX "EventRegistration_status_expiresAt_idx" ON "EventRegistration"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "EventRegistration_userId_idempotencyKey_key" ON "EventRegistration"("userId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Garantias no banco (o Prisma não modela CHECK nem índice parcial).
ALTER TABLE "Event" ADD CONSTRAINT "Event_seats_valid" CHECK ("seatsTaken" >= 0 AND ("capacity" IS NULL OR "capacity" >= 1));
ALTER TABLE "Event" ADD CONSTRAINT "Event_fee_valid" CHECK ("feeCents" IS NULL OR "feeCents" >= 0);
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_amount_valid" CHECK ("amountCents" >= 0);
-- Uma inscrição ativa por pessoa em cada evento (evita inscrição e pagamento duplicados).
CREATE UNIQUE INDEX "EventRegistration_one_active_per_user" ON "EventRegistration"("eventId", "userId")
  WHERE "status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_REVIEW');
