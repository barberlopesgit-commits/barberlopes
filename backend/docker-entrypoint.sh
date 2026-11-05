#!/bin/sh
set -e
# O disco persistente do Render chega como root: acerta o dono e continua como o usuário node (sem root).
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${MEDIA_DIR:-uploads}"
  chown -R node:node "${MEDIA_DIR:-uploads}"
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups sh "$0" "$@"
fi
if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  npx prisma migrate deploy
else
  npx prisma db push --skip-generate
fi
node prisma/seed.js
# Primeiro administrador sem precisar de Shell (o plano grátis do Render não tem): a conta já criada no site
# com este e-mail vira ADMIN, só enquanto não existir nenhum administrador. Se a conta ainda não existir, só avisa e segue.
if [ -n "$ADMIN_EMAIL" ]; then
  node scripts/create-admin.js "$ADMIN_EMAIL" --bootstrap || echo "ADMIN_EMAIL: conta ainda não criada no site (crie e salve o Environment de novo)"
fi
# Exemplos para demonstração (cardápio, loja, eventos), também sem Shell. Só cria com tudo vazio.
if [ "$DEMO_DATA" = "true" ]; then
  node scripts/demo-data.js --if-empty || echo "DEMO_DATA: falhou (veja a mensagem acima)"
fi
exec node src/server.js
