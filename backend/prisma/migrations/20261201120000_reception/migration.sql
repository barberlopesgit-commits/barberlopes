-- Recepção: cadastro no balcão, confirmação do contato por código e registro de quem marcou o horário.
ALTER TABLE "User" ADD COLUMN "registeredById" TEXT;
ALTER TABLE "User" ADD COLUMN "contactVerifiedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "contactCodeHash" TEXT;
ALTER TABLE "User" ADD COLUMN "contactCodeSentAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "contactCodeAttempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Appointment" ADD COLUMN "createdById" TEXT;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
