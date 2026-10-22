import { useState } from 'react';
import Modal from './Modal';
import { Spinner } from './Spinner';
import { errorMessage } from '../../services/api';

// Confirmação para ações destrutivas. Só fecha quando onConfirm termina com sucesso; se falhar, mostra o erro aqui mesmo.
// children: opções extras abaixo da mensagem (ex.: "devolver ao estoque" no estorno).
export default function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = 'Confirmar', cancelLabel = 'Voltar', danger = false, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const close = () => { setError(''); onClose(); };
  const confirm = async () => {
    setBusy(true); setError('');
    try { await onConfirm(); setBusy(false); close(); }
    catch (err) { setBusy(false); setError(errorMessage(err)); }
  };

  return (
    <Modal open={open} onClose={close} title={title} busy={busy} size="max-w-md"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={close} disabled={busy}>{cancelLabel}</button>
        <button type="button" onClick={confirm} disabled={busy} autoFocus
          className={danger ? 'inline-flex items-center gap-2 rounded-md bg-red-600 px-5 py-2 font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-50' : 'btn-gold !py-2'}>
          {busy && <Spinner />}{busy ? 'Aguarde...' : confirmLabel}
        </button>
      </>}>
      <p className="text-zinc-300">{message}</p>
      {children}
      {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
    </Modal>
  );
}
