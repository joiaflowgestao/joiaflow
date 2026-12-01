import { Phone, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/contexts/AuthContext';
import { useProfiles } from '@/hooks/useData';
import { maskPhone } from '@/lib/phone';
import { friendlyError, supabase } from '@/lib/supabase';
import type { Customer } from '@/types/database';

/** Cadastro/edição de cliente: só nome e telefone. */
export function CustomerForm({ initial, defaultSellerId, onDone, onCancel }: {
  initial?: Customer; defaultSellerId?: string; onDone: (c: Customer) => void; onCancel: () => void;
}) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const profiles = useProfiles();
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [sellerId, setSellerId] = useState(initial?.seller_id ?? defaultSellerId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Informe o nome do cliente.');
    if (phone && phone.replace(/\D/g, '').length < 10) return setError('Telefone incompleto (com DDD).');
    if (isAdmin && !initial && !sellerId) return setError('Escolha a vendedora deste cliente.');
    setSaving(true);
    const payload = { name: name.trim(), phone: phone || null, ...(isAdmin && !initial ? { seller_id: sellerId } : {}) };
    const { data, error } = initial
      ? await supabase.from('customers').update(payload).eq('id', initial.id).select().single()
      : await supabase.from('customers').insert(payload).select().single();
    setSaving(false);
    if (error) return setError(friendlyError(error));
    toast.success(initial ? 'Cliente atualizado.' : 'Cliente cadastrado.');
    onDone(data as Customer);
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Alert kind="error">{error}</Alert>}
      {isAdmin && !initial && (
        <Select label="Vendedora" value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
          <option value="">Selecione…</option>
          {profiles.data.filter((p) => p.organization_id && p.active).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </Select>
      )}
      <Input label="Nome" value={name} onChange={(e) => setName(e.target.value)} leading={<UserRound className="h-4 w-4" />} autoFocus maxLength={120} />
      <Input label="Telefone (WhatsApp)" inputMode="tel" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))}
        leading={<Phone className="h-4 w-4" />} placeholder="(00) 00000-0000" />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" loading={saving}>{initial ? 'Salvar' : 'Cadastrar cliente'}</Button>
      </div>
    </form>
  );
}
