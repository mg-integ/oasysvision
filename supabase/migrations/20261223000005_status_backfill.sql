-- POs made before the new statuses: "closed" used to mean fully received. Recompute them with the new rules
-- (Shipped when anything arrived). A separate migration because new enum values can't be used in the
-- transaction that adds them.
do $$
declare r record;
begin
  for r in select id from public.brand_pos where status in ('closed', 'partially_shipped') loop
    perform public.ov_refresh_brand_po_status(r.id);
  end loop;
end $$;
