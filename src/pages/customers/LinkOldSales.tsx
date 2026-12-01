import { Link2, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { normalizeName } from '@/lib/customers';
import { formatCents } from '@/lib/money';
import { friendlyError, supabase } from '@/lib/supabase';
import type { CustomerWithBalance } from '@/types/database';

interface Group { key: string; name: string; sellerId: string; sellerName: string; saleIds: string[]; total: number }

/** Opcional: liga vendas antigas (sem cliente) aos cadastros, agrupando pelo nome. */
export function LinkOldSales({ customers, showSeller, onDone }: { customers: CustomerWithBalance[]; showSeller: boolean; onDone: () => void }) {
  const toast = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({}); // key → customer id | 'new'
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('sales').select('id, customer_name, seller_id, total_cents, seller:profiles!sales_seller_id_fkey(full_name)')
      .is('customer_id', null).is('deleted_at', null).order('sold_at').limit(5000)
      .then(({ data, error }) => {
        if (error) { setError(friendlyError(error)); setGroups([]); return; }
        const map = new Map<string, Group>();
        for (const s of (data ?? []) as unknown as { id: string; customer_name: string; seller_id: string; total_cents: number; seller: { full_name: string } | null }[]) {
          const key = `${s.seller_id}|${normalizeName(s.customer_name)}`;
          const g = map.get(key) ?? { key, name: s.customer_name.trim(), sellerId: s.seller_id, sellerName: s.seller?.full_name ?? '', saleIds: [], total: 0 };
          g.saleIds.push(s.id); g.total += s.total_cents;
          map.set(key, g);
        }
        const list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setGroups(list);
        // sugestão: cliente com o mesmo nome (da mesma vendedora); senão, criar
        const pre: Record<string, string> = {};
        for (const g of list) {
          const match = customers.find((c) => c.seller_id === g.sellerId && normalizeName(c.name) === normalizeName(g.name));
          pre[g.key] = match ? match.id : 'new';
        }
        setChoice(pre);
      });
  }, [customers]);

  const remaining = useMemo(() => groups ?? [], [groups]);

  async function apply(g: Group) {
    setBusy(g.key);
    try {
      let customerId = choice[g.key];
      if (customerId === 'new') {
        const { data, error } = await supabase.from('customers').insert({ name: g.name, seller_id: g.sellerId }).select('id').single();
        if (error) throw error;
        customerId = (data as { id: string }).id;
      }
      const { error } = await supabase.rpc('link_sales_to_customer', { p_customer_id: customerId, p_sale_ids: g.saleIds });
      if (error) throw error;
      setGroups((l) => (l ?? []).filter((x) => x.key !== g.key));
      toast.success(`${g.saleIds.length} venda(s) de ${g.name} ligada(s) ao cadastro.`);
      onDone();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (!groups) return <div className="flex justify-center py-10 text-gold-500"><Spinner /></div>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-navy/70">
        Isto é <strong>opcional</strong>. As vendas abaixo foram lançadas antes do cadastro de clientes. Ligue cada uma a um cliente
        para que entrem na conta dele (saldo, reparcelamento e WhatsApp). As vendas não mudam de valor nem de mês.
      </p>
      {error && <Alert kind="error">{error}</Alert>}
      {remaining.length === 0 ? (
        <Alert kind="success">Nenhuma venda antiga sem cliente. Tudo ligado!</Alert>
      ) : (
        <ul className="divide-y divide-navy/[0.06] rounded-xl border border-navy/[0.08]">
          {remaining.map((g) => {
            const options = customers.filter((c) => c.seller_id === g.sellerId);
            return (
              <li key={g.key} className="flex flex-wrap items-end gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate font-medium text-navy">{g.name}</p>
                  <p className="text-xs text-navy/55">{g.saleIds.length} venda(s) · {formatCents(g.total)}{showSeller && g.sellerName ? ` · ${g.sellerName}` : ''}</p>
                </div>
                <div className="w-full sm:w-56">
                  <Select aria-label={`Cliente para ${g.name}`} value={choice[g.key] ?? 'new'} onChange={(e) => setChoice((c) => ({ ...c, [g.key]: e.target.value }))}>
                    <option value="new">+ Criar cliente “{g.name}”</option>
                    {options.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
                  </Select>
                </div>
                <Button size="sm" variant="gold" loading={busy === g.key} disabled={!!busy} onClick={() => apply(g)}>
                  {choice[g.key] === 'new' ? <UserPlus className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />} Ligar
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
