import { beforeEach, describe, expect, it } from 'vitest';
import { fromMin, toMin } from '../src/lib/time.js';
import { freeWindows, startOptions } from '../src/services/scheduling.js';
import { createUser } from './helpers.js';
import { prisma } from '../src/db.js';
import { book, exampleDay, resetAgenda, slots, times } from './agenda-helpers.js';

// Agenda inteligente: inícios calculados pelas janelas livres e pela duração real dos serviços.
beforeEach(resetAgenda);

describe('cálculo das janelas livres (funções puras)', () => {
  const day = { open: true, openMin: toMin('09:00'), closeMin: toMin('20:00'), breakStartMin: null, breakEndMin: null };
  const busy = [['10:00', '11:10'], ['14:00', '14:30'], ['15:00', '16:00']].map(([s, e]) => ({ startMin: toMin(s), endMin: toMin(e) }));
  const asTime = (ws) => ws.map(([s, e]) => [fromMin(s), fromMin(e)]);

  it('separa o expediente em janelas entre os compromissos', () => {
    expect(asTime(freeWindows(day, busy))).toEqual([['09:00', '10:00'], ['11:10', '14:00'], ['14:30', '15:00'], ['16:00', '20:00']]);
    expect(asTime(freeWindows({ ...day, breakStartMin: toMin('12:00'), breakEndMin: toMin('13:00') }, busy)))
      .toContainEqual(['13:00', '14:00']);
    expect(asTime(freeWindows(day, busy, toMin('11:30')))).toEqual([['11:30', '14:00'], ['14:30', '15:00'], ['16:00', '20:00']]);
    expect(freeWindows({ open: false }, busy)).toEqual([]);
  });

  it('70 min: começa no fim exato do compromisso anterior e nunca invade o próximo', () => {
    const starts = startOptions(freeWindows(day, busy), 70, 10).map(fromMin);
    expect(starts).not.toContain('09:00'); // 09:00–10:00 só tem 60 min
    expect(starts[0]).toBe('11:10');
    expect(starts).toContain('12:50'); // 12:50–14:00 encosta no B
    expect(starts).not.toContain('13:00');
    expect(starts.filter((t) => t >= '14:00' && t < '16:00')).toEqual([]); // 14:30–15:00 é curto demais
    expect(starts).toContain('16:00');
    expect(starts.at(-1)).toBe('18:50'); // termina às 20:00
  });

  it('a precisão do relógio não decide a vaga: com grade de 15 o fim exato (11:10) e o último encaixe (12:50) continuam', () => {
    const starts = startOptions(freeWindows(day, busy), 70, 15).map(fromMin);
    expect(starts.slice(0, 3)).toEqual(['11:10', '11:15', '11:30']);
    expect(starts).toContain('12:45');
    expect(starts).toContain('12:50');
    expect(starts).not.toContain('12:55');
  });
});

describe('disponibilidade e reserva com a duração real dos serviços', () => {
  it('1. agendamento simples de 30 min ocupa só 30 min', async () => {
    const { body } = await book('10:00', ['barba']).expect(201);
    expect(body).toMatchObject({ time: '10:00', endTime: '10:30', duration: 30 });
    const list = await slots('barba');
    expect(list.map((s) => s.time)).not.toContain('10:00');
    expect(list.find((s) => s.time === '10:30')).toEqual({ time: '10:30', endTime: '11:00' });
  });

  it('2. dois serviços somam 70 min e o período inteiro fica ocupado (10:00–11:10)', async () => {
    const { body } = await book('10:00', ['cabelo', 'barba']).expect(201);
    expect(body).toMatchObject({ duration: 70, endTime: '11:10' });
    const t = await times('barba');
    expect(t).not.toContain('11:00');
    expect(t).toContain('09:30'); // 09:30–10:00 encosta
    expect(t).toContain('11:10');
    // O fim de um atendimento fora da grade de 10 min (11:45) também vira início.
    await prisma.service.create({ data: { id: 'luzes', name: 'Luzes', priceCents: 9000, duration: 35 } });
    await book('11:10', ['luzes'], {}, await createUser()).expect(201); // 11:10–11:45
    expect(await times('barba')).toContain('11:45');
    await book('11:45', ['barba'], {}, await createUser()).expect(201);
  });

  it('3. atendimento que termina exatamente no início do próximo compromisso', async () => {
    await exampleDay();
    expect(await times('cabelo,barba')).toContain('12:50');
    const { body } = await book('12:50', ['cabelo', 'barba']).expect(201);
    expect(body.endTime).toBe('14:00');
  });

  it('4. não aceita um atendimento que passaria do início de outro compromisso', async () => {
    await exampleDay();
    await book('13:00', ['cabelo', 'barba']).expect(409); // 13:00–14:10 cruzaria o B
    await book('10:30', ['barba']).expect(409); // dentro do A
    await book('14:30', ['cabelo']).expect(409); // 14:30–15:10 cruzaria o C
    const { body } = await book('14:30', ['barba']).expect(201); // 14:30–15:00 cabe certinho
    expect(body.endTime).toBe('15:00');
  });

  it('5. fora do expediente: antes de abrir ou terminando depois de fechar', async () => {
    await book('08:50', ['barba']).expect(400);
    await book('19:00', ['cabelo', 'barba']).expect(400); // terminaria 20:10
    expect((await times('cabelo,barba')).at(-1)).toBe('18:50');
    await book('18:50', ['cabelo', 'barba']).expect(201);
  });

  it('6. janelas livres de tamanhos diferentes no mesmo dia', async () => {
    await exampleDay();
    const t70 = await times('cabelo,barba');
    expect(t70.filter((t) => t < '10:00')).toEqual([]); // 60 min não cabem 70
    expect(t70[0]).toBe('11:10');
    expect(t70.filter((t) => t >= '13:00' && t < '16:00')).toEqual([]);
    expect(t70).toContain('16:00');
    const t30 = await times('barba');
    expect(t30).toContain('09:30'); // na janela de 60 min cabe 30
    expect(t30.filter((t) => t >= '14:00' && t < '15:00')).toEqual(['14:30']); // janela de 30 min: um único encaixe
    const t60 = await times('pigmentacao');
    expect(t60).toContain('09:00');
    expect(t60).not.toContain('09:10');
  });

});
