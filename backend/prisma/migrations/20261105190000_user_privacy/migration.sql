-- Cliente pode recusar a mensagem de retorno (15 dias) e excluir a própria conta (dados pessoais removidos).
ALTER TABLE "User" ADD COLUMN "returnMessages" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "deletedAt" TIMESTAMP(3);
