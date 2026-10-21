-- Reversão manual da migration flexible_schedule_multi_services (o Prisma não executa este arquivo).
-- Uso: docker compose exec -T db psql -U barbearia -d barbearia < backend/prisma/migrations/20261021010000_flexible_schedule_multi_services/down.sql
-- Atenção: agendamentos com vários serviços voltam com só o primeiro serviço (preço/duração totais são mantidos),
-- e horários fora da hora cheia não cabem no modelo antigo (activeSlot continua único por barbeiro|data|hora de início).
BEGIN;
ALTER TABLE "Appointment" ADD COLUMN "serviceId" TEXT, ADD COLUMN "activeSlot" TEXT;
UPDATE "Appointment" a SET "serviceId" = (SELECT s."serviceId" FROM "AppointmentService" s WHERE s."appointmentId" = a."id" ORDER BY s."sortOrder" LIMIT 1);
UPDATE "Appointment" SET "activeSlot" = "barberId" || '|' || "date" || '|' || "time" WHERE "status" <> 'CANCELLED';
ALTER TABLE "Appointment" ALTER COLUMN "serviceId" SET NOT NULL;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Appointment_activeSlot_key" ON "Appointment"("activeSlot");
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_no_overlap", DROP CONSTRAINT "Appointment_minutes_check", DROP COLUMN "startMin", DROP COLUMN "endMin";
ALTER TABLE "Block" ADD COLUMN "time" TEXT;
UPDATE "Block" SET "time" = lpad(("startMin" / 60)::text, 2, '0') || ':' || lpad(("startMin" % 60)::text, 2, '0');
ALTER TABLE "Block" ALTER COLUMN "time" SET NOT NULL;
DROP INDEX "Block_barberId_date_idx";
ALTER TABLE "Block" DROP CONSTRAINT "Block_minutes_check", DROP COLUMN "startMin", DROP COLUMN "endMin";
CREATE UNIQUE INDEX "Block_barberId_date_time_key" ON "Block"("barberId", "date", "time");
DROP TABLE "AppointmentService";
DROP TABLE "BusinessHours";
DROP TABLE "ScheduleException";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261021010000_flexible_schedule_multi_services';
COMMIT;
