import { emailTypo } from '../../services/emailTypo';

// Aviso embaixo do campo de e-mail quando o domínio parece digitado errado (ex.: @gmail.co), com o botão para corrigir.
export default function EmailTypoHint({ value, onFix }) {
  const suggestion = emailTypo(value);
  if (!suggestion) return null;
  return (
    <p role="alert" className="mt-1 text-xs text-amber-300">
      Você quis dizer <strong>{suggestion}</strong>?{' '}
      <button type="button" className="font-semibold text-gold underline" onClick={() => onFix(suggestion)}>Corrigir</button>
    </p>
  );
}
