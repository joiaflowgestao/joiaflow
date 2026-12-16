import { supabase } from '@/lib/supabase';
import { formatDateOnly } from '@/lib/datetime';
import { formatCents } from '@/lib/money';
import type { Customer, CustomerWithBalance } from '@/types/database';

/** Nome para comparar: sem acento, minúsculo, sem espaços repetidos. */
export const normalizeName = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

interface RawCustomer extends Customer {
  sales?: { id: string; total_cents: number; deleted_at: string | null; payments?: { amount_cents: number }[] }[];
}

function withBalance(c: RawCustomer): CustomerWithBalance {
  const sales = (c.sales ?? []).filter((s) => !s.deleted_at);
  const bought = sales.reduce((a, s) => a + s.total_cents, 0);
  const paid = sales.reduce((a, s) => a + (s.payments ?? []).reduce((b, p) => b + p.amount_cents, 0), 0);
  const owed = sales.reduce((a, s) => a + Math.max(s.total_cents - (s.payments ?? []).reduce((b, p) => b + p.amount_cents, 0), 0), 0);
  const { sales: _omit, ...rest } = c;
  void _omit;
  return { ...rest, purchases: sales.length, bought_cents: bought, paid_cents: paid, owed_cents: owed };
}

const SELECT = '*, seller:profiles!customers_seller_id_fkey(full_name), sales(id, total_cents, deleted_at, payments(amount_cents))';

/** Clientes visíveis (vendedora: os dela; admin: filtrável por vendedora) com saldo. */
export async function fetchCustomers(sellerId?: string): Promise<CustomerWithBalance[]> {
  let q = supabase.from('customers').select(SELECT).order('name').limit(2000);
  if (sellerId) q = q.eq('seller_id', sellerId);
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as RawCustomer[]).map(withBalance);
}

export async function fetchCustomer(id: string): Promise<CustomerWithBalance | null> {
  const { data, error } = await supabase.from('customers').select(SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? withBalance(data as RawCustomer) : null;
}

/** Telefone → número internacional para o WhatsApp (Brasil = 55). */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d;
  return null;
}

export interface PlanLine { due_date: string; amount_cents: number; paid_cents: number }

export const DEFAULT_WHATSAPP_INTRO = 'Olá, {nome}! 💎\nSegue o resumo das suas compras:';
export const DEFAULT_WHATSAPP_OUTRO = 'Qualquer dúvida, estou à disposição!\n{vendedora}';

/** Troca {nome} e {vendedora} pelos valores reais. */
export function fillTemplate(text: string, customer: string, seller?: string): string {
  const first = customer.trim().split(/\s+/)[0] ?? '';
  return text.replace(/\{nome\}/gi, first).replace(/\{vendedora\}/gi, seller ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Uma compra do cliente com os itens (para a mensagem detalhada). */
export interface PurchaseDetail {
  sold_at: string;          // ISO
  total_cents: number;
  paid_cents: number;
  items: { name: string; quantity: number; unit_price_cents: number }[];
}

/** Linhas de uma compra: data e cada item com seu valor. */
function purchaseLines(p: PurchaseDetail, numbered: boolean, index: number): string[] {
  const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(p.sold_at));
  const out = [`${numbered ? `Compra ${index + 1} · ` : ''}${date}`];
  for (const it of p.items) {
    const line = it.quantity * it.unit_price_cents;
    out.push(`• ${it.quantity}x ${it.name} — ${formatCents(line)}${it.quantity > 1 ? ` (${formatCents(it.unit_price_cents)} cada)` : ''}`);
  }
  if (p.items.length > 1 || numbered) out.push(`Valor da compra: ${formatCents(p.total_cents)}`);
  return out;
}

/**
 * Parte calculada pelo sistema: compras detalhadas (item a item), valores e
 * parcelamento. Quando há compras, os totais são os das compras listadas.
 */
export function buildPlanBlock(opts: { bought: number; paid: number; owed: number; lines: PlanLine[]; purchases?: PurchaseDetail[] }): string {
  const open = opts.lines.filter((l) => l.amount_cents - l.paid_cents > 0);
  const parts: string[] = [];
  const purchases = opts.purchases ?? [];
  if (purchases.length) {
    parts.push(purchases.length > 1 ? '*Suas compras:*' : '*Sua compra:*');
    purchases.forEach((p, i) => {
      if (i > 0) parts.push('');
      parts.push(...purchaseLines(p, purchases.length > 1, i));
    });
    parts.push('');
  }
  parts.push(
    `Total das compras: ${formatCents(opts.bought)}`,
    `Já pago: ${formatCents(opts.paid)}`,
    `*Saldo: ${formatCents(opts.owed)}*`,
  );
  if (open.length) {
    parts.push('', `*Parcelamento (${open.length}x):*`);
    open.forEach((l, i) => {
      const rest = l.amount_cents - l.paid_cents;
      parts.push(`${i + 1}) ${formatDateOnly(l.due_date)} — ${formatCents(rest)}${l.paid_cents > 0 ? ' (restante)' : ''}`);
    });
  }
  return parts.join('\n');
}

/**
 * Mensagem completa: texto de abertura da vendedora + parcelamento calculado
 * + texto de encerramento. Textos vazios usam o padrão do sistema.
 */
export function buildWhatsappMessage(opts: {
  customer: string; seller?: string; bought: number; paid: number; owed: number; lines: PlanLine[];
  purchases?: PurchaseDetail[];
  intro?: string | null; outro?: string | null;
}): string {
  const intro = fillTemplate(opts.intro?.trim() ? opts.intro : DEFAULT_WHATSAPP_INTRO, opts.customer, opts.seller);
  const outro = fillTemplate(opts.outro?.trim() ? opts.outro : DEFAULT_WHATSAPP_OUTRO, opts.customer, opts.seller);
  return [intro, buildPlanBlock(opts), outro].filter(Boolean).join('\n\n');
}

export function whatsappLink(phone: string | null | undefined, text: string): string {
  const n = whatsappNumber(phone);
  return `https://wa.me/${n ?? ''}?text=${encodeURIComponent(text)}`;
}
