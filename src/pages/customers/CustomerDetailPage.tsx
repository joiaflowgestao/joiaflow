import { ArrowLeft, CalendarRange, Copy, HandCoins, Link2, MessageCircle, Pencil, Phone, Plus, Trash2, Unlink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PaymentForm, StatusBadge, dueStatus } from '@/components/sales/installments';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { Input, Select } from '@/components/ui/Field';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/cn';
import { buildWhatsappMessage, fetchCustomer, whatsappLink, whatsappNumber, type PlanLine } from '@/lib/customers';
import { addMonthsISO, dueSchedule, formatDate, formatDateOnly, todayISO } from '@/lib/datetime';
import { formatCents, splitInstallments } from '@/lib/money';
import { itemsLabel, saleItems, SALES_SELECT } from '@/lib/salesQuery';
import { friendlyError, supabase } from '@/lib/supabase';
import type { CustomerWithBalance, Installment, Payment, SaleWithRelations } from '@/types/database';
import { CustomerForm } from './CustomerForm';
import { LinkSalesToCustomer } from './LinkSalesToCustomer';

/** Reparcelar o saldo de todas as vendas do cliente. */
function RescheduleForm({ customer, owed, onDone, onCancel }: { customer: CustomerWithBalance; owed: number; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [n, setN] = useState(Math.min(Math.max(1, Math.ceil(owed / 10000)), 4));
  const [first, setFirst] = useState(addMonthsISO(todayISO(), 1));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const plan = splitInstallments(owed, n);
  const dates = first ? dueSchedule(first, n) : [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!first) return setError('Informe o vencimento da 1ª parcela.');
    setSaving(true);
    const { error } = await supabase.rpc('reschedule_customer', { p_customer_id: customer.id, p_installments: n, p_first_due: first });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    toast.success(`Saldo de ${customer.name} reparcelado em ${n}x.`);
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-navy/70">
        Junta o saldo de <strong>todas as compras</strong> de {customer.name} num parcelamento único.
        Pagamentos já feitos continuam valendo, e cada venda mantém seu valor e sua comissão.
      </p>
      {error && <Alert kind="error">{error}</Alert>}
      <div className="rounded-xl bg-gold-50 px-4 py-3 text-sm">
        <span className="text-navy/65">Saldo a reparcelar</span>
        <p className="metric text-2xl text-navy">{formatCents(owed)}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <Select label="Parcelas" value={n} onChange={(e) => setN(Number(e.target.value))}>
          {Array.from({ length: 24 }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k}x · {formatCents(splitInstallments(owed, k).baseCents)}</option>)}
        </Select>
        <Input label="1º vencimento" type="date" value={first} onChange={(e) => setFirst(e.target.value)}
          hint={n > 1 && first ? `Depois, todo dia ${Number(first.slice(8))}` : undefined} />
      </div>
      {dates.length > 0 && (
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1 rounded-xl border border-gold-200 bg-white px-4 py-3 text-sm sm:grid-cols-2">
          {dates.map((d, i) => (
            <li key={d + i} className="flex justify-between gap-2 text-navy/75">
              <span>{i + 1}ª · {formatDateOnly(d)}</span>
              <span className="metric text-navy">{formatCents(i === 0 ? plan.firstCents : plan.baseCents)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-navy/50">As parcelas em aberto atuais de {customer.name} serão substituídas por este parcelamento.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" variant="gold" loading={saving}><CalendarRange className="h-4 w-4" /> Reparcelar em {n}x</Button>
      </div>
    </form>
  );
}

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile, isAdmin } = useAuth();
  const toast = useToast();
  const [customer, setCustomer] = useState<CustomerWithBalance | null | undefined>(undefined);
  const [sales, setSales] = useState<SaleWithRelations[]>([]);
  const [inst, setInst] = useState<Installment[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [unlinking, setUnlinking] = useState<SaleWithRelations | null>(null);
  const [modal, setModal] = useState<'pay' | 'reschedule' | 'edit' | 'whatsapp' | 'link' | null>(params.get('reparcelar') ? 'reschedule' : null);
  const [removing, setRemoving] = useState<Payment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const c = await fetchCustomer(id);
      setCustomer(c);
      if (!c) return;
      const { data: s } = await supabase.from('sales').select(SALES_SELECT).eq('customer_id', id).is('deleted_at', null).order('sold_at', { ascending: false });
      const list = (s ?? []) as unknown as SaleWithRelations[];
      setSales(list);
      const ids = list.map((x) => x.id);
      if (ids.length) {
        const [a, b] = await Promise.all([
          supabase.from('installments').select('*').in('sale_id', ids).order('due_date'),
          supabase.from('payments').select('*, user:profiles!payments_created_by_fkey(full_name)').in('sale_id', ids).order('paid_on', { ascending: false }).order('created_at', { ascending: false }),
        ]);
        setInst((a.data ?? []) as Installment[]);
        setPayments((b.data ?? []) as Payment[]);
      } else { setInst([]); setPayments([]); }
    } catch (e) {
      toast.error(friendlyError(e));
      setCustomer(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // Parcelamento do cliente: uma linha por vencimento (somando as vendas)
  const lines: (PlanLine & { status: ReturnType<typeof dueStatus> })[] = useMemo(() => {
    const map = new Map<string, PlanLine>();
    for (const i of inst) {
      const l = map.get(i.due_date) ?? { due_date: i.due_date, amount_cents: 0, paid_cents: 0 };
      l.amount_cents += i.amount_cents; l.paid_cents += i.paid_cents ?? 0;
      map.set(i.due_date, l);
    }
    const today = todayISO();
    return [...map.values()].sort((a, b) => a.due_date.localeCompare(b.due_date)).map((l) => ({
      ...l, status: dueStatus({ due_date: l.due_date, paid_at: l.paid_cents >= l.amount_cents ? 'x' : null }, today),
    }));
  }, [inst]);

  // Pagamentos agrupados (pagamento pela conta do cliente é dividido entre vendas)
  const payGroups = useMemo(() => {
    const map = new Map<string, Payment & { total: number }>();
    for (const p of payments) {
      const key = p.group_id ?? p.id;
      const g = map.get(key);
      if (g) g.total += p.amount_cents; else map.set(key, { ...p, total: p.amount_cents });
    }
    return [...map.values()];
  }, [payments]);

  if (customer === undefined) return <div className="flex justify-center py-24 text-gold-500"><Spinner className="h-7 w-7" /></div>;
  if (customer === null) return (
    <Card><CardBody className="py-14 text-center text-navy/60">Cliente não encontrado. <Link to="/clientes" className="underline">Voltar</Link></CardBody></Card>
  );

  const openLines = lines.filter((l) => l.status !== 'paid');
  const sellerName = customer.seller_id === profile?.id ? profile?.full_name : customer.seller?.full_name ?? profile?.full_name;
  // Compras detalhadas para a mensagem: as que ainda têm saldo (se tudo pago, todas)
  const detailed = sales.map((x) => {
    const paidSale = payments.filter((p) => p.sale_id === x.id).reduce((a, p) => a + p.amount_cents, 0);
    return {
      sold_at: x.sold_at, total_cents: x.total_cents, paid_cents: paidSale,
      items: saleItems(x).map((it) => ({ name: it.category?.name ?? 'Item', quantity: it.quantity, unit_price_cents: it.unit_price_cents })),
    };
  }).sort((a, b) => a.sold_at.localeCompare(b.sold_at));
  const owing = detailed.filter((d) => d.total_cents - d.paid_cents > 0);
  const listed = owing.length ? owing : detailed;
  const message = buildWhatsappMessage({
    customer: customer.name, seller: sellerName,
    bought: listed.reduce((a, d) => a + d.total_cents, 0),
    paid: listed.reduce((a, d) => a + Math.min(d.paid_cents, d.total_cents), 0),
    owed: customer.owed_cents, lines, purchases: listed,
    intro: profile?.whatsapp_intro, outro: profile?.whatsapp_outro,
  });

  async function removePayment() {
    if (!removing) return;
    setBusy(true);
    const { error } = await supabase.rpc('delete_payment', { p_payment_id: removing.id });
    setBusy(false);
    if (error) return toast.error(friendlyError(error));
    toast.success('Pagamento excluído.');
    setRemoving(null);
    load();
  }
  async function deleteCustomer() {
    setBusy(true);
    const { error } = await supabase.from('customers').delete().eq('id', customer!.id);
    setBusy(false);
    if (error) return toast.error(friendlyError(error));
    toast.success('Cliente excluído. As vendas continuam no histórico.');
    navigate('/clientes');
  }
  const closeModal = () => { setModal(null); if (params.get('reparcelar')) { params.delete('reparcelar'); setParams(params, { replace: true }); } };
  const done = () => { closeModal(); load(); };

  return (
    <>
      <Link to="/clientes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-navy/60 hover:text-navy"><ArrowLeft className="h-4 w-4" /> Clientes</Link>

      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-navy text-lg font-semibold text-gold-300">
            {customer.name.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('')}
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold text-navy sm:text-4xl">{customer.name}</h1>
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-navy/55">
              {customer.phone ? <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{customer.phone}</span> : <span>Sem telefone</span>}
              {isAdmin && customer.seller?.full_name && <span>Vendedora: {customer.seller.full_name}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => setModal('edit')}><Pencil className="h-4 w-4" /> Editar</Button>
          <Button variant="ghost" size="sm" className="text-red-700 hover:bg-red-50" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" /> Excluir</Button>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Kpi label="Total comprado" value={formatCents(customer.bought_cents)} sub={`${customer.purchases} compra${customer.purchases === 1 ? '' : 's'}`} />
        <Kpi label="Já pago" value={formatCents(customer.paid_cents)} tone="text-emerald-700" />
        <Kpi label="Deve" value={customer.owed_cents > 0 ? formatCents(customer.owed_cents) : 'Em dia'} highlight />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Button variant="gold" size="lg" disabled={customer.owed_cents <= 0} onClick={() => setModal('pay')}><HandCoins className="h-4 w-4" /> Registrar pagamento</Button>
        <Button variant="outline" size="lg" disabled={customer.owed_cents <= 0} onClick={() => setModal('reschedule')}><CalendarRange className="h-4 w-4" /> Reparcelar tudo</Button>
        <Button variant="outline" size="lg" className="border-emerald-300 text-emerald-800 hover:bg-emerald-50" onClick={() => setModal('whatsapp')}><MessageCircle className="h-4 w-4" /> Enviar no WhatsApp</Button>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader title="Parcelamento" subtitle={openLines.length ? `${openLines.length} parcela(s) em aberto` : 'Nada em aberto'} />
          <CardBody>
            {lines.length === 0 ? <p className="py-6 text-center text-sm text-navy/50">Sem parcelas.</p> : (
              <ul className="divide-y divide-navy/[0.06] rounded-xl border border-navy/[0.08]">
                {lines.map((l) => {
                  const rest = l.amount_cents - l.paid_cents;
                  return (
                    <li key={l.due_date} className={cn('flex items-center gap-3 px-4 py-2.5', l.status === 'paid' && 'opacity-60')}>
                      <span className="w-24 text-sm text-navy">{formatDateOnly(l.due_date)}</span>
                      <span className="min-w-0 flex-1 text-xs text-gold-600">{l.status !== 'paid' && l.paid_cents > 0 ? `pago ${formatCents(l.paid_cents)}` : ''}</span>
                      <span className="metric text-sm text-navy">{formatCents(l.status === 'paid' ? l.amount_cents : rest)}</span>
                      <StatusBadge status={l.status} />
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card className="min-w-0">
          <CardHeader title="Compras" action={
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setModal('link')}><Link2 className="h-3.5 w-3.5" /> Ligar vendas</Button>
              <Link to={`/nova-venda?cliente=${customer.id}`}><Button size="sm" variant="outline"><Plus className="h-3.5 w-3.5" /> Nova venda</Button></Link>
            </div>
          } />
          <CardBody>
            {sales.length === 0 ? (
              <div className="py-6 text-center text-sm text-navy/50">
                Nenhuma compra ligada a este cliente.
                <button className="mt-1 block w-full font-medium text-royal hover:underline" onClick={() => setModal('link')}>Ligar vendas que já existem</button>
              </div>
            ) : (
              <ul className="divide-y divide-navy/[0.06] rounded-xl border border-navy/[0.08]">
                {sales.map((s) => {
                  const paid = payments.filter((p) => p.sale_id === s.id).reduce((a, p) => a + p.amount_cents, 0);
                  return (
                    <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                      <CategoryIcon slug={s.category?.slug ?? ''} className="h-5 w-5 shrink-0 text-gold-500" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-navy">{itemsLabel(s)}</p>
                        <p className="text-xs text-navy/50">{formatDate(s.sold_at)} · pago {formatCents(paid)}</p>
                      </div>
                      <span className="metric text-sm text-navy">{formatCents(s.total_cents)}</span>
                      <button className="rounded-lg p-1.5 text-navy/35 hover:bg-red-50 hover:text-red-700" title="Desligar desta conta" onClick={() => setUnlinking(s)}><Unlink className="h-4 w-4" /></button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      {payGroups.length > 0 && (
        <Card className="mt-6">
          <CardHeader title="Pagamentos recebidos" />
          <CardBody>
            <ul className="divide-y divide-navy/[0.06] rounded-xl border border-navy/[0.08]">
              {payGroups.map((p) => (
                <li key={p.group_id ?? p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-navy">{formatDateOnly(p.paid_on)} · <span className="metric text-emerald-700">{formatCents(p.total)}</span></p>
                    <p className="truncate text-xs text-navy/50">{p.kind === 'down_payment' ? (p.note ?? 'Pago no ato') : p.note || 'Pagamento'}{p.user?.full_name ? ` · por ${p.user.full_name}` : ''}</p>
                  </div>
                  {p.kind !== 'down_payment' && (
                    <button className="rounded-lg p-1.5 text-navy/40 hover:bg-red-50 hover:text-red-700" title="Excluir pagamento" onClick={() => setRemoving(p)}><Trash2 className="h-4 w-4" /></button>
                  )}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <Modal open={modal === 'pay'} onClose={closeModal} title="Registrar pagamento" size="sm">
        {modal === 'pay' && (
          <PaymentForm customerId={customer.id} customer={customer.name} owedCents={customer.owed_cents}
            suggestedCents={openLines[0] ? Math.min(openLines[0].amount_cents - openLines[0].paid_cents, customer.owed_cents) : undefined}
            onDone={done} onCancel={closeModal} />
        )}
      </Modal>
      <Modal open={modal === 'reschedule'} onClose={closeModal} title="Reparcelar tudo">
        {modal === 'reschedule' && (customer.owed_cents > 0
          ? <RescheduleForm customer={customer} owed={customer.owed_cents} onDone={done} onCancel={closeModal} />
          : <Alert kind="success">{customer.name} não tem saldo em aberto.</Alert>)}
      </Modal>
      <Modal open={modal === 'edit'} onClose={closeModal} title="Editar cliente" size="sm">
        {modal === 'edit' && <CustomerForm initial={customer} onDone={done} onCancel={closeModal} />}
      </Modal>
      <Modal open={modal === 'whatsapp'} onClose={closeModal} title="Enviar no WhatsApp">
        {modal === 'whatsapp' && (
          <WhatsappSender phone={customer.phone} initial={message} onSent={closeModal} />
        )}
      </Modal>
      <Modal open={modal === 'link'} onClose={closeModal} title={`Ligar vendas a ${customer.name}`} size="lg">
        {modal === 'link' && <LinkSalesToCustomer customer={customer} onDone={done} onCancel={closeModal} />}
      </Modal>
      <ConfirmDialog open={!!unlinking} title="Desligar venda" loading={busy} confirmLabel="Desligar"
        message={unlinking && <>Tirar a venda de <strong>{formatDate(unlinking.sold_at)}</strong> ({formatCents(unlinking.total_cents)}) da conta de {customer.name}? A venda continua no histórico, igual.</>}
        onConfirm={async () => {
          setBusy(true);
          const { error } = await supabase.rpc('unlink_sale_customer', { p_sale_id: unlinking!.id });
          setBusy(false);
          if (error) return toast.error(friendlyError(error));
          toast.success('Venda desligada da conta do cliente.');
          setUnlinking(null); load();
        }}
        onCancel={() => setUnlinking(null)} />
      <ConfirmDialog open={!!removing} title="Excluir pagamento" danger loading={busy} confirmLabel="Excluir"
        message={removing && <>Excluir o pagamento de <strong>{formatCents((removing as Payment & { total?: number }).total ?? removing.amount_cents)}</strong> de {formatDateOnly(removing.paid_on)}? O valor volta a ficar em aberto.</>}
        onConfirm={removePayment} onCancel={() => setRemoving(null)} />
      <ConfirmDialog open={deleting} title="Excluir cliente" danger loading={busy} confirmLabel="Excluir"
        message={<>Excluir o cadastro de <strong>{customer.name}</strong>? As vendas continuam no histórico, apenas deixam de estar ligadas a ele.</>}
        onConfirm={deleteCustomer} onCancel={() => setDeleting(false)} />
    </>
  );
}

/** Mensagem pronta, editável antes de enviar. */
function WhatsappSender({ phone, initial, onSent }: { phone: string | null; initial: string; onSent: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(initial);
  return (
    <div className="space-y-4">
      {!whatsappNumber(phone) && (
        <Alert kind="info">Este cliente não tem telefone válido cadastrado. O WhatsApp vai abrir para você escolher o contato.</Alert>
      )}
      <div>
        <label htmlFor="wa-msg" className="field-label">Mensagem (pode ajustar antes de enviar)</label>
        <textarea id="wa-msg" rows={14} value={text} onChange={(e) => setText(e.target.value)} className="field-input resize-y font-sans text-sm" />
        <p className="mt-1.5 text-xs text-navy/50">Para mudar o texto padrão de todas as mensagens, vá em <Link to="/configuracoes" className="underline">Configurações</Link>.</p>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={async () => { await navigator.clipboard?.writeText(text); toast.success('Mensagem copiada.'); }}><Copy className="h-4 w-4" /> Copiar texto</Button>
        <a href={whatsappLink(phone, text)} target="_blank" rel="noopener noreferrer" onClick={onSent}>
          <Button className="w-full bg-emerald-600 hover:bg-emerald-700"><MessageCircle className="h-4 w-4" /> Abrir no WhatsApp</Button>
        </a>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone, highlight }: { label: string; value: string; sub?: string; tone?: string; highlight?: boolean }) {
  return (
    <div className={cn('rounded-xl border p-3 shadow-card sm:p-5', highlight ? 'border-navy bg-navy bg-[radial-gradient(ellipse_at_top_right,_#21165F_0%,_#0D0737_70%)]' : 'border-navy/[0.06] bg-white')}>
      <p className={cn('text-[10px] font-semibold uppercase tracking-wider sm:text-[11px]', highlight ? 'text-gold-300' : 'text-navy/50')}>{label}</p>
      <p className={cn('metric mt-1 truncate text-base sm:text-2xl', highlight ? 'text-ivory' : tone ?? 'text-navy')}>{value}</p>
      {sub && <p className="text-[11px] text-navy/45 sm:text-xs">{sub}</p>}
    </div>
  );
}
