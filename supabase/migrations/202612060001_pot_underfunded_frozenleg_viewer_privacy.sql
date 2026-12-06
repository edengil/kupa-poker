-- ============================================================================
-- הכרעות עדן 6.12.2026 — פרטיות הקופה בהקרנת הצופה: potUnderfunded + frozenLeg.
--
-- 1. potUnderfunded (אינדיקציית מימון־החסר של הקופה, {funded, planned})
--    מצטרף לרשימת־ההסרה האחת (lib/viewerProjection.js): מוסר משורש הערב,
--    מ־manualSettlement, מה־payments (כמו potPaid) ומענף ה־live של
--    public_group. כאן מוגדרות מחדש שתי פונקציות ההקרנה + public_group
--    (כדי שמצב־השרשרת הסופי יישאר זהה ל־schema.sql, שומרי wave3/wave4).
--    הצופה לא רואה לא את האינדיקציה ולא את המספרים — בשום שכבה.
-- 2. frozenLeg (הכרעת 13:07 — הרגל שהוצגה ברגע ההקפאה, נכתבת
--    ב־withFrozenPot לתוך manualSettlement) חסרה עד היום מרשימת ההסרה
--    ודלפה לצופה; מצטרפת לרשימת־ההסרה של manualSettlement, כמו שאר
--    שדות ההקפאה (frozenActual/frozenReal/frozenAuto/frozenPot).
--
-- הגופים כאן זהים לגופים הסופיים ב־supabase/schema.sql.
-- קובץ בלבד בגל הזה — לא הוחל על המסד החי (ההרצה היא צעד שחרור נפרד
-- של המתאם, אחרי אישור הבודקים).
-- ============================================================================

begin;

