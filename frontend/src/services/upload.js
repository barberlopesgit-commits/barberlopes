import { mediaApi } from './api';

// Envia a imagem (se houver) e então salva o registro com ela. Se salvar o registro falhar, a imagem
// recém-enviada é apagada na hora (e, se nem isso der, a rotina do servidor remove depois de 1h).
// save(imageId | undefined) deve devolver a promessa da gravação.
export async function saveWithImage({ file, purpose, onProgress, save }) {
  if (!file) return save(undefined);
  const asset = await mediaApi.upload(file, purpose, onProgress);
  try { return await save(asset.id); }
  catch (err) { mediaApi.remove(asset.id).catch(() => {}); throw err; }
}
