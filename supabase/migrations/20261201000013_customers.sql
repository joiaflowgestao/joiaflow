-- =====================================================================
-- JoiaFlow — Clientes e conta do cliente
-- Cada venda continua separada (comissão e relatórios por venda), mas a
-- cliente passa a ter uma "conta": saldo somado de todas as vendas,
-- reparcelamento único e pagamento abatido da venda mais antiga.
-- Cada vendedora vê e cuida apenas dos próprios clientes.
-- =====================================================================

create table if not exists public.customers (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete restrict,
  seller_id        uuid not null references public.profiles(id) on delete restrict,
  name             text not null check (char_length(trim(name)) between 2 and 120),
  phone            text check (phone is null or char_length(phone) <= 30),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_customers_seller_name on public.customers(seller_id, lower(name));
create index if not exists idx_customers_org on public.customers(organization_id);

alter table public.sales add column if not exists customer_id uuid references public.customers(id) on delete set null;
create index if not exists idx_sales_customer on public.sales(customer_id) where deleted_at is null;

alter table public.payments add column if not exists group_id uuid; -- pagamento feito pela conta do cliente
create index if not exists idx_payments_group on public.payments(group_id) where group_id is not null;

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

-- Dono e empresa definidos pelo banco
create or replace function public.validate_customer()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_seller public.profiles;
begin
  new.name  := trim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.phone := nullif(trim(coalesce(new.phone, '')), '');
  if auth.uid() is not null then
    select * into v_me from public.profiles where id = auth.uid();
    if v_me.id is null or not public.is_active_user() then
      raise exception 'Usuário sem permissão.' using errcode = '42501';
    end if;
    if v_me.role = 'seller' then
      if tg_op = 'UPDATE' and old.seller_id <> v_me.id then
        raise exception 'Você só pode alterar os seus clientes.' using errcode = '42501';
      end if;
      new.seller_id := v_me.id;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.seller_id := old.seller_id;  -- cliente não muda de vendedora
    new.created_at := old.created_at;
  end if;
  select * into v_seller from public.profiles where id = new.seller_id;
  if v_seller.id is null or v_seller.organization_id is null then
    raise exception 'Vendedora inválida.' using errcode = '22023';
  end if;
  new.organization_id := v_seller.organization_id;
  if auth.uid() is not null and v_me.role = 'org_admin' and v_me.organization_id <> new.organization_id then
    raise exception 'Empresa não autorizada.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_customers_validate on public.customers;
create trigger trg_customers_validate
  before insert or update on public.customers
  for each row execute function public.validate_customer();

drop trigger if exists trg_customers_audit on public.customers;
create trigger trg_customers_audit
  after insert or update or delete on public.customers
  for each row execute function public.write_audit_log();

alter table public.customers enable row level security;
revoke all on public.customers from anon;

drop policy if exists customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (
    seller_id = (select auth.uid())
    or public.is_platform_admin()
    or (public.current_role_name() = 'org_admin' and organization_id = public.current_org_id() and public.is_active_user())
  );
drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers for insert to authenticated
  with check (
    public.is_active_user() and (
      seller_id = (select auth.uid())
      or public.is_platform_admin()
      or (public.current_role_name() = 'org_admin' and organization_id = public.current_org_id())
    )
  );
drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using (
    (seller_id = (select auth.uid()) and public.is_active_user())
    or public.is_platform_admin()
    or (public.current_role_name() = 'org_admin' and organization_id = public.current_org_id() and public.is_active_user())
  )
  with check (true);
drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers for delete to authenticated
  using (
    (seller_id = (select auth.uid()) and public.is_active_user())
    or public.is_platform_admin()
    or (public.current_role_name() = 'org_admin' and organization_id = public.current_org_id() and public.is_active_user())
  );

-- ---------------------------------------------------------------------
-- Venda ligada a cliente: o cliente precisa ser da mesma vendedora
-- (roda depois de validate_sale, quando a vendedora já está definida)
-- ---------------------------------------------------------------------
create or replace function public.validate_sale_customer()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_c public.customers;
begin
  if new.customer_id is null then return new; end if;
  select * into v_c from public.customers where id = new.customer_id;
  if v_c.id is null then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if v_c.seller_id <> new.seller_id then
    raise exception 'Este cliente pertence a outra vendedora.' using errcode = '42501';
  end if;
  new.customer_name := v_c.name;
  return new;
end $$;

drop trigger if exists trg_sales_validate_customer on public.sales;
create trigger trg_sales_validate_customer
  before insert or update on public.sales
  for each row execute function public.validate_sale_customer();

-- Mudar o nome do cliente atualiza o nome nas vendas dele
create or replace function public.sync_customer_name()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    perform set_config('joiaflow.internal', '1', true);
    perform set_config('joiaflow.via_save_sale', '1', true);
    update public.sales set customer_name = new.name where customer_id = new.id and customer_name is distinct from new.name;
    perform set_config('joiaflow.internal', '', true);
    perform set_config('joiaflow.via_save_sale', '', true);
  end if;
  return null;
end $$;

drop trigger if exists trg_customers_sync_name on public.customers;
create trigger trg_customers_sync_name
  after update on public.customers
  for each row execute function public.sync_customer_name();

-- Excluir cliente: as vendas continuam, só deixam de estar ligadas a ele
create or replace function public.unlink_customer_sales()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('joiaflow.internal', '1', true);
  perform set_config('joiaflow.via_save_sale', '1', true);
  update public.sales set customer_id = null where customer_id = old.id;
  perform set_config('joiaflow.internal', '', true);
  perform set_config('joiaflow.via_save_sale', '', true);
  return old;
end $$;

drop trigger if exists trg_customers_unlink on public.customers;
create trigger trg_customers_unlink
  before delete on public.customers
  for each row execute function public.unlink_customer_sales();

-- Funções existentes atualizadas (operações internas + cliente na venda)
create or replace function public.validate_sale()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_me         public.profiles;
  v_seller     public.profiles;
  v_cat_org    uuid;
  v_cat_found  boolean;
  v_org_allows boolean;
begin
  -- Normalização
  new.customer_name := trim(regexp_replace(new.customer_name, '\s+', ' ', 'g'));

  -- 1) Regras por perfil (somente quando há usuário logado;
  --    service_role / SQL editor pulam direto para a integridade)
  if v_uid is not null then
    select * into v_me from public.profiles where id = v_uid;
    if v_me.id is null or not public.is_active_user() then
      raise exception 'Usuário sem permissão.' using errcode = '42501';
    end if;

    if tg_op = 'INSERT' then
      new.created_by := v_uid;
      new.updated_by := null;
      new.deleted_at := null;
      new.deleted_by := null;

      if v_me.role = 'seller' then
        -- Vendedor só lança para si mesmo, na própria empresa (ignora o que veio na requisição)
        new.seller_id := v_uid;
        new.organization_id := v_me.organization_id;
      elsif v_me.role = 'org_admin' and new.organization_id is distinct from v_me.organization_id then
        raise exception 'Empresa não autorizada.' using errcode = '42501';
      end if;

    else -- UPDATE
      new.created_by := old.created_by;
      new.created_at := old.created_at;
      new.updated_by := v_uid;

      if new.organization_id <> old.organization_id then
        raise exception 'Não é permitido mover uma venda para outra empresa.' using errcode = '42501';
      end if;

      if v_me.role = 'seller' then
        select o.sellers_can_edit_sales into v_org_allows
        from public.organizations o where o.id = v_me.organization_id;

        if old.seller_id <> v_uid or old.deleted_at is not null then
          raise exception 'Você só pode editar suas próprias vendas.' using errcode = '42501';
        end if;
        if not (v_me.can_edit_own_sales and coalesce(v_org_allows, false))
           and coalesce(current_setting('joiaflow.via_exchange', true), '') <> '1'
           and coalesce(current_setting('joiaflow.internal', true), '') <> '1' then
          raise exception 'A edição de vendas não está liberada para o seu usuário.' using errcode = '42501';
        end if;
        if new.seller_id <> old.seller_id then
          raise exception 'Não é permitido transferir a venda.' using errcode = '42501';
        end if;
        -- Exclusão pela vendedora: permitida (mesma permissão da edição, checada acima)
        if old.deleted_at is not null and new.deleted_at is null then
          raise exception 'Somente o administrador pode restaurar vendas.' using errcode = '42501';
        end if;
      elsif v_me.role = 'org_admin' and old.organization_id <> v_me.organization_id then
        raise exception 'Empresa não autorizada.' using errcode = '42501';
      end if;

      -- Exclusão lógica: registra quem excluiu
      if new.deleted_at is not null and old.deleted_at is null then
        new.deleted_by := v_uid;
      elsif new.deleted_at is null then
        new.deleted_by := null;
      end if;
    end if;
  end if;

  -- 2) Integridade (vale para todos, inclusive service_role)
  select * into v_seller from public.profiles where id = new.seller_id;
  if v_seller.id is null or v_seller.organization_id is distinct from new.organization_id then
    raise exception 'O vendedor informado não pertence a esta empresa.' using errcode = '42501';
  end if;

  select true, c.organization_id into v_cat_found, v_cat_org
  from public.categories c where c.id = new.category_id and c.active;
  if not coalesce(v_cat_found, false) or (v_cat_org is not null and v_cat_org <> new.organization_id) then
    raise exception 'Categoria inválida para esta empresa.' using errcode = '42501';
  end if;

  return new;
