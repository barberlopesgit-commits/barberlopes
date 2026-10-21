// Dados usados SÓ no modo simulado (VITE_USE_MOCK=true). Com o backend, tudo vem de /api/shop, /api/services e /api/barbers.
export const SHOP = {
  name: 'Barbearia Imperial',
  address: 'Av. Paulista, 1000 - Bela Vista, São Paulo - SP',
  whatsapp: '5511999999999', // DDI + DDD + número
  bookingWindowDays: 30,
  timezone: 'America/Sao_Paulo',
  stepMinutes: 15,
  week: Array.from({ length: 7 }, (_, weekday) => (weekday === 0
    ? { weekday, open: false }
    : { weekday, open: true, openTime: '09:00', closeTime: '20:00', breakStart: null, breakEnd: null })),
  exceptions: [],
};

export const SERVICES = [
  { id: 'cabelo', name: 'Corte de cabelo', description: 'Corte clássico ou moderno, com lavagem e finalização.', price: 50, duration: 45 },
  { id: 'barba', name: 'Barba', description: 'Modelagem com toalha quente, navalha e hidratação.', price: 40, duration: 30 },
  { id: 'combo', name: 'Cabelo e barba', description: 'O pacote completo com desconto.', price: 80, duration: 75 },
  { id: 'acabamento', name: 'Acabamento', description: 'Pezinho, contorno e alinhamento rápido.', price: 25, duration: 20 },
  { id: 'sobrancelha', name: 'Sobrancelha', description: 'Design na navalha ou pinça.', price: 20, duration: 15 },
];

export const BARBERS = [
  { id: 'rafael', name: 'Rafael', role: 'Degradês e cortes clássicos', whatsapp: '5511999990001' },
  { id: 'bruno', name: 'Bruno', role: 'Barba e navalha', whatsapp: '5511999990002' },
  { id: 'diego', name: 'Diego', role: 'Cortes modernos', whatsapp: '5511999990003' },
];

// Galeria ainda estática: vira conteúdo administrável na etapa de imagens/conteúdo.
const u = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=700&q=70`;
export const GALLERY = [
  { src: u('photo-1503951914875-452162b0f3f1'), alt: 'Corte degradê' },
  { src: u('photo-1585747860715-2ba37e788b70'), alt: 'Barba modelada' },
  { src: u('photo-1599351431202-1e0f0137899a'), alt: 'Corte clássico' },
  { src: u('photo-1621605815971-fbc98d665033'), alt: 'Navalha e acabamento' },
  { src: u('photo-1605497788044-5a32c7078486'), alt: 'Corte social' },
  { src: u('photo-1622286342621-4bd786c2447c'), alt: 'Barba e cabelo' },
];
