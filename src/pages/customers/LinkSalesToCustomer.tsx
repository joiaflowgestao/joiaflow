import { Link2, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { Input } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/cn';
import { normalizeName } from '@/lib/customers';
import { formatDate } from '@/lib/datetime';
import { formatCents } from '@/lib/money';
import { itemsLabel, SALES_SELECT } from '@/lib/salesQuery';
import { friendlyError, supabase } from '@/lib/supabase';
import type { Customer, SaleWithRelations } from '@/types/database';

/**
 * Liga ao cliente vendas que ainda não têm cliente — mesmo que o nome escrito
 * na venda seja diferente. Mostra só as vendas da mesma vendedora.
 */
export function LinkSalesToCustomer({ customer, onDone, onCancel }: { customer: Customer; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [sales, setSales] = useState<SaleWithRelations[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from('sales').select(SALES_SELECT)
      .eq('seller_id', customer.seller_id).is('customer_id', null).is('deleted_at', null)
      .order('sold_at', { ascending: false }).limit(1000)
      .then(({ data, error }) => {
        if (error) { setError(friendlyError(error)); setSales([]); }
        else setSales((data ?? []) as unknown as SaleWithRelations[]);
      });
  }, [customer.seller_id]);

  // Sugestões: vendas cujo nome tem alguma palavra do nome do cliente (ex.: "Jana" ~ "Jannaina")
  const words = useMemo(() => normalizeName(customer.name).split(' ').filter((w) => w.length >= 3), [customer.name]);
  const isSuggestion = (s: SaleWithRelations) => {
    const n = normalizeName(s.customer_name);
    return words.some((w) => n.includes(w) || n.split(' ').some((x) => x.length >= 3 && w.startsWith(x)));
  };
  const shown = useMemo(() => {
    const t = normalizeName(search);
    const list = (sales ?? []).filter((s) => !t || normalizeName(s.customer_name).includes(t));
    return [...list.filter(isSuggestion), ...list.filter((s) => !isSuggestion(s))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sales, search, words]);
  const suggestions = shown.filter(isSuggestion).length;

  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const total = (sales ?? []).filter((s) => picked.has(s.id)).reduce((a, s) => a + s.total_cents, 0);

  async function submit() {
    if (picked.size === 0) return;
    setSaving(true);
    const { error } = await supabase.rpc('link_sales_to_customer', { p_customer_id: customer.id, p_sale_ids: [...picked] });
    setSaving(false);
    if (error) return toast.error(friendlyError(error));
    toast.success(`${picked.size} venda(s) ligada(s) a ${customer.name}.`);
    onDone();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-navy/70">
        Marque as vendas que são de <strong>{customer.name}</strong>, mesmo que o nome na venda esteja escrito diferente.
        Elas passam a fazer parte da conta dele, com o nome do cadastro. Valor, data e comissão não mudam.
      </p>
      {error && <Alert kind="error">{error}</Alert>}
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar pelo nome escrito na venda" leading={<Search className="h-4 w-4" />} />

      {!sales ? (
        <div className="flex justify-center py-10 text-gold-500"><Spinner /></div>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-navy/55">{sales.length === 0 ? 'Não há vendas sem cliente desta vendedora.' : 'Nenhuma venda encontrada com esse nome.'}</p>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-navy/[0.06] overflow-auto rounded-xl border border-navy/[0.08]">
          {shown.map((s, i) => {
            const on = picked.has(s.id);
            return (
              <li key={s.id}>
                {i === 0 && suggestions > 0 && !search && <p className="bg-gold-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-gold-600">Parecidas com “{customer.name}”</p>}
                {i === suggestions && suggestions > 0 && !search && <p className="bg-ivory px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-navy/45">Outras vendas sem cliente</p>}
                <label className={cn('flex cursor-pointer items-center gap-3 px-4 py-2.5', on && 'bg-gold-50/70')}>
                  <input type="checkbox" checked={on} onChange={() => toggle(s.id)} className="h-4 w-4 shrink-0 accent-[#21165F]" />
                  <CategoryIcon slug={s.category?.slug ?? ''} className="h-5 w-5 shrink-0 text-gold-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-navy">{s.customer_name}</span>
                    <span className="block truncate text-xs text-navy/55">{formatDate(s.sold_at)} · {itemsLabel(s)}</span>
                  </span>
                  <span className="metric text-sm text-navy">{formatCents(s.total_cents)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-sm text-navy/60">{picked.size ? `${picked.size} selecionada(s) · ${formatCents(total)}` : 'Nenhuma selecionada'}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
          <Button variant="gold" loading={saving} disabled={picked.size === 0} onClick={submit}><Link2 className="h-4 w-4" /> Ligar {picked.size || ''} venda(s)</Button>
        </div>
      </div>
    </div>
  );
}