end $$;




create or replace function public.save_sale(p_sale_id uuid, p_data jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items     jsonb := p_data->'items';
  v_item      jsonb;
  v_total     bigint := 0;
  v_qty       int;
  v_price     bigint;
  v_main_cat  uuid;
  v_main_val  bigint := -1;
  v_sale      public.sales;
  v_pos       int := 0;
  v_cat_org   uuid;
  v_cat_ok    boolean;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'Adicione pelo menos um item à venda.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_items) > 50 then
    raise exception 'Máximo de 50 itens por venda.' using errcode = '22023';
  end if;

  -- Valida itens e calcula o total
  for v_item in select * from jsonb_array_elements(v_items) loop
    v_qty   := (v_item->>'quantity')::int;
    v_price := (v_item->>'unit_price_cents')::bigint;
    if v_qty is null or v_qty < 1 or v_qty > 999 then
      raise exception 'Quantidade inválida.' using errcode = '22023';
    end if;
    if v_price is null or v_price <= 0 or v_price > 100000000 then
      raise exception 'Valor de item inválido.' using errcode = '22023';
    end if;
    v_total := v_total + v_qty * v_price;
    if v_qty * v_price > v_main_val then
      v_main_val := v_qty * v_price;
      v_main_cat := (v_item->>'category_id')::uuid;
    end if;
  end loop;

  perform set_config('joiaflow.via_save_sale', '1', true);

  if p_sale_id is null then
    insert into public.sales (organization_id, seller_id, category_id, customer_name, sold_at,
                              total_cents, installments, first_due_date, upfront_paid, down_payment_cents, customer_id)
    values ((p_data->>'organization_id')::uuid, (p_data->>'seller_id')::uuid, v_main_cat,
            p_data->>'customer_name', (p_data->>'sold_at')::timestamptz, v_total,
            coalesce((p_data->>'installments')::smallint, 1), (p_data->>'first_due_date')::date,
            coalesce((p_data->>'upfront_paid')::boolean, false),
            coalesce((p_data->>'down_payment_cents')::bigint, 0),
            nullif(p_data->>'customer_id', '')::uuid)
    returning * into v_sale;
  else
    update public.sales set
      seller_id      = coalesce((p_data->>'seller_id')::uuid, seller_id),
      category_id    = v_main_cat,
      customer_name  = p_data->>'customer_name',
      sold_at        = (p_data->>'sold_at')::timestamptz,
      total_cents    = v_total,
      installments   = coalesce((p_data->>'installments')::smallint, installments),
      first_due_date = coalesce((p_data->>'first_due_date')::date, first_due_date),
      upfront_paid   = coalesce((p_data->>'upfront_paid')::boolean, upfront_paid),
      down_payment_cents = coalesce((p_data->>'down_payment_cents')::bigint, down_payment_cents),
      customer_id    = case when p_data ? 'customer_id' then nullif(p_data->>'customer_id', '')::uuid else customer_id end
    where id = p_sale_id and deleted_at is null
    returning * into v_sale;
    if v_sale.id is null then
      raise exception 'Venda não encontrada.' using errcode = 'P0002';
    end if;
    delete from public.sale_items where sale_id = v_sale.id;
  end if;

  -- Grava os itens (categorias precisam valer para a empresa da venda)
  for v_item in select * from jsonb_array_elements(v_items) loop
    v_pos := v_pos + 1;
    select true, c.organization_id into v_cat_ok, v_cat_org
    from public.categories c where c.id = (v_item->>'category_id')::uuid and c.active;
    if not coalesce(v_cat_ok, false) or (v_cat_org is not null and v_cat_org <> v_sale.organization_id) then
      raise exception 'Categoria inválida para esta empresa.' using errcode = '42501';
    end if;
    v_cat_ok := false;
    insert into public.sale_items (sale_id, organization_id, category_id, quantity, unit_price_cents, position)
    values (v_sale.id, v_sale.organization_id, (v_item->>'category_id')::uuid,
            (v_item->>'quantity')::int, (v_item->>'unit_price_cents')::bigint, v_pos);
  end loop;

  perform set_config('joiaflow.via_save_sale', '', true);
  return to_jsonb(v_sale);
end $$;



create or replace function public.delete_payment(p_payment_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_me   public.profiles;
  v_pay  public.payments;
  v_sale public.sales;
  v_ids  uuid[];
begin
  if v_uid is null then raise exception 'Não autenticado.' using errcode = '42501'; end if;
  select * into v_me from public.profiles where id = v_uid;
  if v_me.id is null or not public.is_active_user() then
    raise exception 'Usuário sem permissão.' using errcode = '42501';
  end if;
  select * into v_pay from public.payments where id = p_payment_id;
  if v_pay.id is null then raise exception 'Pagamento não encontrado.' using errcode = 'P0002'; end if;
  select * into v_sale from public.sales where id = v_pay.sale_id and deleted_at is null for update;
  if v_sale.id is null then raise exception 'Venda não encontrada.' using errcode = 'P0002'; end if;
  if not (v_me.role = 'platform_admin'
          or (v_me.role = 'org_admin' and v_me.organization_id = v_sale.organization_id)
          or (v_me.role = 'seller' and v_sale.seller_id = v_uid)) then
    raise exception 'Você não pode alterar pagamentos desta venda.' using errcode = '42501';
  end if;
  if v_pay.kind = 'down_payment' then
    raise exception 'Para mudar o valor pago no ato, edite a venda.' using errcode = '22023';
  end if;
  if v_pay.group_id is not null then
    -- pagamento feito pela conta do cliente: remove todas as partes
    select array_agg(distinct sale_id) into v_ids from public.payments where group_id = v_pay.group_id;
    delete from public.payments where group_id = v_pay.group_id;
    perform public.recompute_payments(x) from unnest(v_ids) as x;
  else
    delete from public.payments where id = v_pay.id;
    perform public.recompute_payments(v_sale.id);
  end if;
end $$;


-- ---------------------------------------------------------------------
-- Permissão sobre um cliente (vendedora dona, gestor da empresa ou admin)
-- ---------------------------------------------------------------------
create or replace function public.assert_can_manage_customer(p_customer public.customers)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles;
begin
  select * into v_me from public.profiles where id = auth.uid();
  if v_me.id is null or not public.is_active_user() then
    raise exception 'Usuário sem permissão.' using errcode = '42501';
  end if;
  if p_customer.id is null then
    raise exception 'Cliente não encontrado.' using errcode = 'P0002';
  end if;
  if not (v_me.role = 'platform_admin'
          or (v_me.role = 'org_admin' and v_me.organization_id = p_customer.organization_id)
          or (v_me.role = 'seller' and p_customer.seller_id = v_me.id)) then
    raise exception 'Você não pode gerenciar este cliente.' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.assert_can_manage_customer(public.customers) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Ligar vendas antigas a um cliente (opcional)
-- ---------------------------------------------------------------------
create or replace function public.link_sales_to_customer(p_customer_id uuid, p_sale_ids uuid[])
returns int
language plpgsql security definer set search_path = '' as $$
declare v_c public.customers; v_n int;
begin
  select * into v_c from public.customers where id = p_customer_id;
  perform public.assert_can_manage_customer(v_c);
  perform set_config('joiaflow.internal', '1', true);
  perform set_config('joiaflow.via_save_sale', '1', true);
  update public.sales
     set customer_id = v_c.id
   where id = any(p_sale_ids) and seller_id = v_c.seller_id and deleted_at is null
     and customer_id is distinct from v_c.id;
  get diagnostics v_n = row_count;
  perform set_config('joiaflow.internal', '', true);
  perform set_config('joiaflow.via_save_sale', '', true);
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- Pagamento pela conta do cliente: abate das parcelas mais antigas,
-- passando por todas as vendas dele
-- ---------------------------------------------------------------------
create or replace function public.register_customer_payment(
  p_customer_id  uuid,
  p_amount_cents bigint,
  p_paid_on      date default null,
  p_note         text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c     public.customers;
  v_day   date := coalesce(p_paid_on, (now() at time zone 'America/Sao_Paulo')::date);
  v_note  text := nullif(trim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), '');
  v_open  bigint;
  v_left  bigint;
  v_take  bigint;
  v_group uuid := gen_random_uuid();
  v_inst  record;
  v_sale  record;
  v_ids   uuid[] := '{}';
begin
  select * into v_c from public.customers where id = p_customer_id;
  perform public.assert_can_manage_customer(v_c);
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'Informe o valor recebido.' using errcode = '22023';
  end if;
  if v_day > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A data do pagamento não pode estar no futuro.' using errcode = '22023';
  end if;
  if char_length(coalesce(v_note, '')) > 300 then
    raise exception 'Observação muito longa.' using errcode = '22023';
  end if;

  select coalesce(sum(greatest(s.total_cents - coalesce(p.paid, 0), 0)), 0) into v_open
  from public.sales s
  left join (select sale_id, sum(amount_cents) as paid from public.payments group by sale_id) p on p.sale_id = s.id
  where s.customer_id = v_c.id and s.deleted_at is null;
  if p_amount_cents > v_open then
    raise exception 'O valor é maior do que o cliente deve (R$ %).',
      replace(to_char(v_open / 100.0, 'FM999999990D00'), '.', ',') using errcode = '22023';
  end if;

  v_left := p_amount_cents;
  -- 1) parcelas em aberto, da mais antiga para a mais nova
  for v_inst in
    select i.sale_id, i.organization_id, i.amount_cents - i.paid_cents as rem
    from public.installments i join public.sales s on s.id = i.sale_id
    where s.customer_id = v_c.id and s.deleted_at is null and i.paid_at is null and i.amount_cents > i.paid_cents
    order by i.due_date, s.sold_at, i.number
  loop
    exit when v_left <= 0;
    v_take := least(v_inst.rem, v_left);
    insert into public.payments (sale_id, organization_id, amount_cents, paid_on, note, kind, created_by, group_id)
    values (v_inst.sale_id, v_inst.organization_id, v_take, v_day, v_note, 'payment', auth.uid(), v_group);
    v_ids := v_ids || v_inst.sale_id;
    v_left := v_left - v_take;
  end loop;
  -- 2) segurança: saldo de venda sem parcela em aberto
  if v_left > 0 then
    for v_sale in
      select s.id, s.organization_id, s.total_cents - coalesce((select sum(amount_cents) from public.payments where sale_id = s.id), 0) as rem
      from public.sales s where s.customer_id = v_c.id and s.deleted_at is null order by s.sold_at
    loop
      exit when v_left <= 0;
      continue when v_sale.rem <= 0;
      v_take := least(v_sale.rem, v_left);
      insert into public.payments (sale_id, organization_id, amount_cents, paid_on, note, kind, created_by, group_id)
      values (v_sale.id, v_sale.organization_id, v_take, v_day, v_note, 'payment', auth.uid(), v_group);
      v_ids := v_ids || v_sale.id;
      v_left := v_left - v_take;
    end loop;
  end if;

  perform public.recompute_payments(x) from (select distinct unnest(v_ids) as x) z;
  return jsonb_build_object('group_id', v_group, 'amount_cents', p_amount_cents, 'paid_on', v_day);
