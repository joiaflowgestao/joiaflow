-- =====================================================================
-- JoiaFlow — Mensagem do WhatsApp personalizável por usuário
-- Texto de abertura e de encerramento; o parcelamento entra no meio.
-- Aceita {nome} (primeiro nome do cliente) e {vendedora}.
-- =====================================================================
alter table public.profiles
  add column if not exists whatsapp_intro text check (whatsapp_intro is null or char_length(whatsapp_intro) <= 1000),
  add column if not exists whatsapp_outro text check (whatsapp_outro is null or char_length(whatsapp_outro) <= 500);
