-- Davet önizlemesi (DECISIONS K151): kabul sayfası, belirtecin özetiyle (ham belirteç veritabanına gelmez) davetin durumunu
-- ve yalnız bekleyen, süresi dolmamış davette şirket adını, davet edenin adını, rolü, son geçerlilik zamanını ve görünür
-- logonun kaydını okur.
-- Oturumsuz da çağrılır (kiracı bağlamı yok): SECURITY DEFINER, search_path sabit, yalnız okuma. Şema değişmez (yalnız
-- işlev); 0000–0027 değiştirilmez.
CREATE FUNCTION app.invitation_preview(p_token_hash text)
RETURNS TABLE (
  status text, tenant_id uuid, email text, organization_name text, inviter_name text, role text,
  logo_storage_key text, logo_content_type text, logo_sha256 text, expires_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  WITH inv AS (
    SELECT i.*, CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted'
                     WHEN i.revoked_at IS NOT NULL THEN 'revoked'
                     WHEN i.expires_at <= now() THEN 'expired'
                     ELSE 'pending' END AS st
      FROM public.invitation i WHERE i.token_hash = p_token_hash
  )
  SELECT inv.st, inv.tenant_id, inv.email,
         CASE WHEN inv.st = 'pending' THEN o.display_name END,
         CASE WHEN inv.st = 'pending' THEN u.name END,
         CASE WHEN inv.st = 'pending' THEN inv.role END,
         CASE WHEN inv.st = 'pending' THEN l.storage_key END,
         CASE WHEN inv.st = 'pending' THEN l.content_type END,
         CASE WHEN inv.st = 'pending' THEN l.sha256 END,
         CASE WHEN inv.st = 'pending' THEN inv.expires_at END
    FROM inv
    JOIN public.organization o ON o.id = inv.tenant_id
    JOIN public.auth_user u ON u.id = inv.invited_by
    LEFT JOIN public.organization_logo l ON l.tenant_id = inv.tenant_id AND l.removed_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.invitation_preview(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invitation_preview(text) TO accrora_app;
