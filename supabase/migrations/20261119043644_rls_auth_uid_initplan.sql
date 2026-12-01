-- Wrap auth.uid() in a scalar subquery so Postgres evaluates it once per
-- statement (initplan) instead of once per row. Semantics are unchanged.
-- https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select

alter policy profiles_select on public.profiles using (id = (select auth.uid()));
alter policy profiles_insert on public.profiles with check (id = (select auth.uid()));
alter policy profiles_update on public.profiles using (id = (select auth.uid())) with check (id = (select auth.uid()));
alter policy profiles_delete on public.profiles using (id = (select auth.uid()));

alter policy receipts_select on public.receipts using (user_id = (select auth.uid()));
alter policy receipts_insert on public.receipts with check (user_id = (select auth.uid()));
alter policy receipts_update on public.receipts using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy receipts_delete on public.receipts using (user_id = (select auth.uid()));

alter policy purchases_select on public.purchases using (user_id = (select auth.uid()));
alter policy purchases_insert on public.purchases with check (user_id = (select auth.uid()));
alter policy purchases_update on public.purchases using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy purchases_delete on public.purchases using (user_id = (select auth.uid()));

alter policy purchase_items_select on public.purchase_items using (user_id = (select auth.uid()));
alter policy purchase_items_insert on public.purchase_items with check (user_id = (select auth.uid()));
alter policy purchase_items_update on public.purchase_items using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy purchase_items_delete on public.purchase_items using (user_id = (select auth.uid()));

alter policy inventory_items_select on public.inventory_items using (user_id = (select auth.uid()));
alter policy inventory_items_insert on public.inventory_items with check (user_id = (select auth.uid()));
alter policy inventory_items_update on public.inventory_items using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy inventory_items_delete on public.inventory_items using (user_id = (select auth.uid()));

alter policy usage_logs_select on public.usage_logs using (user_id = (select auth.uid()));
alter policy usage_logs_insert on public.usage_logs with check (user_id = (select auth.uid()));
alter policy usage_logs_update on public.usage_logs using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy usage_logs_delete on public.usage_logs using (user_id = (select auth.uid()));

alter policy recipes_select on public.recipes using (user_id = (select auth.uid()));
alter policy recipes_insert on public.recipes with check (user_id = (select auth.uid()));
alter policy recipes_update on public.recipes using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy recipes_delete on public.recipes using (user_id = (select auth.uid()));

alter policy notification_subscriptions_select on public.notification_subscriptions using (user_id = (select auth.uid()));
alter policy notification_subscriptions_insert on public.notification_subscriptions with check (user_id = (select auth.uid()));
alter policy notification_subscriptions_update on public.notification_subscriptions using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy notification_subscriptions_delete on public.notification_subscriptions using (user_id = (select auth.uid()));

alter policy user_settings_select on public.user_settings using (user_id = (select auth.uid()));
alter policy user_settings_insert on public.user_settings with check (user_id = (select auth.uid()));
alter policy user_settings_update on public.user_settings using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy user_settings_delete on public.user_settings using (user_id = (select auth.uid()));

alter policy notifications_select on public.notifications using (user_id = (select auth.uid()));
alter policy notifications_update on public.notifications using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
