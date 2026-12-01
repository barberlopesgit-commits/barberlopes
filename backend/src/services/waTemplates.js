// Modelos (templates) do WhatsApp oficial da Meta. Mensagem que a barbearia envia primeiro (confirmação, lembrete...)
// só sai pela API oficial com modelo aprovado. O mesmo texto vira a mensagem do log, da Z-API e do histórico de avisos.
// Cadastre cada um no WhatsApp Manager com este nome, idioma Português (BR) e o corpo igual ao daqui. Categoria Utilidade,
// exceto retorno_cliente e retorno_cliente_desconto, que são Marketing (passo a passo em PRODUCAO.md, seção 10.2).
// Regras da Meta: o corpo não começa nem termina com variável.
export const TEMPLATES = {
  agendamento_confirmado: 'Olá, {{1}}! Seu horário na {{2}} está confirmado: {{3}} com {{4}}. Para desmarcar, use o site ou fale com a barbearia.',
  lembrete_agendamento: 'Lembrete: hoje às {{1}} você tem {{2}} com {{3}} na {{4}}. Te esperamos!',
  agendamento_cancelado: 'Olá, {{1}}. Seu horário de {{2}} foi cancelado pela barbearia. Agende outro quando quiser pelo site.',
  barbeiro_novo_agendamento: 'Novo agendamento pelo site: {{1}} marcou {{2}}. Confira na sua agenda do painel.',
  barbeiro_agendamento_cancelado: 'Agendamento cancelado pelo cliente: {{1}} desmarcou {{2}}. O horário voltou a ficar livre na agenda.',
  // Mesma mensagem com o desconto de retorno definido pelo dono (vale por 7 dias, aplicado sozinho no site).
  retorno_cliente_desconto: 'Olá, {{1}}! Já faz 15 dias do seu último atendimento na {{2}}. Agende até {{3}} e ganhe {{4}}% de desconto, aplicado na hora pelo site: {{5}}. Te esperamos!',
  // Pedidos da loja, inscrições em eventos e plano VIP: um modelo só, com a frase do aviso na variável 2.
  // 15 dias depois do atendimento concluído (uma vez só), se o cliente ainda não marcou outro horário.
  retorno_cliente: 'Olá, {{1}}! Já faz 15 dias do seu último atendimento na {{2}}. Que tal agendar o próximo? É só acessar {{3}} e escolher o horário.',
  aviso_cliente: 'Olá! Temos uma atualização da {{1}} para você: {{2}} Qualquer dúvida, fale com a barbearia.',
  // Campanhas do CRM (Marketing): {{2}} é o texto da campanha. Termina com como deixar de receber.
  // Recepção: código para confirmar o WhatsApp e o e-mail do cliente no balcão (na API oficial, categoria Autenticação).
  codigo_confirmacao: 'Seu código de confirmação na {{1}} é {{2}}. Informe à recepção para validar seu cadastro. Não compartilhe com mais ninguém.',
  campanha_cliente: 'Olá, {{1}}! {{2}} Agende pelo site: {{3}} Para não receber promoções, desligue no seu perfil do site.',
};

// Valor de variável aceito pela Meta: sem quebra de linha/tabulação, sem 4+ espaços seguidos e nunca vazio.
const clean = (v) => String(v ?? '').replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, ' ').trim() || '-';

// Aviso pronto para o notify: { message (texto completo), template: { name, params } }.
export function waMessage(name, ...values) {
  const params = values.map(clean);
  const message = TEMPLATES[name].replace(/\{\{(\d+)\}\}/g, (_, i) => params[i - 1]);
  return { message, template: { name, params } };
}
