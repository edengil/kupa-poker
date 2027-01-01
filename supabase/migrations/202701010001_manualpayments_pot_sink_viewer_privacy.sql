-- ============================================================================
-- הכרעת עדן 1.1.2027 — פרטיות הקופה בהקרנת הצופה: שורת הכיור
-- ב־manualPayments + שורת potAllocation בתוכנית השמורה.
--
-- 1. manualPayments בתוך manualSettlement מעולם לא עבר סינון בהקרנת
--    הצופה: שורת תשלום הקופה (to = 'קופת חיסכון' — POT_SINK_NAME
--    ב־lib/manualSettlement.js — או עם דגל pot) הגיעה למכשיר של כל
--    שחקן מחובר דרך public_group/public_group_v2, וחשפה מי מימן את
--    הקופה ובאיזה סכום מלא. מעכשיו project_session_for_viewer מסנן
--    את שורות הכיור מתוך הרשימה; תשלומי שחקן־לשחקן נשארים כפי שהם,
--    ומבט הבעלים לא משתנה. התאום ב־JS: manualPaymentsForViewer
--    ב־lib/viewerProjection.js (נצרך ב־sessionForViewer).
-- 2. שורת potAllocation בתוכנית השמורה (payments.plan): רגל הפרשת
--    הורדת־הקופה היא נתון מנהל פנימי. כיום אין נתיב כתיבה שמכניס
--    אותה לתוכנית השמורה — הסינון כאן (וב־projectPaymentsForViewer
--    ב־JS) הוא סגירה הגנתית: אם תגיע לשם, לא תצא לצופה.
--
-- הגופים כאן זהים לגופים הסופיים ב־supabase/schema.sql.
-- יישום על המסד החי הוא צעד שחרור נפרד (עורך ה־SQL בדפדפן), כמו
-- במיגרציית 202612060001.
-- ============================================================================

begin;

-- הקרנת תשלומי ערב לצופה: שורת הקופה יוצאת ממחרוזת התוכנית והסימונים
-- ממופים מחדש לקואורדינטות המוקרנות; potPaid מוסר מהתגובה (באחסון נשמר).
-- גם שורת potAllocation יוצאת (הכרעת עדן 1.1.2027 — סגירה הגנתית זהה
-- ל־JS ב־projectPaymentsForViewer, מיגרציה 202701010001).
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
       or coalesce(elem->>'residual', 'false') = 'true'
       or coalesce(elem->>'potAllocation', 'false') = 'true' then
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

-- הקרנת ערב בודד לצופה: בלי שדות קופה, בלי coupleFills, בלי סימוני
-- הקפאה (frozenActual/frozenReal/frozenAuto/frozenPot/frozenLeg), בלי
-- potUnderfunded (אינדיקציית מימון־החסר של הקופה, הכרעות 6.12.2026 —
-- מיגרציה 202612060001), עם הסרת sid מאירועי הקנייה, ובלי שורת
-- תשלום הקופה בתוך manualPayments (הכרעת עדן 1.1.2027 — מיגרציה
-- 202701010001; הרשימה עצמה נשארת, רק שורת הכיור מסוננת).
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
    -- שורת תשלום הקופה בתוך manualPayments (הכרעת עדן 1.1.2027):
    -- שורה שיעדה כיור הקופה (to = 'קופת חיסכון' — POT_SINK_NAME
    -- ב־lib/manualSettlement.js — או עם דגל pot) חושפת לצופה מי
    -- מימן את הקופה ובאיזה סכום מלא; היא מסוננת כאן בדיוק כמו
    -- ב־JS (manualPaymentsForViewer ב־lib/viewerProjection.js).
    -- תשלומי שחקן־לשחקן נשארים כפי שהם.
    if jsonb_typeof(out->'manualSettlement'->'manualPayments') = 'array' then
      out := jsonb_set(out, '{manualSettlement,manualPayments}', coalesce((
        select jsonb_agg(elem order by ord)
        from jsonb_array_elements(out->'manualSettlement'->'manualPayments') with ordinality as t(elem, ord)
        where not (coalesce(elem->>'to', '') = 'קופת חיסכון'
                   or coalesce(elem->>'pot', 'false') = 'true')
      ), '[]'::jsonb), true);
    end if;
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

commit;
