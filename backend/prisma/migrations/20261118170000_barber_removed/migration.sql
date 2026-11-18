-- Barbeiro removido da equipe: some da lista e do agendamento, e o histórico (atendimentos e comissões) continua.
ALTER TABLE "Barber" ADD COLUMN "removedAt" TIMESTAMP(3);