-- הקרנת תשלומי ערב לצופה: potUnderfunded מוסר מה־payments כמו potPaid.
create or replace function public.project_payments_for_viewer(p_payments jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  plan_txt text;
  plan_arr jsonb;
  elem jsonb;
  i integer;
  kept jsonb := '[]'::jsonb;
  idx_map jsonb := '{}'::jsonb;
  has_pot boolean := false;
  out_payments jsonb;
  new_paid jsonb := '{}'::jsonb;
  new_received jsonb := '{}'::jsonb;
  new_conf jsonb := '[]'::jsonb;
  kv record;
  ev jsonb;
  new_idx text;
begin
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' then
    return p_payments;
  end if;
  out_payments := p_payments - 'potPaid' - 'potUnderfunded';
  plan_txt := p_payments->>'plan';
  if plan_txt is null then
    return out_payments;
  end if;
  begin
    plan_arr := plan_txt::jsonb;
  exception when others then
    return out_payments;
  end;
  if jsonb_typeof(plan_arr) <> 'array' then
    return out_payments;
  end if;

  for i in 0 .. jsonb_array_length(plan_arr) - 1 loop
    elem := plan_arr->i;
    if coalesce(elem->>'pot', 'false') = 'true'
       or coalesce(elem->>'residual', 'false') = 'true' then
      has_pot := true;
    else
      idx_map := jsonb_set(idx_map, array[i::text], to_jsonb(jsonb_array_length(kept)), true);
      kept := kept || jsonb_build_array(elem);
    end if;
  end loop;

  if not has_pot then
    return out_payments;
  end if;

  for kv in select key, value from jsonb_each(coalesce(p_payments->'paid', '{}'::jsonb)) loop
    if kv.value = 'true'::jsonb and idx_map ? kv.key then
      new_paid := jsonb_set(new_paid, array[idx_map->>kv.key], 'true'::jsonb, true);
    end if;
  end loop;
  for kv in select key, value from jsonb_each(coalesce(p_payments->'received', '{}'::jsonb)) loop
    if kv.value = 'true'::jsonb and idx_map ? kv.key then
      new_received := jsonb_set(new_received, array[idx_map->>kv.key], 'true'::jsonb, true);
    end if;
  end loop;
  for ev in select value from jsonb_array_elements(coalesce(p_payments->'confirmations', '[]'::jsonb)) loop
    if jsonb_typeof(ev) <> 'object' then
      continue;
    end if;
    if coalesce(ev->>'pot', 'false') = 'true' then
      continue;
    end if;
    new_idx := idx_map->>(ev->>'index');
    if new_idx is null then
      continue;
    end if;
    new_conf := new_conf || jsonb_build_array(jsonb_set(ev, '{index}', to_jsonb(new_idx::integer), true));
  end loop;

  return jsonb_build_object(
    'plan', to_jsonb(kept::text),
    'paid', new_paid,
    'received', new_received,
    'confirmations', new_conf
  );
end;
$$;

revoke all on function public.project_payments_for_viewer(jsonb) from public, anon, authenticated, service_role;

-- הקרנת ערב בודד לצופה: potUnderfunded יוצא מהשורש, ו־frozenLeg +
-- potUnderfunded יוצאים מ־manualSettlement.
create or replace function public.project_session_for_viewer(p_sess jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  out jsonb;
begin
  if p_sess is null or jsonb_typeof(p_sess) <> 'object' then
    return p_sess;
  end if;
  out := p_sess - 'savingsPot' - 'savingsPotActual' - 'coupleFills' - 'potUnderfunded';
  if out ? 'manualSettlement' and jsonb_typeof(out->'manualSettlement') = 'object' then
    out := jsonb_set(out, '{manualSettlement}', (out->'manualSettlement') - 'frozenActual' - 'frozenReal' - 'frozenAuto' - 'frozenPot' - 'frozenLeg' - 'potUnderfunded', true);
  end if;
  -- שער כלל 3 (25.11.2026): ערב בלי settlementApprovedAt — הצופה לא מקבל
  -- את תוכנית החלוקה בכלל. (קובץ בלבד — לא הוחל על המסד החי בגל הזה.)
  if not (out ? 'settlementApprovedAt') then
    out := out - 'payments';
  elsif out ? 'payments' then
    out := jsonb_set(out, '{payments}', public.project_payments_for_viewer(out->'payments'), true);
  end if;
  if out ? 'entries' and jsonb_typeof(out->'entries') = 'array' then
    out := jsonb_set(out, '{entries}', public.strip_buyin_event_sids(out->'entries'), true);
  end if;
  return out;
end;
$$;

revoke all on function public.project_session_for_viewer(jsonb) from public, anon, authenticated, service_role;

-- ענף ה־live של public_group: potUnderfunded מוסר מה־live כמו potPaid
-- (אותו גוף בדיוק כמו ב־schema.sql — נדרש כדי שמצב־השרשרת הסופי של
-- public_group יישאר זהה לסכמה המאוחדת, שומר הסחף wave3/wave4).
create or replace function public.public_group(p_slug text)
returns table (id uuid, name text, data jsonb, live jsonb, updated_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select g.id, g.name,
    case when g.config->'shareHistory' = 'false'::jsonb then
      jsonb_build_object(
        'sessions', coalesce((
          select jsonb_agg(ps)
          from (
            select public.project_session_for_viewer(elem) as ps
            from jsonb_array_elements(coalesce(g.data->'sessions', '[]'::jsonb)) elem
            order by coalesce((elem->>'endedAt')::numeric, 0) desc,
                     coalesce(elem->>'iso', '') desc
            limit 1
          ) last_sess
        ), '[]'::jsonb),
        'yearly', '[]'::jsonb,
        'monthly', '[]'::jsonb,
        'roster', '[]'::jsonb,
        'aliases', coalesce(g.data->'aliases', '{}'::jsonb),
        'plan', g.data->'plan'
      )
    else
      (g.data - 'savingsPot' - 'savingsWithdrawals')
        || jsonb_build_object('sessions',
             coalesce(
               (select jsonb_agg(public.project_session_for_viewer(elem) order by ord)
                  from jsonb_array_elements(coalesce(g.data->'sessions', '[]'::jsonb))
                         with ordinality as t(elem, ord)),
               '[]'::jsonb))
    end,
    case when g.live is null then null
         else
           case when jsonb_typeof(g.live->'players') = 'array' then
             jsonb_set(
               g.live - 'savingsPot' - 'savingsPotActual' - 'savingsWithdrawals'
                      - 'potDraft' - 'frozenActual' - 'potPaid' - 'potUnderfunded' - 'coupleFills'
                      - 'applied',
               '{players}',
               public.strip_buyin_event_sids(g.live->'players'),
               true)
           else g.live - 'savingsPot' - 'savingsPotActual' - 'savingsWithdrawals'
                      - 'potDraft' - 'frozenActual' - 'potPaid' - 'potUnderfunded' - 'coupleFills'
                      - 'applied' end
         end,
    g.updated_at
  from public.groups g where g.slug = p_slug limit 1;
$$;

revoke all on function public.public_group(text) from public, anon;
grant execute on function public.public_group(text) to authenticated;

commit;
