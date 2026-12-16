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

describe('mensagem com a venda detalhada', () => {
  it('lista os itens de cada compra, depois os totais e o parcelamento', () => {
    const msg = buildWhatsappMessage({
      customer: 'Ana Costa', seller: 'Bia', bought: 24900, paid: 0, owed: 24900,
      lines: [{ due_date: '2027-01-10', amount_cents: 12450, paid_cents: 0 }, { due_date: '2027-02-10', amount_cents: 12450, paid_cents: 0 }],
      purchases: [
        { sold_at: '2026-10-10T15:00:00Z', total_cents: 15900, paid_cents: 0, items: [
          { name: 'Anel', quantity: 1, unit_price_cents: 5900 }, { name: 'Cordão', quantity: 1, unit_price_cents: 10000 }] },
        { sold_at: '2026-11-20T15:00:00Z', total_cents: 9000, paid_cents: 0, items: [{ name: 'Brinco', quantity: 2, unit_price_cents: 4500 }] },
      ],
    });
    expect(msg).toContain('*Suas compras:*');
    expect(msg).toContain('Compra 1 · 10/10/2026\n• 1x Anel — R$ 59,00\n• 1x Cordão — R$ 100,00\nValor da compra: R$ 159,00');
    expect(msg).toContain('• 2x Brinco — R$ 90,00 (R$ 45,00 cada)');
    expect(msg.indexOf('Valor da compra: R$ 90,00')).toBeLessThan(msg.indexOf('Total das compras: R$ 249,00'));
    expect(msg.indexOf('Total das compras')).toBeLessThan(msg.indexOf('*Parcelamento (2x):*'));
  });
  it('uma compra só: sem numeração', () => {
    const msg = buildWhatsappMessage({ customer: 'Ana', bought: 5900, paid: 0, owed: 5900, lines: [],
      purchases: [{ sold_at: '2026-10-10T15:00:00Z', total_cents: 5900, paid_cents: 0, items: [{ name: 'Anel', quantity: 1, unit_price_cents: 5900 }] }] });
    expect(msg).toContain('*Sua compra:*\n10/10/2026\n• 1x Anel — R$ 59,00');
    expect(msg).not.toContain('Compra 1');
  });
});
