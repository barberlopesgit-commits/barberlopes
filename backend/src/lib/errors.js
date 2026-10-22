// extra: dados opcionais que vão junto na resposta (ex.: a inscrição que já existe), nunca detalhes internos.
export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
