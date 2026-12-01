-- =====================================================================
-- JoiaFlow — Desligar uma venda do cliente (venda ligada por engano)
-- A venda continua igual; apenas deixa de fazer parte da conta do cliente.
-- =====================================================================
create or replace function public.unlink_sale_customer(p_sale_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_sale public.sales; v_c public.customers;
begin
  select * into v_sale from public.sales where id = p_sale_id and deleted_at is null;
  if v_sale.id is null then raise exception 'Venda não encontrada.' using errcode = 'P0002'; end if;
  if v_sale.customer_id is null then return; end if;
  select * into v_c from public.customers where id = v_sale.customer_id;
  perform public.assert_can_manage_customer(v_c);
  perform set_config('joiaflow.internal', '1', true);
  perform set_config('joiaflow.via_save_sale', '1', true);
  update public.sales set customer_id = null where id = v_sale.id;
  perform set_config('joiaflow.internal', '', true);
  perform set_config('joiaflow.via_save_sale', '', true);
end $$;

revoke execute on function public.unlink_sale_customer(uuid) from public, anon;
grant execute on function public.unlink_sale_customer(uuid) to authenticated;
