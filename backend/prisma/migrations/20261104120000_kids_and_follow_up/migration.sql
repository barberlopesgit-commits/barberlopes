-- Barbeiro que atende crianças (card "Infantil" no agendamento)
ALTER TABLE "Barber" ADD COLUMN "kids" BOOLEAN NOT NULL DEFAULT false;

-- Mensagem de retorno 15 dias depois do atendimento concluído (enviada uma vez só)
ALTER TABLE "Appointment" ADD COLUMN "followUpSentAt" TIMESTAMP(3);
