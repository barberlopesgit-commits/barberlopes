import { useEffect } from 'react';
import { useShop } from '../context/ShopContext';
import { whatsappLink } from '../services/calendar';

const UPDATED_ON = '5 de novembro de 2026';
// Dados da empresa definidos na Netlify. Vazios, a página usa o nome da barbearia e não mostra CNPJ nem e-mail.
const COMPANY = import.meta.env.VITE_COMPANY_NAME;
const CNPJ = import.meta.env.VITE_COMPANY_CNPJ;
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL;

const Section = ({ title, children }) => (
  <section className="space-y-3">
    <h2 className="text-xl font-semibold text-zinc-100">{title}</h2>
    {children}
  </section>
);
const List = ({ items }) => <ul className="list-disc space-y-2 pl-5">{items.map((t) => <li key={t}>{t}</li>)}</ul>;

// Política de privacidade (LGPD e exigência do Google para o acesso à agenda). Descreve o que o sistema realmente faz:
// ao mudar dados coletados ou serviços usados, atualize este texto e a data.
export default function Privacidade() {
  const { shop } = useShop();
  useEffect(() => { document.title = 'Política de privacidade'; return () => { document.title = 'Barbearia Lopes | Premium na periferia'; }; }, []);
  const name = COMPANY || shop?.name || 'Barbearia Lopes';
  const contact = (
    <ul className="list-disc space-y-2 pl-5">
      {shop?.whatsapp && <li>WhatsApp: <a className="text-gold underline" target="_blank" rel="noreferrer" href={whatsappLink(shop.whatsapp, 'Olá! Quero falar sobre os meus dados pessoais.')}>falar com a barbearia</a></li>}
      {CONTACT_EMAIL && <li>E-mail: <a className="text-gold underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></li>}
      <li>Pessoalmente, na barbearia{shop?.address ? `: ${shop.address}` : ''}.</li>
    </ul>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-12 leading-relaxed text-zinc-300">
      <header>
        <h1 className="text-3xl font-bold text-zinc-50">Política de privacidade</h1>
        <p className="mt-2 text-sm text-zinc-500">Última atualização: {UPDATED_ON}</p>
        <p className="mt-4">Esta política explica quais dados pessoais usamos neste site, por que usamos, com quem compartilhamos e como você pode exercer os seus direitos, conforme a Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018).</p>
      </header>

      <Section title="1. Quem cuida dos seus dados">
        <p><strong>{name}</strong>{CNPJ ? ` (CNPJ ${CNPJ})` : ''} é a controladora dos dados tratados neste site. Para falar conosco sobre os seus dados:</p>
        {contact}
      </Section>

      <Section title="2. Quais dados usamos">
        <List items={[
          'Cadastro: nome, e-mail, celular e senha. A senha é guardada em forma protegida (hash), nunca em texto aberto.',
          'Foto de perfil, se você enviar uma ou se ela vier da sua conta Google.',
          'Entrada com Google: identificador da conta, nome, e-mail e foto de perfil.',
          'Agendamentos: serviços, barbeiro, data, horário, valor, situação, forma de pagamento informada no caixa e histórico de atendimentos. No serviço infantil, guardamos apenas a quantidade de crianças, sem nome ou outros dados delas.',
          'Compras, plano VIP e eventos: itens, valores, situação do pagamento, uso do plano e, nas inscrições em eventos, nome do participante, nome artístico, telefone e observações.',
          'CPF: pedido apenas para cobranças online, por exigência do meio de pagamento. É enviado ao Asaas e não fica guardado no nosso banco de dados.',
          'Mensagens: número de destino, texto e situação dos avisos enviados por WhatsApp.',
          'Dados técnicos: endereço IP e informações de acesso, usados para segurança e para limitar tentativas abusivas.',
        ]} />
      </Section>

      <Section title="3. Para que usamos e com qual base legal">
        <List items={[
          'Criar e manter a sua conta, fazer agendamentos e compras, processar pagamentos e estornos, e entregar o que foi contratado (execução de contrato).',
          'Enviar avisos sobre agendamentos e pedidos, além do código de recuperação de senha (execução de contrato).',
          'Manter registros financeiros e fiscais (cumprimento de obrigação legal).',
          'Proteger o site contra fraudes e abusos, e organizar a operação da barbearia, como agenda, caixa e comissões (legítimo interesse).',
          'Separar os clientes em grupos pelo histórico de atendimentos e compras, como quem não volta há 90 dias, para planejar o atendimento e as promoções (legítimo interesse).',
          'Enviar convites e promoções por WhatsApp, como o convite cerca de 15 dias depois de um atendimento e campanhas com desconto, só para quem aceitou no cadastro ou no Perfil (consentimento). Você pode desligar em Perfil quando quiser.',
        ]} />
        <p>Não vendemos os seus dados e não usamos ferramentas de publicidade ou de rastreamento de terceiros neste site.</p>
      </Section>

      <Section title="4. Com quem compartilhamos">
        <p>Somente com os fornecedores necessários para o site funcionar, cada um na sua função:</p>
        <List items={[
          'Asaas: pagamentos por Pix (nome, CPF, e-mail, celular e dados da cobrança).',
          'Z-API e WhatsApp: envio de avisos (número e texto da mensagem).',
          'Resend: envio de e-mails de recuperação de senha (e-mail e conteúdo da mensagem).',
          'Google: entrada com a conta Google, Google Agenda dos barbeiros que conectarem a própria conta e o mapa exibido na página inicial, que é carregado pelo Google Maps.',
          'Render e Netlify: hospedagem do sistema, do banco de dados e do site.',
        ]} />
        <p>Também podemos compartilhar dados quando a lei ou uma autoridade competente exigir. Alguns desses fornecedores processam dados fora do Brasil, inclusive nos Estados Unidos, sempre para as finalidades descritas aqui.</p>
      </Section>

      <Section title="5. Dados do Google">
        <p>Se você entrar com o Google, recebemos apenas o identificador da conta, nome, e-mail e foto de perfil, usados para identificar você no site.</p>
        <p>O barbeiro pode conectar a própria conta ao Google Agenda. Nesse caso, com a autorização dele:</p>
        <List items={[
          'usamos o acesso aos eventos da agenda somente para criar os atendimentos dele e removê-los quando forem cancelados;',
          'o evento mostra o nome e o celular do cliente, os serviços, o dia, o horário e o endereço, para que o barbeiro se organize;',
          'guardamos o e-mail da conta conectada, a autorização de forma criptografada e o identificador de cada evento criado;',
          'não lemos outros eventos da agenda, não usamos esses dados para publicidade e não os vendemos nem repassamos a terceiros.',
        ]} />
        <p>O barbeiro pode desconectar quando quiser, no próprio painel ou nas permissões da conta Google.</p>
        <p>O uso e a transferência das informações recebidas das APIs do Google seguem a <a className="text-gold underline" target="_blank" rel="noreferrer" href="https://developers.google.com/terms/api-services-user-data-policy">Política de Dados do Usuário dos Serviços de API do Google</a>, incluindo os requisitos de Uso Limitado.</p>
      </Section>

      <Section title="6. Armazenamento no navegador">
        <p>Guardamos no seu navegador apenas o necessário: a sessão de login, os dados básicos da sua conta e o carrinho da loja. Durante a entrada com Google, usamos um cookie temporário de segurança. Sair da conta encerra a sessão neste aparelho.</p>
      </Section>

      <Section title="7. Por quanto tempo guardamos">
        <p>Mantemos os dados enquanto a sua conta estiver ativa ou enquanto forem necessários para as finalidades desta política. Registros financeiros, fiscais e de pagamento podem ser mantidos pelo prazo exigido em lei, mesmo depois de um pedido de exclusão. Cópias de segurança são substituídas com o tempo.</p>
      </Section>

      <Section title="8. Seus direitos">
        <p>Você pode pedir a confirmação de que tratamos os seus dados, o acesso a eles, a correção, a anonimização ou eliminação quando cabível, a portabilidade, informações sobre o compartilhamento e a oposição a um tratamento. Quando o tratamento depender de consentimento, você pode revogá-lo. Nome, e-mail, celular e senha podem ser alterados na sua própria conta. Os demais pedidos são feitos pelos canais da seção 1.</p>
        <p><strong>Excluir a conta:</strong> em Perfil, use a opção “Excluir minha conta”. Antes é preciso encerrar o que estiver em andamento, como horários marcados, pedidos, inscrições e plano VIP. Apagamos seu acesso, nome, e-mail, celular, foto e os dados das inscrições em eventos, e encerramos as sessões. Os registros de atendimentos, compras e pagamentos continuam, sem o seu nome, para a contabilidade. O CPF e os dados da cobrança ficam com o Asaas, conforme as obrigações legais dele. Avisos já enviados aos barbeiros e eventos antigos que estejam na agenda deles não são alterados.</p>
        <p>Você também pode apresentar uma reclamação à Autoridade Nacional de Proteção de Dados (ANPD).</p>
      </Section>

      <Section title="9. Segurança">
        <p>Usamos conexão criptografada (HTTPS), senhas protegidas, controle de acesso por perfil e criptografia das autorizações do Google. Nenhum sistema é totalmente imune a falhas, mas, se ocorrer um incidente relevante, comunicaremos os afetados e a ANPD conforme a lei.</p>
      </Section>

      <Section title="10. Crianças e adolescentes">
        <p>O agendamento de serviço infantil é feito pelo responsável, na conta dele. Não pedimos dados de identificação das crianças.</p>
      </Section>

      <Section title="11. Mudanças nesta política">
        <p>Podemos atualizar esta política quando o site ou a lei mudarem. A data no início da página mostra a versão em vigor.</p>
      </Section>
    </div>
  );
}
