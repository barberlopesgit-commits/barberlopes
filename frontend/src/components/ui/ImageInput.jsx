import { useEffect, useId, useState } from 'react';
import { ImagePlus, RefreshCw, X } from 'lucide-react';
import { MAX_IMAGE_MB } from '../../services/api';

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Validação rápida no navegador (o backend confere de novo o conteúdo real do arquivo).
export function checkImage(file) {
  if (!IMAGE_TYPES.includes(file.type)) return 'Use uma imagem JPG, PNG ou WEBP.';
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) return `A imagem precisa ter no máximo ${MAX_IMAGE_MB} MB.`;
  return null;
}

// Prévia de um File local (URL temporária liberada quando o arquivo muda ou o componente sai da tela).
export function useFilePreview(file) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!file) { setUrl(null); return undefined; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

// Campo de uma imagem: mostra a atual, deixa escolher outra (com prévia antes de salvar) e exibe o progresso do envio.
// O envio em si acontece só quando o formulário é salvo, por quem usa o componente.
export default function ImageInput({ label = 'Imagem', current, file, onFileChange, progress = null, disabled = false, onError }) {
  const id = useId();
  const preview = useFilePreview(file);
  const shown = preview || current?.thumbUrl || current?.url;
  const pick = (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    const err = checkImage(f);
    if (err) { onError?.(err); return; }
    onFileChange(f);
  };
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex flex-wrap items-start gap-4">
        <div className="relative flex h-32 w-32 items-center justify-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900">
          {shown ? <img src={shown} alt="Prévia da imagem" className="h-full w-full object-cover" /> : <ImagePlus className="h-8 w-8 text-zinc-600" aria-hidden="true" />}
          {progress != null && (
            <div className="absolute inset-x-0 bottom-0 bg-black/70 p-1" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Enviando imagem">
              <div className="h-1.5 rounded bg-gold transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor={id} className={`btn-outline cursor-pointer !px-3 !py-2 text-sm ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
            {shown ? <RefreshCw className="h-4 w-4" /> : <ImagePlus className="h-4 w-4" />}{shown ? 'Trocar imagem' : 'Escolher imagem'}
          </label>
          <input id={id} type="file" accept={IMAGE_TYPES.join(',')} className="sr-only" onChange={pick} disabled={disabled} />
          {file && !disabled && <button type="button" className="flex items-center gap-1 text-sm text-zinc-400 hover:text-gold" onClick={() => onFileChange(null)}><X className="h-4 w-4" />Desfazer troca</button>}
          <p className="text-xs text-zinc-500">JPG, PNG ou WEBP até {MAX_IMAGE_MB} MB.{file ? ' Prévia: só é enviada ao salvar.' : ''}</p>
        </div>
      </div>
    </div>
  );
}
