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

// Várias imagens: images é a lista final em ordem, misturando já salvas ({ id }) e novas ({ file }).
// Envia as novas uma a uma (onProgress(feitas, total, %)) e salva com a lista de ids. Se algo falhar, apaga as que acabou de enviar.
export async function saveWithImages({ images, purpose, onProgress, save }) {
  const uploaded = [];
  const total = images.filter((i) => i.file).length;
  try {
    const ids = [];
    for (const img of images) {
      if (!img.file) { ids.push(img.id); continue; }
      const asset = await mediaApi.upload(img.file, purpose, (p) => onProgress?.(uploaded.length, total, p));
      uploaded.push(asset.id); ids.push(asset.id);
    }
    return await save(ids);
  } catch (err) {
    uploaded.forEach((id) => mediaApi.remove(id).catch(() => {}));
    throw err;
  }
}
