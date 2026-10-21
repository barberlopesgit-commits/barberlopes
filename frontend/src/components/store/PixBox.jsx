import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy } from 'lucide-react';
import { errorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Spinner } from '../ui/Spinner';

// Pix na própria página: QR Code (para ler com o app do banco) e "copia e cola" (para pagar no mesmo celular).
// Carrega sozinho. fetchPix() busca no servidor; se ele responder 409 com dados atualizados (a cobrança acabou
// de ser paga ou foi encerrada), onStale(dados) recebe o novo estado, sem mostrar erro.
// Usado no pedido da loja e na mensalidade do VIP.
export default function PixBox({ fetchPix, onStale }) {
  const toast = useToast();
  const [pix, setPix] = useState(null);
  const [state, setState] = useState('loading');
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => {
    setState('loading');
    fetchPix().then((p) => { setPix(p); setState('ready'); }).catch((err) => {
      if (err.response?.status === 409 && onStale?.(err.response.data)) return;
      setState(errorMessage(err));
    });
  }, [fetchPix, onStale]);
  useEffect(() => { load(); }, [load]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(pix.payload); setCopied(true); toast.success('Código Pix copiado. Cole no app do seu banco, em Pix > Copia e cola.'); setTimeout(() => setCopied(false), 4000); }
    catch { toast.error('Não foi possível copiar. Toque no código, selecione tudo e copie.'); }
  };
  if (state === 'loading') return <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-400"><Spinner />Gerando QR Code do Pix...</p>;
  if (state !== 'ready') return (
    <div role="alert" className="space-y-2 text-sm text-amber-300">
      <p>{state}</p>
      <button className="text-gold underline" onClick={load}>Tentar gerar o QR Code de novo</button>
    </div>
  );
  return (
    <div className="space-y-3 text-center">
      <img src={`data:image/png;base64,${pix.image}`} alt="QR Code Pix para pagamento" className="mx-auto h-56 w-56 rounded-lg bg-white p-2" />
      <p className="text-sm text-zinc-400">Abra o app do seu banco, escolha <strong>Pix &gt; Ler QR Code</strong> e aponte a câmera.</p>
      <div className="text-left">
        <label className="label" htmlFor="pix-payload">Ou use o Pix copia e cola</label>
        <textarea id="pix-payload" readOnly className="input h-20 resize-none font-mono text-xs" value={pix.payload} onFocus={(e) => e.target.select()} />
      </div>
      <button className="btn-gold w-full !py-2" onClick={copy}>{copied ? <><CheckCircle2 className="h-4 w-4" />Código copiado</> : <><Copy className="h-4 w-4" />Copiar código Pix</>}</button>
    </div>
  );
}
