import { ChevronRight, Phone, Plus, Search, UserPlus, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { useAuth } from '@/contexts/AuthContext';
import { useProfiles } from '@/hooks/useData';
import { cn } from '@/lib/cn';
import { fetchCustomers, normalizeName } from '@/lib/customers';
import { formatCents } from '@/lib/money';
import { friendlyError, supabase } from '@/lib/supabase';
import type { CustomerWithBalance } from '@/types/database';
import { CustomerForm } from './CustomerForm';
import { LinkOldSales } from './LinkOldSales';

export function CustomersPage() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const profiles = useProfiles();
  const [sellerId, setSellerId] = useState('');
  const [list, setList] = useState<CustomerWithBalance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [onlyOwing, setOnlyOwing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlinked, setUnlinked] = useState(0); // vendas antigas ainda sem cliente

  const load = useCallback(async () => {
    try { setList(await fetchCustomers(sellerId || undefined)); setError(null); }
    catch (e) { setError(friendlyError(e)); setList([]); }
    let q = supabase.from('sales').select('id', { count: 'exact', head: true }).is('customer_id', null).is('deleted_at', null);
    if (sellerId) q = q.eq('seller_id', sellerId);
    const { count } = await q;
    setUnlinked(count ?? 0);
  }, [sellerId]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const t = normalizeName(search);
    return (list ?? []).filter((c) => (!onlyOwing || c.owed_cents > 0) && (!t || normalizeName(c.name).includes(t) || (c.phone ?? '').replace(/\D/g, '').includes(t.replace(/\D/g, '') || '#')));
  }, [list, search, onlyOwing]);
  const totalOwed = (list ?? []).reduce((a, c) => a + c.owed_cents, 0);

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle={list ? `${list.length} cliente(s) · a receber ${formatCents(totalOwed)}` : 'Carregando…'}
        actions={
          <>
            <Button variant="gold" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Novo cliente</Button>
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end lg:grid-cols-[1fr_16rem_auto]">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome ou telefone" leading={<Search className="h-4 w-4" />} />
        {isAdmin && (
          <Select aria-label="Vendedora" value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
            <option value="">Todas as vendedoras</option>
            {profiles.data.filter((p) => p.organization_id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
        )}
        <label className="flex items-center gap-2 pb-2.5 text-sm text-navy/70">
          <input type="checkbox" checked={onlyOwing} onChange={(e) => setOnlyOwing(e.target.checked)} className="h-4 w-4 accent-[#21165F]" /> Só quem deve
        </label>
      </div>

      {unlinked > 0 && (
        <div className="mb-5 flex flex-col gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-navy">
            <strong>{unlinked} venda{unlinked > 1 ? 's' : ''} antiga{unlinked > 1 ? 's' : ''} sem cliente.</strong>{' '}
            <span className="text-navy/65">Crie os cadastros de uma vez a partir delas (opcional).</span>
          </p>
          <Button size="sm" variant="gold" onClick={() => setLinking(true)}><UserPlus className="h-4 w-4" /> Criar clientes das vendas antigas</Button>
        </div>
      )}

      {error && <Alert kind="error" className="mb-4">{error}</Alert>}

      {!list ? (
        <div className="flex justify-center py-16 text-gold-500"><Spinner className="h-7 w-7" /></div>
      ) : shown.length === 0 ? (
        <Card><CardBody className="flex flex-col items-center py-14 text-center text-sm text-navy/55">
          <Users className="mb-2 h-7 w-7 text-gold-400" />
          {list.length === 0 ? 'Nenhum cliente cadastrado ainda. Os clientes também são cadastrados direto na Nova venda.' : 'Nenhum cliente encontrado.'}
        </CardBody></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-navy/[0.06]">
            {shown.map((c) => (
              <li key={c.id}>
                <button onClick={() => navigate(`/clientes/${c.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gold-50/50 sm:px-5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy text-sm font-semibold text-gold-300">
                    {c.name.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-navy">{c.name}</p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-navy/55">
                      {c.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{c.phone}</span>}
                      <span>{c.purchases} compra{c.purchases === 1 ? '' : 's'}</span>
                      {isAdmin && c.seller?.full_name && <span>· {c.seller.full_name}</span>}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={cn('metric text-sm', c.owed_cents > 0 ? 'text-navy' : 'text-emerald-700')}>{c.owed_cents > 0 ? formatCents(c.owed_cents) : 'Em dia'}</p>
                    {c.owed_cents > 0 && <p className="text-[11px] text-navy/45">a receber</p>}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-navy/30" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="Novo cliente" size="sm">
        <CustomerForm defaultSellerId={sellerId || undefined} onCancel={() => setCreating(false)}
          onDone={(c) => { setCreating(false); navigate(`/clientes/${c.id}`); }} />
      </Modal>
      <Modal open={linking} onClose={() => setLinking(false)} title="Criar clientes das vendas antigas" size="lg">
        {linking && <LinkOldSales customers={list ?? []} showSeller={isAdmin} onDone={load} />}
      </Modal>
    </>
  );
}
