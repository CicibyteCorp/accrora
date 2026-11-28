-- İnceleme bulguları (DECISIONS K50 güncellemesi). 0000–0012 değiştirilmez; app.reserve_mail aynı imzayla yeniden tanımlanır
-- (yetkiler korunur).
--
-- 1) Genel sınır tür başına ayrı havuzdur: anonim kayıtlar (doğrulama) ve davetler parola sıfırlamanın
--    kapasitesini tüketemez.
-- 2) Alıcı sınırı iki kovadır: kimlik e-postaları (doğrulama + sıfırlama) ve davetler. Başka bir
--    organizasyonun davetleri kişinin kendi sıfırlama/doğrulama kotasını tüketemez; aynı alıcıya giden
--    davetler tüm organizasyonların toplamı üzerinden sınırlı kalır.
--
-- p_limits (10): kimlik alıcısı (saat, gün), davet alıcısı (saat, gün), gönderen (saat, gün),
--                organizasyon (saat, gün), tür başına genel havuz (saat, gün).
CREATE OR REPLACE FUNCTION app.reserve_mail(
  p_kind text, p_recipient_hash text, p_sender text, p_tenant uuid, p_limits integer[]
) RETURNS TABLE (delivery_id uuid, limited_by text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_now timestamptz;
  v_id uuid;
  v_invite boolean := p_kind = 'invitation';
  c record;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('verification', 'password_reset', 'invitation') THEN
    RAISE EXCEPTION 'mail_kind_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_recipient_hash IS NULL OR p_recipient_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'mail_recipient_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_limits IS NULL OR cardinality(p_limits) <> 10 OR array_position(p_limits, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(p_limits) AS x WHERE x < 0) THEN
    RAISE EXCEPTION 'mail_limits_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_sender IS NOT NULL AND p_sender IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF p_tenant IS NOT NULL AND (p_sender IS NULL OR app.member_role(p_tenant) IS NULL) THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('accrora.mail_reserve', 0));
  v_now := clock_timestamp();

  SELECT
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash AND (d.kind = 'invitation') = v_invite
                     AND d.created_at > v_now - interval '1 hour') AS r1,
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash AND (d.kind = 'invitation') = v_invite) AS r24,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender AND d.created_at > v_now - interval '1 hour') AS s1,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender) AS s24,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant AND d.created_at > v_now - interval '1 hour') AS t1,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant) AS t24,
    count(*) FILTER (WHERE d.kind = p_kind AND d.created_at > v_now - interval '1 hour') AS g1,
    count(*) FILTER (WHERE d.kind = p_kind) AS g24
  INTO c
  FROM public.mail_delivery d
  WHERE d.created_at > v_now - interval '24 hours';

  IF NOT v_invite AND (c.r1 >= p_limits[1] OR c.r24 >= p_limits[2]) THEN
    RETURN QUERY SELECT NULL::uuid, 'recipient'::text; RETURN;
  END IF;
  IF v_invite AND (c.r1 >= p_limits[3] OR c.r24 >= p_limits[4]) THEN
    RETURN QUERY SELECT NULL::uuid, 'recipient'::text; RETURN;
  END IF;
  IF p_sender IS NOT NULL AND (c.s1 >= p_limits[5] OR c.s24 >= p_limits[6]) THEN
    RETURN QUERY SELECT NULL::uuid, 'sender'::text; RETURN;
  END IF;
  IF p_tenant IS NOT NULL AND (c.t1 >= p_limits[7] OR c.t24 >= p_limits[8]) THEN
    RETURN QUERY SELECT NULL::uuid, 'organization'::text; RETURN;
  END IF;
  IF c.g1 >= p_limits[9] OR c.g24 >= p_limits[10] THEN
    RETURN QUERY SELECT NULL::uuid, 'global'::text; RETURN;
  END IF;

  INSERT INTO public.mail_delivery (kind, recipient_hash, sender_user_id, tenant_id, status, created_at)
  VALUES (p_kind, p_recipient_hash, p_sender, p_tenant, 'pending', v_now)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, NULL::text;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reserve_mail(text, text, text, uuid, integer[]) TO accrora_app;
