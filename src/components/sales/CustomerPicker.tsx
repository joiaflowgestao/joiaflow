import { Phone, User, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/Field';
import { cn } from '@/lib/cn';
import { fetchCustomers, normalizeName } from '@/lib/customers';
import { formatCents } from '@/lib/money';
import { maskPhone } from '@/lib/phone';
import type { CustomerWithBalance } from '@/types/database';

export interface PickedCustomer { id: string | null; name: string; phone: string; isNew: boolean }

/**
 * Escolha do cliente na venda: digita o nome, escolhe da lista ou cadastra na hora.
 * A lista mostra apenas os clientes da vendedora da venda.
 */
export function CustomerPicker({ sellerId, value, onChange, error, autoFocus, onCustomers }: {
  sellerId: string;
  value: PickedCustomer;
  onChange: (v: PickedCustomer) => void;
  error?: string;
  autoFocus?: boolean;
  onCustomers?: (list: CustomerWithBalance[]) => void;
}) {
  const [list, setList] = useState<CustomerWithBalance[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sellerId) { setList([]); return; }
    fetchCustomers(sellerId).then((l) => { setList(l); onCustomers?.(l); }).catch(() => setList([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellerId]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const term = normalizeName(value.name);
  const matches = useMemo(() => (term ? list.filter((c) => normalizeName(c.name).includes(term)) : list).slice(0, 6), [list, term]);
  const exact = list.find((c) => normalizeName(c.name) === term);
  const selected = value.id ? list.find((c) => c.id === value.id) : undefined;
  const listOpen = open && !!sellerId && (matches.length > 0 || term.length >= 2);
  const isNewName = value.name.trim().length >= 2 && !exact;

  if (selected) {
    return (
      <div>
        <span className="field-label">Cliente</span>
        <div className="flex items-center gap-3 rounded-lg border border-gold-300 bg-gold-50 px-3.5 py-2.5">
          <User className="h-4 w-4 text-gold-600" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-navy">{selected.name}</p>
            <p className="text-xs text-navy/55">
              {selected.phone ?? 'sem telefone'}
              {selected.owed_cents > 0 && <span className="text-gold-600"> · já deve {formatCents(selected.owed_cents)} ({selected.purchases} compra{selected.purchases === 1 ? '' : 's'})</span>}
            </p>
          </div>
          <button type="button" onClick={() => onChange({ id: null, name: '', phone: '', isNew: false })} className="rounded-lg p-1.5 text-navy/45 hover:bg-white hover:text-navy" aria-label="Trocar cliente">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative space-y-3">
      <Input label="Cliente" value={value.name} error={error} autoFocus={autoFocus} autoComplete="off" maxLength={120}
        placeholder={sellerId ? 'Digite o nome do cliente' : 'Escolha primeiro o vendedor'} disabled={!sellerId}
        leading={<User className="h-4 w-4" />}
        hint={!error && isNewName && !listOpen ? 'Cliente novo: será cadastrado ao salvar a venda.' : undefined}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange({ id: null, name: e.target.value, phone: value.phone, isNew: false }); setOpen(true); }} />
      {listOpen && (
        <ul className="absolute left-0 right-0 top-[74px] z-20 max-h-72 overflow-auto rounded-xl border border-navy/10 bg-white py-1 shadow-card" role="listbox">
          {matches.map((c) => (
            <li key={c.id}>
              <button type="button" role="option" aria-selected={false}
                onClick={() => { onChange({ id: c.id, name: c.name, phone: c.phone ?? '', isNew: false }); setOpen(false); }}
                className="flex w-full items-center gap-3 px-3.5 py-2 text-left hover:bg-gold-50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-navy">{c.name}</span>
                  <span className="block text-xs text-navy/50">{c.phone ?? 'sem telefone'}</span>
                </span>
                {c.owed_cents > 0 && <span className="text-xs font-semibold text-gold-600">deve {formatCents(c.owed_cents)}</span>}
              </button>
            </li>
          ))}
          {term.length >= 2 && !exact && (
            <li>
              <button type="button" onClick={() => { onChange({ ...value, id: null, isNew: true }); setOpen(false); }} data-new-customer
                className={cn('flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-royal hover:bg-gold-50', matches.length && 'border-t border-navy/[0.06]')}>
                <UserPlus className="h-4 w-4" /> Cadastrar “{value.name.trim()}” como novo cliente
              </button>
            </li>
          )}
        </ul>
      )}
      {isNewName && !listOpen && (
        <Input label="Telefone do cliente (opcional)" inputMode="tel" value={value.phone} placeholder="(00) 00000-0000"
          leading={<Phone className="h-4 w-4" />} onChange={(e) => onChange({ ...value, phone: maskPhone(e.target.value) })}
          hint="Usado para enviar o parcelamento pelo WhatsApp." />
      )}
    </div>
  );
}
