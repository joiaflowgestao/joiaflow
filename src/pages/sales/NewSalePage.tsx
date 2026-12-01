import { CalendarRange, CheckCircle2, History, Plus, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { fetchCustomer } from '@/lib/customers';
import type { CustomerWithBalance } from '@/types/database';
import { SaleForm } from '@/components/sales/SaleForm';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime } from '@/lib/datetime';
import { describePayment, formatCents } from '@/lib/money';
import { supabase } from '@/lib/supabase';
import type { Sale, SaleItem } from '@/types/database';

export function NewSalePage() {
  const toast = useToast();
  const [saved, setSaved] = useState<Sale | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [items, setItems] = useState<SaleItem[]>([]);
  const [params] = useSearchParams();
  const defaultCustomerId = params.get('cliente') ?? undefined;
  const [account, setAccount] = useState<CustomerWithBalance | null>(null);

  useEffect(() => {
    if (!saved) { setAccount(null); return setItems([]); }
    if (saved.customer_id) fetchCustomer(saved.customer_id).then(setAccount).catch(() => setAccount(null));
    supabase.from('sale_items').select('*, category:categories(name, slug)').eq('sale_id', saved.id).order('position')
      .then(({ data }) => setItems((data ?? []) as SaleItem[]));
  }, [saved]);

  function onSaved(sale: Sale) {
    setSaved(sale);
    toast.success('Venda registrada com sucesso!');
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Nova venda" subtitle="Preencha os dados e registre em poucos segundos." />
      <Card>
        <CardBody className="pt-5 sm:pt-6">
          {saved ? (
            <div className="flex flex-col items-center py-6 text-center">
              <div className="mb-4 rounded-full bg-gold-50 p-4"><CheckCircle2 className="h-10 w-10 text-gold-500" /></div>
              <p className="font-display text-3xl text-navy">Venda registrada!</p>
              <p className="mt-3 text-navy/70"><strong className="text-navy">{saved.customer_name}</strong> · <span className="metric text-navy">{formatCents(saved.total_cents)}</span></p>
              {items.length > 0 && <p className="mt-1 text-sm text-navy/70">{items.map((i) => `${i.quantity}x ${i.category?.name}`).join(' · ')}</p>}
              <p className="text-sm text-navy/55">{describePayment(saved.total_cents, saved.installments, saved.down_payment_cents)} · {formatDateTime(saved.sold_at)}</p>
              {account && account.purchases > 1 && account.owed_cents > 0 && (
                <div className="mt-6 w-full rounded-xl border border-gold-300 bg-gold-50 p-4 text-left">
                  <p className="text-sm text-navy">
                    <strong>{account.name}</strong> agora deve <strong className="metric">{formatCents(account.owed_cents)}</strong> somando {account.purchases} compras.
                  </p>
                  <p className="mt-1 text-xs text-navy/60">Quer juntar tudo num parcelamento único? Cada venda mantém seu valor e sua comissão.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <Link to={`/clientes/${account.id}?reparcelar=1`}><Button variant="gold" className="w-full"><CalendarRange className="h-4 w-4" /> Reparcelar tudo junto</Button></Link>
                    <Link to={`/clientes/${account.id}`}><Button variant="outline" className="w-full"><UserRound className="h-4 w-4" /> Ver conta do cliente</Button></Link>
                  </div>
                </div>
              )}
              <div className="mt-8 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <Button size="lg" onClick={() => { setSaved(null); setFormKey((k) => k + 1); }}><Plus className="h-4 w-4" /> Registrar outra venda</Button>
                <Link to="/historico"><Button size="lg" variant="outline" className="w-full"><History className="h-4 w-4" /> Ver histórico</Button></Link>
              </div>
            </div>
          ) : (
            <SaleForm key={formKey} onSaved={onSaved} defaultCustomerId={defaultCustomerId} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
