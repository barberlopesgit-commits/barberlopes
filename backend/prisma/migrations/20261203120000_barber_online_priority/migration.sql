-- Barbeiro fora do agendamento online e ordem do "Sem preferência"
ALTER TABLE "Barber" ADD COLUMN "onlineBooking" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Barber" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;
