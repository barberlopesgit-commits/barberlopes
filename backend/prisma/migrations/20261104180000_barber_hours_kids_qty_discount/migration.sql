-- Serviço infantil (várias crianças no mesmo agendamento, só com barbeiro que corta infantil)
ALTER TABLE "Service" ADD COLUMN "kids" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AppointmentService" ADD COLUMN "qty" INTEGER NOT NULL DEFAULT 1;

-- Desconto de retorno (mensagem dos 15 dias): fica no cliente até ser usado e na reserva que o usou
ALTER TABLE "User" ADD COLUMN "returnDiscountPct" INTEGER, ADD COLUMN "returnDiscountUntil" TIMESTAMP(3);
ALTER TABLE "Appointment" ADD COLUMN "discountPct" INTEGER, ADD COLUMN "discountUntil" TIMESTAMP(3);

-- Horário semanal de cada barbeiro (sem linhas = segue o horário da barbearia)
CREATE TABLE "BarberHours" (
    "barberId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT true,
    "openMin" INTEGER NOT NULL,
    "closeMin" INTEGER NOT NULL,
    "breakStartMin" INTEGER,
    "breakEndMin" INTEGER,
    CONSTRAINT "BarberHours_pkey" PRIMARY KEY ("barberId","weekday")
);
ALTER TABLE "BarberHours" ADD CONSTRAINT "BarberHours_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Configurações editáveis pelo dono
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);
