// Confere o conteúdo real do arquivo (assinatura dos primeiros bytes), não o nome nem o mime enviados pelo navegador.
const MAGIC = [
  { ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'webp', test: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
];
export const detectImage = (buffer) => MAGIC.find((m) => m.test(buffer))?.ext ?? null;
