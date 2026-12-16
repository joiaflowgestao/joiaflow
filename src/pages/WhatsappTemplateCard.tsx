import { MessageCircle, RotateCcw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/contexts/AuthContext';
import { buildWhatsappMessage, DEFAULT_WHATSAPP_INTRO, DEFAULT_WHATSAPP_OUTRO } from '@/lib/customers';
import { addMonthsISO, todayISO } from '@/lib/datetime';
import { friendlyError, supabase } from '@/lib/supabase';

/** Configuração do texto padrão da mensagem do WhatsApp (por usuário). */
export function WhatsappTemplateCard() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const [intro, setIntro] = useState(profile?.whatsapp_intro || DEFAULT_WHATSAPP_INTRO);
  const [outro, setOutro] = useState(profile?.whatsapp_outro || DEFAULT_WHATSAPP_OUTRO);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!profile) return null;

  // Prévia com um cliente de exemplo
  const first = addMonthsISO(todayISO(), 1);
  const preview = buildWhatsappMessage({
    customer: 'Maria Silva', seller: profile.full_name, bought: 45000, paid: 15000, owed: 30000, intro, outro,
    purchases: [{ sold_at: new Date().toISOString(), total_cents: 45000, paid_cents: 15000, items: [
      { name: 'Anel', quantity: 1, unit_price_cents: 5900 }, { name: 'Cordão', quantity: 1, unit_price_cents: 10000 }, { name: 'Brinco', quantity: 2, unit_price_cents: 14550 }] }],
    lines: [0, 1, 2].map((i) => ({ due_date: addMonthsISO(first, i), amount_cents: 10000, paid_cents: 0 })),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (intro.length > 1000) return setError('O texto de abertura pode ter até 1000 caracteres.');
    if (outro.length > 500) return setError('O texto de encerramento pode ter até 500 caracteres.');
    setSaving(true);
    const { error } = await supabase.from('profiles').update({
      whatsapp_intro: intro.trim() && intro.trim() !== DEFAULT_WHATSAPP_INTRO ? intro.trim() : null,
      whatsapp_outro: outro.trim() && outro.trim() !== DEFAULT_WHATSAPP_OUTRO ? outro.trim() : null,
    }).eq('id', profile!.id);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    await refreshProfile();
    toast.success('Mensagem do WhatsApp salva.');
  }

  const Tag = ({ t, onPick }: { t: string; onPick: () => void }) => (
    <button type="button" onClick={onPick} className="rounded-md border border-gold-300 bg-gold-50 px-2 py-0.5 font-mono text-xs text-gold-600 hover:bg-gold-100">{t}</button>
  );

  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Mensagem do WhatsApp" subtitle="Seu texto padrão. O sistema coloca o parcelamento do cliente no meio, automaticamente." />
      <CardBody>
        <form onSubmit={save} className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            {error && <Alert kind="error">{error}</Alert>}
            <div>
              <label htmlFor="wa-intro" className="field-label">Texto de abertura</label>
              <textarea id="wa-intro" rows={4} maxLength={1000} value={intro} onChange={(e) => setIntro(e.target.value)} className="field-input resize-y" />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-navy/50">
                Inserir: <Tag t="{nome}" onPick={() => setIntro((v) => `${v}{nome}`)} /> <Tag t="{vendedora}" onPick={() => setIntro((v) => `${v}{vendedora}`)} />
              </div>
            </div>
            <div className="rounded-lg border border-dashed border-navy/15 bg-ivory px-3 py-2 text-xs text-navy/55">
              Aqui entram, automaticamente: as compras com cada item e seu valor, o total, o já pago, o saldo e as parcelas com data e valor.
            </div>
            <div>
              <label htmlFor="wa-outro" className="field-label">Texto de encerramento (opcional)</label>
              <textarea id="wa-outro" rows={3} maxLength={500} value={outro} onChange={(e) => setOutro(e.target.value)} className="field-input resize-y" />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-navy/50">
                Inserir: <Tag t="{nome}" onPick={() => setOutro((v) => `${v}{nome}`)} /> <Tag t="{vendedora}" onPick={() => setOutro((v) => `${v}{vendedora}`)} />
              </div>
            </div>
            <p className="text-xs text-navy/50"><strong>{'{nome}'}</strong> vira o primeiro nome do cliente e <strong>{'{vendedora}'}</strong> o seu nome.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={saving}>Salvar mensagem</Button>
              <Button type="button" variant="ghost" onClick={() => { setIntro(DEFAULT_WHATSAPP_INTRO); setOutro(DEFAULT_WHATSAPP_OUTRO); }}>
                <RotateCcw className="h-4 w-4" /> Voltar ao padrão
              </Button>
            </div>
          </div>
          <div>
            <p className="field-label flex items-center gap-1.5"><MessageCircle className="h-3.5 w-3.5 text-emerald-600" /> Prévia (cliente de exemplo)</p>
            <div className="rounded-2xl bg-[#e7ddd3] p-3">
              <pre className="ml-auto max-w-[92%] whitespace-pre-wrap rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-2.5 font-sans text-[13px] leading-relaxed text-[#111b21] shadow-sm">{preview}</pre>
            </div>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