end $$;

-- ---------------------------------------------------------------------
-- Reparcelar: junta o saldo de todas as vendas do cliente num parcelamento
-- único (N vezes, todo mês no mesmo dia). Pagamentos já feitos continuam.
-- As parcelas são distribuídas nas vendas, da mais antiga para a mais nova,
-- então a comissão e os relatórios de cada venda não mudam.
-- ---------------------------------------------------------------------
create or replace function public.reschedule_customer(
  p_customer_id  uuid,
  p_installments int,
  p_first_due    date
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c          public.customers;
  v_open       bigint;
  v_base       bigint;
  v_rem        bigint;
  v_i          int := 1;
  v_month_left bigint;
  v_left       bigint;
  v_take       bigint;
  v_num        int;
  v_sale       record;
  v_ids        uuid[] := '{}';
  v_count      int;
begin
  select * into v_c from public.customers where id = p_customer_id;
  perform public.assert_can_manage_customer(v_c);
  if p_installments is null or p_installments < 1 or p_installments > 24 then
    raise exception 'Escolha de 1 a 24 parcelas.' using errcode = '22023';
  end if;
  if p_first_due is null then
    raise exception 'Informe o vencimento da 1ª parcela.' using errcode = '22023';
  end if;

  -- saldo em aberto de cada venda (total − pagamentos)
  select coalesce(sum(greatest(s.total_cents - coalesce(p.paid, 0), 0)), 0) into v_open
  from public.sales s
  left join (select sale_id, sum(amount_cents) as paid from public.payments group by sale_id) p on p.sale_id = s.id
  where s.customer_id = v_c.id and s.deleted_at is null;
  if v_open <= 0 then
    raise exception 'Este cliente não tem saldo em aberto para reparcelar.' using errcode = '22023';
  end if;

  perform set_config('joiaflow.recompute', '1', true);
  -- 1) tira as parcelas em aberto antigas (as parcialmente pagas ficam só com o que foi pago)
  delete from public.installments i using public.sales s
   where s.id = i.sale_id and s.customer_id = v_c.id and s.deleted_at is null and i.paid_at is null and i.paid_cents = 0;
  update public.installments i set amount_cents = i.paid_cents from public.sales s
   where s.id = i.sale_id and s.customer_id = v_c.id and s.deleted_at is null and i.paid_at is null;

  -- 2) monta o novo parcelamento e distribui nas vendas (mais antiga primeiro)
  v_base := v_open / p_installments;
  v_rem  := v_open % p_installments;
  v_month_left := v_base + v_rem;
  for v_sale in
    select s.id, s.organization_id,
           s.total_cents - coalesce((select sum(amount_cents) from public.payments where sale_id = s.id), 0) as open
    from public.sales s
    where s.customer_id = v_c.id and s.deleted_at is null
    order by s.sold_at, s.created_at
  loop
    continue when v_sale.open <= 0;
    v_left := v_sale.open;
    v_ids := v_ids || v_sale.id;
    while v_left > 0 loop
      v_take := least(v_left, v_month_left);
      select coalesce(max(number), 0) + 1 into v_num from public.installments where sale_id = v_sale.id;
      insert into public.installments (sale_id, organization_id, number, due_date, amount_cents)
      values (v_sale.id, v_sale.organization_id, v_num, (p_first_due + make_interval(months => v_i - 1))::date, v_take);
      v_left := v_left - v_take;
      v_month_left := v_month_left - v_take;
      if v_month_left = 0 and v_i < p_installments then
        v_i := v_i + 1;
        v_month_left := v_base;
      end if;
    end loop;
  end loop;
  perform set_config('joiaflow.recompute', '', true);

  -- 3) atualiza a contagem de parcelas das vendas (sem regerar nada)
  perform set_config('joiaflow.via_exchange', '1', true);
  perform set_config('joiaflow.via_save_sale', '1', true);
  perform set_config('joiaflow.internal', '1', true);
  for v_sale in select id from public.sales where id = any(v_ids) loop
    select count(*) into v_count from public.installments where sale_id = v_sale.id;
    update public.sales set installments = least(greatest(v_count, 1), 24) where id = v_sale.id;
  end loop;
  perform set_config('joiaflow.via_exchange', '', true);
  perform set_config('joiaflow.via_save_sale', '', true);
  perform set_config('joiaflow.internal', '', true);

  perform public.recompute_payments(x) from unnest(v_ids) as x;
  return jsonb_build_object('open_cents', v_open, 'installments', p_installments, 'first_due', p_first_due,
                            'installment_cents', v_base, 'first_installment_cents', v_base + v_rem);
end $$;

revoke execute on function public.link_sales_to_customer(uuid, uuid[]) from public, anon;
revoke execute on function public.register_customer_payment(uuid, bigint, date, text) from public, anon;
revoke execute on function public.reschedule_customer(uuid, int, date) from public, anon;
grant execute on function public.link_sales_to_customer(uuid, uuid[]) to authenticated;
grant execute on function public.register_customer_payment(uuid, bigint, date, text) to authenticated;
grant execute on function public.reschedule_customer(uuid, int, date) to authenticated;
