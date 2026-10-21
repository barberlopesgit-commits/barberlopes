-- Etapa 2: horários com minutos, vários serviços por agendamento e trava de sobreposição no banco.
-- Escrita à mão para MIGRAR os dados existentes (o SQL gerado pelo Prisma apagaria colunas sem copiar).
-- Reversão: ver down.sql nesta pasta.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1) Serviços de cada agendamento (nome/preço/duração congelados) ------------------------------
CREATE TABLE "AppointmentService" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "duration" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AppointmentService_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AppointmentService_serviceId_idx" ON "AppointmentService"("serviceId");
CREATE UNIQUE INDEX "AppointmentService_appointmentId_serviceId_key" ON "AppointmentService"("appointmentId", "serviceId");
ALTER TABLE "AppointmentService" ADD CONSTRAINT "AppointmentService_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppointmentService" ADD CONSTRAINT "AppointmentService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cada agendamento antigo vira um item com o serviço único que ele tinha (preço/duração que já estavam gravados nele).
INSERT INTO "AppointmentService" ("id", "appointmentId", "serviceId", "name", "priceCents", "duration", "sortOrder")
SELECT 'mig' || substr(md5(a."id" || a."serviceId"), 1, 22), a."id", a."serviceId", s."name", a."priceCents", a."duration", 0
FROM "Appointment" a JOIN "Service" s ON s."id" = a."serviceId";

-- 2) Agendamento: início/fim em minutos -------------------------------------------------------
ALTER TABLE "Appointment" ADD COLUMN "startMin" INTEGER, ADD COLUMN "endMin" INTEGER;
UPDATE "Appointment"
SET "startMin" = split_part("time", ':', 1)::int * 60 + split_part("time", ':', 2)::int,
    "endMin"   = split_part("time", ':', 1)::int * 60 + split_part("time", ':', 2)::int + "duration";
ALTER TABLE "Appointment" ALTER COLUMN "startMin" SET NOT NULL, ALTER COLUMN "endMin" SET NOT NULL;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_minutes_check" CHECK ("startMin" >= 0 AND "endMin" > "startMin" AND "endMin" <= 1440);

-- A trava antiga (activeSlot UNIQUE por hora cheia) dá lugar a uma que considera a duração:
-- o mesmo barbeiro não pode ter dois atendimentos não cancelados com intervalos que se cruzam.
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_no_overlap" EXCLUDE USING gist (
    "barberId" WITH =, "date" WITH =, int4range("startMin", "endMin") WITH &&
) WHERE ("status" <> 'CANCELLED');

ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_serviceId_fkey";
DROP INDEX "Appointment_activeSlot_key";
ALTER TABLE "Appointment" DROP COLUMN "activeSlot", DROP COLUMN "serviceId";

-- 3) Bloqueio: intervalo em vez de uma hora cheia ---------------------------------------------
ALTER TABLE "Block" ADD COLUMN "startMin" INTEGER, ADD COLUMN "endMin" INTEGER;
UPDATE "Block"
SET "startMin" = split_part("time", ':', 1)::int * 60 + split_part("time", ':', 2)::int,
    "endMin"   = split_part("time", ':', 1)::int * 60 + split_part("time", ':', 2)::int + 60;
ALTER TABLE "Block" ALTER COLUMN "startMin" SET NOT NULL, ALTER COLUMN "endMin" SET NOT NULL;
ALTER TABLE "Block" ADD CONSTRAINT "Block_minutes_check" CHECK ("startMin" >= 0 AND "endMin" > "startMin" AND "endMin" <= 1440);
DROP INDEX "Block_barberId_date_time_key";
ALTER TABLE "Block" DROP COLUMN "time";
CREATE INDEX "Block_barberId_date_idx" ON "Block"("barberId", "date");

-- 4) Horário de funcionamento e exceções (preenchidos pelo seed a partir do .env, se vazios) ----
CREATE TABLE "BusinessHours" (
    "weekday" INTEGER NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT true,
    "openMin" INTEGER NOT NULL DEFAULT 540,
    "closeMin" INTEGER NOT NULL DEFAULT 1200,
    "breakStartMin" INTEGER,
    "breakEndMin" INTEGER,
    CONSTRAINT "BusinessHours_pkey" PRIMARY KEY ("weekday"),
    CONSTRAINT "BusinessHours_check" CHECK ("weekday" BETWEEN 0 AND 6 AND "openMin" >= 0 AND "closeMin" > "openMin" AND "closeMin" <= 1440)
);

CREATE TABLE "ScheduleException" (
    "date" TEXT NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT true,
    "openMin" INTEGER,
    "closeMin" INTEGER,
    "breakStartMin" INTEGER,
    "breakEndMin" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScheduleException_pkey" PRIMARY KEY ("date")
);
