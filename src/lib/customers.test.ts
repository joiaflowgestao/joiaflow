import { describe, expect, it } from 'vitest';
import { buildWhatsappMessage, fillTemplate, normalizeName, whatsappLink, whatsappNumber } from './customers';

describe('clientes e WhatsApp', () => {
  it('normaliza nomes para comparar', () => {
    expect(normalizeName('  João   SOUZA ')).toBe('joao souza');
  });
  it('número do WhatsApp com DDI 55', () => {
    expect(whatsappNumber('(24) 99999-0000')).toBe('5524999990000');
    expect(whatsappNumber('+55 24 99999-0000')).toBe('5524999990000');
    expect(whatsappNumber('123')).toBeNull();
  });
  it('mensagem com parcelamento só das parcelas em aberto', () => {
    const msg = buildWhatsappMessage({
      customer: 'João Souza', bought: 50000, paid: 10000, owed: 40000,
      lines: [
        { due_date: '2026-12-10', amount_cents: 10000, paid_cents: 10000 },
        { due_date: '2027-01-10', amount_cents: 10000, paid_cents: 5000 },
        { due_date: '2027-02-10', amount_cents: 10000, paid_cents: 0 },
      ],
    });
    expect(msg).toContain('Olá, João!');
    expect(msg).toContain('*Saldo: R$ 400,00*');
    expect(msg).toContain('1) 10/01/2027 — R$ 50,00 (restante)');
    expect(msg).toContain('2) 10/02/2027 — R$ 100,00');
    expect(msg).not.toContain('10/12/2026');
  });
  it('link do WhatsApp', () => {
    expect(whatsappLink('(24) 99999-0000', 'Oi')).toBe('https://wa.me/5524999990000?text=Oi');
    expect(whatsappLink(null, 'Oi')).toBe('https://wa.me/?text=Oi');
  });
});

describe('mensagem personalizada', () => {
  const base = { customer: 'Maria Lopes', seller: 'Ana', bought: 10000, paid: 0, owed: 10000, lines: [{ due_date: '2026-12-10', amount_cents: 10000, paid_cents: 0 }] };
  it('usa o texto da vendedora antes e depois do parcelamento', () => {
    const msg = buildWhatsappMessage({ ...base, intro: 'Oi, {nome}! Tudo bem?', outro: 'Beijos, {vendedora}' });
    expect(msg.startsWith('Oi, Maria! Tudo bem?')).toBe(true);
    expect(msg).toContain('1) 10/12/2026 — R$ 100,00');
    expect(msg.endsWith('Beijos, Ana')).toBe(true);
  });
  it('texto vazio usa o padrão', () => {
    expect(buildWhatsappMessage({ ...base, intro: '  ', outro: null })).toContain('Olá, Maria!');
  });
  it('placeholders sem diferenciar maiúsculas', () => {
    expect(fillTemplate('{NOME} e {Vendedora}', 'João Souza', 'Ana')).toBe('João e Ana');
  });
});
