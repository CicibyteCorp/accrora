-- Destek ve geri bildirim (DECISIONS K116–K120). 0000–0020 değiştirilmez. Yeni tablolar `app` şemasında (Drizzle
-- şemasının dışında, 0017 ve 0020 gibi elle yazılmış); uygulama rolünün tablolara hiçbir yetkisi yoktur, yalnız
-- aşağıdaki SECURITY DEFINER fonksiyonları çağrılır.
--
-- Kullanıcı fonksiyonları (app.support_*) oturumdaki kullanıcıyı app.current_user_id()'den okur ve yalnız onun
-- taleplerine dokunur; başkasının talep kimliği "support_not_found" verir (varlık sızmaz). İç notlar (internal) bu
-- fonksiyonların hiçbirinden dönmez. Platform fonksiyonları (app.platform_support_*) 0020'deki app.platform_gate ile
-- oturumu (doğrulanmış e-posta + ikinci adım kanıtı) denetler ve erişimi aynı işlemde app.platform_audit_log'a yazar;
-- yönetici listesi (ACCRORA_PLATFORM_ADMIN_IDS, hesap kimlikleri; K113) API'dedir.
--
-- Silme yok: talep silinemez, kimlik alanları değişmez; mesaj, olay ve ek satırları yalnız eklenir (tablo sahibine
-- karşı da). Durum değişiklikleri app.support_event'e yazılır. Talep, defter/tutar/belge içeriği taşımaz: otomatik
-- bağlam yalnız sayfa yolu, uygulama sürümü, dil ve tarayıcı adıdır (CHECK).

-- ------------------------------------------------------------------ e-posta: "support" türü ve havuzu (K50 genişler)
ALTER TABLE public.mail_delivery DROP CONSTRAINT mail_delivery_kind_check;
--> statement-breakpoint
ALTER TABLE public.mail_delivery ADD CONSTRAINT mail_delivery_kind_check CHECK (kind in ('verification', 'password_reset', 'invitation', 'support'));
--> statement-breakpoint

-- p_limits (12): kimlik alıcısı (saat, gün), davet alıcısı (saat, gün), gönderen (saat, gün), organizasyon (saat, gün),
-- tür başına genel havuz (saat, gün), destek alıcısı (saat, gün). Alıcı kovaları üç ayrı küme: kimlik (doğrulama +
-- sıfırlama), davet, destek — destek bildirimleri kişinin kimlik e-postası kotasını tüketemez.
CREATE OR REPLACE FUNCTION app.reserve_mail(
  p_kind text, p_recipient_hash text, p_sender text, p_tenant uuid, p_limits integer[]
) RETURNS TABLE (delivery_id uuid, limited_by text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_now timestamptz;
  v_id uuid;
  v_bucket text;
  c record;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('verification', 'password_reset', 'invitation', 'support') THEN
    RAISE EXCEPTION 'mail_kind_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_recipient_hash IS NULL OR p_recipient_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'mail_recipient_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_limits IS NULL OR cardinality(p_limits) <> 12 OR array_position(p_limits, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(p_limits) AS x WHERE x < 0) THEN
    RAISE EXCEPTION 'mail_limits_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_sender IS NOT NULL AND p_sender IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF p_tenant IS NOT NULL AND (p_sender IS NULL OR app.member_role(p_tenant) IS NULL) THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;
  v_bucket := CASE p_kind WHEN 'invitation' THEN 'invitation' WHEN 'support' THEN 'support' ELSE 'identity' END;

  PERFORM pg_advisory_xact_lock(hashtextextended('accrora.mail_reserve', 0));
  v_now := clock_timestamp();

  SELECT
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash
                     AND (CASE d.kind WHEN 'invitation' THEN 'invitation' WHEN 'support' THEN 'support' ELSE 'identity' END) = v_bucket
                     AND d.created_at > v_now - interval '1 hour') AS r1,
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash
                     AND (CASE d.kind WHEN 'invitation' THEN 'invitation' WHEN 'support' THEN 'support' ELSE 'identity' END) = v_bucket) AS r24,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender AND d.created_at > v_now - interval '1 hour') AS s1,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender) AS s24,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant AND d.created_at > v_now - interval '1 hour') AS t1,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant) AS t24,
    count(*) FILTER (WHERE d.kind = p_kind AND d.created_at > v_now - interval '1 hour') AS g1,
    count(*) FILTER (WHERE d.kind = p_kind) AS g24
  INTO c
  FROM public.mail_delivery d
  WHERE d.created_at > v_now - interval '24 hours';

  IF v_bucket = 'identity' AND (c.r1 >= p_limits[1] OR c.r24 >= p_limits[2]) THEN
    RETURN QUERY SELECT NULL::uuid, 'recipient'::text; RETURN;
  END IF;
  IF v_bucket = 'invitation' AND (c.r1 >= p_limits[3] OR c.r24 >= p_limits[4]) THEN
    RETURN QUERY SELECT NULL::uuid, 'recipient'::text; RETURN;
  END IF;
  IF v_bucket = 'support' AND (c.r1 >= p_limits[11] OR c.r24 >= p_limits[12]) THEN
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

-- ------------------------------------------------------------------ tablolar
-- Otomatik bağlam: yalnız bu dört anahtar, hepsi metin ve sınırlı (defter verisi, tutar, belge içeriği giremez).
CREATE FUNCTION app.support_context_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_typeof(p) = 'object'
     AND (p - ARRAY['path', 'locale', 'appVersion', 'userAgent']) = '{}'::jsonb
     AND (NOT p ? 'path' OR (jsonb_typeof(p->'path') = 'string' AND length(p->>'path') <= 300 AND p->>'path' ~ '^/(tr|en)(/[A-Za-z0-9_~.-]*)*$'))
     AND (NOT p ? 'locale' OR (jsonb_typeof(p->'locale') = 'string' AND p->>'locale' IN ('tr', 'en')))
     AND (NOT p ? 'appVersion' OR (jsonb_typeof(p->'appVersion') = 'string' AND p->>'appVersion' ~ '^[0-9A-Za-z.+_-]{1,64}$'))
     AND (NOT p ? 'userAgent' OR (jsonb_typeof(p->'userAgent') = 'string' AND length(p->>'userAgent') <= 500))
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_transition_ok(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE p_from
    WHEN 'new' THEN p_to IN ('in_review', 'waiting_for_user', 'planned', 'resolved', 'closed')
    WHEN 'in_review' THEN p_to IN ('waiting_for_user', 'planned', 'resolved', 'closed')
    WHEN 'waiting_for_user' THEN p_to IN ('in_review', 'planned', 'resolved', 'closed')
    WHEN 'planned' THEN p_to IN ('in_review', 'waiting_for_user', 'resolved', 'closed')
    WHEN 'resolved' THEN p_to IN ('in_review', 'closed')
    WHEN 'closed' THEN p_to IN ('in_review')
    ELSE false END
$$;
--> statement-breakpoint

CREATE TABLE app.support_ticket (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  tenant_id uuid REFERENCES public.organization(id) ON DELETE RESTRICT,
  type text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'new',
  ref text,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Son hareket (iki taraf); kuyruk sıralaması.
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Kullanıcının görmesi gereken son destek hareketi (açık yanıt veya durum değişikliği; iç not değil).
  user_activity_at timestamptz,
  -- Destek ekibinin son hareketi, iç notlar dahil; YALNIZ yönetici kuyruğu ve ayrıntısında kullanılır. Kullanıcıya giden
  -- hiçbir alan (updated_at, sıra, okunmamış) durumsuz iç notla değişmez.
  staff_activity_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  user_read_at timestamptz,
  CONSTRAINT support_ticket_type_check CHECK (type IN ('bug', 'warning', 'correction', 'request', 'suggestion', 'question')),
  CONSTRAINT support_ticket_status_check CHECK (status IN ('new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed')),
  CONSTRAINT support_ticket_title_check CHECK (length(title) BETWEEN 1 AND 200 AND title !~ '[\x01-\x1f\x7f]'),
  CONSTRAINT support_ticket_ref_check CHECK (ref IS NULL OR (type = 'correction' AND ref ~ '^rule:[a-z0-9]([a-z0-9_.-]{0,62}[a-z0-9])?$' AND ref !~ '\.\.')),
  CONSTRAINT support_ticket_context_check CHECK (app.support_context_ok(context))
);
--> statement-breakpoint
CREATE INDEX support_ticket_user_idx ON app.support_ticket (user_id, updated_at);
--> statement-breakpoint
CREATE INDEX support_ticket_queue_idx ON app.support_ticket (status, type, updated_at);
--> statement-breakpoint

CREATE TABLE app.support_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ticket_id uuid NOT NULL REFERENCES app.support_ticket(id) ON DELETE RESTRICT,
  author_kind text NOT NULL,
  author_user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  -- İç not: yalnız destek ekibi yazar, kullanıcı fonksiyonlarından hiç dönmez.
  internal boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT support_message_author_check CHECK (author_kind IN ('user', 'support')),
  CONSTRAINT support_message_internal_check CHECK (NOT internal OR author_kind = 'support'),
  CONSTRAINT support_message_body_check CHECK (length(body) BETWEEN 1 AND 10000 AND body !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]')
);
--> statement-breakpoint
CREATE INDEX support_message_ticket_idx ON app.support_message (ticket_id, seq);
--> statement-breakpoint

CREATE TABLE app.support_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES app.support_ticket(id) ON DELETE RESTRICT,
  actor_kind text NOT NULL,
  actor_user_id text NOT NULL,
  kind text NOT NULL,
  from_status text,
  to_status text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT support_event_actor_check CHECK (actor_kind IN ('user', 'support')),
  CONSTRAINT support_event_kind_check CHECK (kind IN ('status_changed', 'attachment_quarantined')),
  CONSTRAINT support_event_status_check CHECK (kind <> 'status_changed' OR (from_status IS NOT NULL AND to_status IS NOT NULL AND from_status <> to_status))
);
--> statement-breakpoint
CREATE INDEX support_event_ticket_idx ON app.support_event (ticket_id, id);
--> statement-breakpoint

CREATE TABLE app.support_attachment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES app.support_ticket(id) ON DELETE RESTRICT,
  uploaded_by text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  storage_key text NOT NULL UNIQUE,
  display_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT support_attachment_type_check CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  CONSTRAINT support_attachment_size_check CHECK (size_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT support_attachment_sha_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT support_attachment_name_check CHECK (length(display_name) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE INDEX support_attachment_ticket_idx ON app.support_attachment (ticket_id, created_at);
--> statement-breakpoint

-- Yalnız eklenir (tablo sahibine karşı da): mesaj, olay, ek. Talep silinemez/boşaltılamaz; kimlik alanları değişmez.
CREATE TRIGGER support_message_append_only BEFORE UPDATE OR DELETE ON app.support_message
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_message_no_truncate BEFORE TRUNCATE ON app.support_message
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_event_append_only BEFORE UPDATE OR DELETE ON app.support_event
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_event_no_truncate BEFORE TRUNCATE ON app.support_event
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_attachment_append_only BEFORE UPDATE OR DELETE ON app.support_attachment
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_attachment_no_truncate BEFORE TRUNCATE ON app.support_attachment
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_ticket_no_delete BEFORE DELETE ON app.support_ticket
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER support_ticket_no_truncate BEFORE TRUNCATE ON app.support_ticket
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint

CREATE FUNCTION app.support_ticket_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.number IS DISTINCT FROM OLD.number OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.type IS DISTINCT FROM OLD.type OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.ref IS DISTINCT FROM OLD.ref OR NEW.context IS DISTINCT FROM OLD.context OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'support_ticket_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER support_ticket_identity BEFORE UPDATE ON app.support_ticket
FOR EACH ROW EXECUTE FUNCTION app.support_ticket_identity();
--> statement-breakpoint

ALTER TABLE app.support_ticket ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.support_message ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.support_event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.support_attachment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.support_ticket, app.support_message, app.support_event, app.support_attachment FROM PUBLIC;
--> statement-breakpoint

-- ------------------------------------------------------------------ kullanıcı fonksiyonları
CREATE FUNCTION app.support_me() RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_user;
END;
$$;
--> statement-breakpoint

-- Kullanıcının gördüğü talep özeti (liste ve oluşturma yanıtı).
CREATE FUNCTION app.support_summary_json(t app.support_ticket) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'number', t.number, 'type', t.type, 'title', t.title, 'status', t.status, 'ref', t.ref,
    'organization_id', t.tenant_id, 'created_at', t.created_at, 'updated_at', t.updated_at,
    'unread', t.user_activity_at IS NOT NULL AND (t.user_read_at IS NULL OR t.user_activity_at > t.user_read_at))
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_create_ticket(p_type text, p_title text, p_body text, p_tenant uuid, p_ref text, p_context jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v_tenant uuid := p_tenant;
  v_ticket app.support_ticket;
BEGIN
  -- Organizasyon yalnız kullanıcı üyesiyse kaydedilir (üye değilse sessizce düşer; varlık sızmaz).
  IF v_tenant IS NOT NULL AND app.member_role(v_tenant) IS NULL THEN
    v_tenant := NULL;
  END IF;
  INSERT INTO app.support_ticket (user_id, tenant_id, type, title, ref, context)
  VALUES (v_user, v_tenant, p_type, p_title, p_ref, coalesce(p_context, '{}'::jsonb))
  RETURNING * INTO v_ticket;
  INSERT INTO app.support_message (ticket_id, author_kind, author_user_id, internal, body)
  VALUES (v_ticket.id, 'user', v_user, false, p_body);
  RETURN app.support_summary_json(v_ticket);
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_list_tickets() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(app.support_summary_json(t) ORDER BY t.updated_at DESC, t.number DESC), '[]'::jsonb)
            FROM app.support_ticket t WHERE t.user_id = v_user);
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_unread_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
BEGIN
  RETURN (SELECT count(*)::integer FROM app.support_ticket t
           WHERE t.user_id = v_user AND t.user_activity_at IS NOT NULL
             AND (t.user_read_at IS NULL OR t.user_activity_at > t.user_read_at));
END;
$$;
--> statement-breakpoint

-- Kullanıcının kendi talebi: özet + bağlam + açık mesajlar (iç not YOK) + ekler + durum olayları.
CREATE FUNCTION app.support_get_ticket(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v_ticket app.support_ticket;
BEGIN
  SELECT * INTO v_ticket FROM app.support_ticket WHERE id = p_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  RETURN app.support_summary_json(v_ticket) || jsonb_build_object(
    'context', v_ticket.context,
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author_kind, 'body', m.body, 'created_at', m.created_at) ORDER BY m.seq), '[]'::jsonb)
                   FROM app.support_message m WHERE m.ticket_id = p_id AND m.internal IS FALSE),
    'attachments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.display_name, 'content_type', a.content_type, 'size', a.size_bytes, 'created_at', a.created_at) ORDER BY a.created_at, a.id), '[]'::jsonb)
                      FROM app.support_attachment a WHERE a.ticket_id = p_id),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', e.from_status, 'to', e.to_status, 'by', e.actor_kind, 'created_at', e.created_at) ORDER BY e.id), '[]'::jsonb)
                 FROM app.support_event e WHERE e.ticket_id = p_id AND e.kind = 'status_changed'));
END;
$$;
--> statement-breakpoint

-- Kullanıcı yanıtı: talep satırı kilitlenir (eşzamanlı yanıt ve durum değişikliği sıraya girer). Yanıt bekleyen veya
-- çözülmüş talep incelemeye döner; kapalı talep yanıt almaz.
CREATE FUNCTION app.support_reply(p_id uuid, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v_ticket app.support_ticket;
  v_next text;
  v_message uuid;
BEGIN
  SELECT * INTO v_ticket FROM app.support_ticket WHERE id = p_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_ticket.status = 'closed' THEN
    RAISE EXCEPTION 'support_ticket_closed' USING ERRCODE = 'P0001';
  END IF;
  v_next := CASE WHEN v_ticket.status IN ('waiting_for_user', 'resolved') THEN 'in_review' ELSE v_ticket.status END;
  INSERT INTO app.support_message (ticket_id, author_kind, author_user_id, internal, body)
  VALUES (p_id, 'user', v_user, false, p_body) RETURNING id INTO v_message;
  IF v_next <> v_ticket.status THEN
    INSERT INTO app.support_event (ticket_id, actor_kind, actor_user_id, kind, from_status, to_status)
    VALUES (p_id, 'user', v_user, 'status_changed', v_ticket.status, v_next);
  END IF;
  UPDATE app.support_ticket SET status = v_next, updated_at = clock_timestamp() WHERE id = p_id;
  RETURN jsonb_build_object('id', v_message, 'status', v_next, 'number', v_ticket.number);
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_mark_read(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
BEGIN
  UPDATE app.support_ticket SET user_read_at = clock_timestamp() WHERE id = p_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
--> statement-breakpoint

-- Yüklemeden önce (gövde okunmadan ve dosya yazılmadan): talep kullanıcının mı, kapalı değil mi.
CREATE FUNCTION app.support_upload_check(p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v_status text;
BEGIN
  SELECT status INTO v_status FROM app.support_ticket WHERE id = p_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_status = 'closed' THEN
    RAISE EXCEPTION 'support_ticket_closed' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
--> statement-breakpoint

-- Ek kaydı: talep kilitlenerek sayı ve toplam boyut sınırı (uygulama sınırı yalnız daraltabilir: en çok 10 dosya, 25 MiB).
CREATE FUNCTION app.support_add_attachment(p_id uuid, p_key text, p_name text, p_type text, p_size integer, p_sha256 text,
  p_max_count integer, p_max_bytes bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v_status text;
  v_count integer;
  v_bytes bigint;
  v_row app.support_attachment;
BEGIN
  SELECT status INTO v_status FROM app.support_ticket WHERE id = p_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_status = 'closed' THEN
    RAISE EXCEPTION 'support_ticket_closed' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*)::integer, coalesce(sum(size_bytes), 0) INTO v_count, v_bytes FROM app.support_attachment WHERE ticket_id = p_id;
  IF v_count >= least(coalesce(p_max_count, 10), 10) OR v_bytes + p_size > least(coalesce(p_max_bytes, 26214400), 26214400) THEN
    RAISE EXCEPTION 'support_attachment_limit' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.support_attachment (ticket_id, uploaded_by, storage_key, display_name, content_type, size_bytes, sha256)
  VALUES (p_id, v_user, p_key, p_name, p_type, p_size, p_sha256) RETURNING * INTO v_row;
  UPDATE app.support_ticket SET updated_at = clock_timestamp() WHERE id = p_id;
  RETURN jsonb_build_object('id', v_row.id, 'name', v_row.display_name, 'content_type', v_row.content_type, 'size', v_row.size_bytes, 'created_at', v_row.created_at);
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.support_get_attachment(p_id uuid, p_attachment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
  v jsonb;
BEGIN
  SELECT jsonb_build_object('storage_key', a.storage_key, 'name', a.display_name, 'content_type', a.content_type, 'sha256', a.sha256)
    INTO v
    FROM app.support_attachment a JOIN app.support_ticket t ON t.id = a.ticket_id
   WHERE a.id = p_attachment AND a.ticket_id = p_id AND t.user_id = v_user;
  IF v IS NULL THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END;
$$;
--> statement-breakpoint

-- Zararlı bulunan yükleme: dosya karantinada (API), olay kaydı burada (yalnız destek ekibi görür).
CREATE FUNCTION app.support_record_quarantine(p_id uuid, p_sha256 text, p_size integer, p_signature text, p_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.support_me();
BEGIN
  PERFORM 1 FROM app.support_ticket WHERE id = p_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.support_event (ticket_id, actor_kind, actor_user_id, kind, metadata)
  VALUES (p_id, 'user', v_user, 'attachment_quarantined',
    jsonb_build_object('sha256', p_sha256, 'size', p_size, 'signature', left(p_signature, 200), 'quarantineKey', p_key));
END;
$$;
--> statement-breakpoint

-- ------------------------------------------------------------------ platform (destek ekibi) fonksiyonları
CREATE FUNCTION app.platform_support_list(p_session_id text, p_ip inet, p_user_agent text, p_type text, p_status text, p_limit integer, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_total bigint;
  v_items jsonb;
BEGIN
  PERFORM app.platform_check_page(NULL, p_limit, p_offset);
  IF (p_type IS NOT NULL AND p_type NOT IN ('bug', 'warning', 'correction', 'request', 'suggestion', 'question'))
     OR (p_status IS NOT NULL AND p_status NOT IN ('new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed')) THEN
    RAISE EXCEPTION 'platform_page_invalid' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.platform_gate(p_session_id, 'platform.support.list',
    jsonb_build_object('type', p_type, 'status', p_status, 'limit', p_limit, 'offset', p_offset), p_ip, p_user_agent);
  SELECT count(*) INTO v_total FROM app.support_ticket t
   WHERE (p_type IS NULL OR t.type = p_type) AND (p_status IS NULL OR t.status = p_status);
  SELECT coalesce(jsonb_agg(r.j ORDER BY r.updated_at DESC, r.number DESC), '[]'::jsonb) INTO v_items
    FROM (
      SELECT greatest(t.updated_at, t.staff_activity_at) AS updated_at, t.number, jsonb_build_object(
               'id', t.id, 'number', t.number, 'type', t.type, 'title', t.title, 'status', t.status, 'ref', t.ref,
               'created_at', t.created_at, 'updated_at', greatest(t.updated_at, t.staff_activity_at),
               'user_name', u.name, 'user_email', u.email, 'organization_name', o.display_name,
               -- "Yanıt bizde": yalnız açık talepte (çözülmüş/kapalıda yok; kullanıcı yanıtı talebi yeniden açar).
               'awaiting_support', CASE WHEN t.status IN ('resolved', 'closed') THEN false
                                   ELSE coalesce((SELECT m.author_kind = 'user' FROM app.support_message m
                                     WHERE m.ticket_id = t.id AND m.internal IS FALSE ORDER BY m.seq DESC LIMIT 1), false) END) AS j
        FROM app.support_ticket t
        JOIN public.auth_user u ON u.id = t.user_id
        LEFT JOIN public.organization o ON o.id = t.tenant_id
       WHERE (p_type IS NULL OR t.type = p_type) AND (p_status IS NULL OR t.status = p_status)
       ORDER BY greatest(t.updated_at, t.staff_activity_at) DESC, t.number DESC
       LIMIT p_limit OFFSET p_offset
    ) r;
  RETURN jsonb_build_object('total', v_total, 'items', v_items);
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_support_detail(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'number', t.number, 'type', t.type, 'title', t.title, 'status', t.status, 'ref', t.ref, 'context', t.context,
    'created_at', t.created_at, 'updated_at', greatest(t.updated_at, t.staff_activity_at),
    'user', jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email),
    'organization', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('id', o.id, 'name', o.display_name) END,
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author_kind, 'internal', m.internal, 'body', m.body,
                    'author_name', au.name, 'created_at', m.created_at) ORDER BY m.seq), '[]'::jsonb)
                   FROM app.support_message m JOIN public.auth_user au ON au.id = m.author_user_id WHERE m.ticket_id = t.id),
    'attachments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.display_name, 'content_type', a.content_type, 'size', a.size_bytes, 'created_at', a.created_at) ORDER BY a.created_at, a.id), '[]'::jsonb)
                      FROM app.support_attachment a WHERE a.ticket_id = t.id),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_status, 'to', e.to_status, 'by', e.actor_kind, 'created_at', e.created_at,
                  'signature', e.metadata->>'signature') ORDER BY e.id), '[]'::jsonb)
                 FROM app.support_event e WHERE e.ticket_id = t.id))
  FROM app.support_ticket t
  JOIN public.auth_user u ON u.id = t.user_id
  LEFT JOIN public.organization o ON o.id = t.tenant_id
  WHERE t.id = p_id
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_support_get(p_session_id text, p_ip inet, p_user_agent text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.support.view', jsonb_build_object('ticketId', p_id), p_ip, p_user_agent);
  v := app.platform_support_detail(p_id);
  IF v IS NULL THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END;
$$;
--> statement-breakpoint

-- Durum değişikliği (kilitli): geçiş tablosu; olay kaydı; kullanıcıya görünür hareket. Bildirim için kullanıcının
-- adresi ve talebin dili döner (yalnız API kullanır, e-postaya içerik girmez).
CREATE FUNCTION app.platform_support_change(p_admin text, p_id uuid, p_status text) RETURNS app.support_ticket
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ticket app.support_ticket;
BEGIN
  SELECT * INTO v_ticket FROM app.support_ticket WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF p_status IS NULL THEN
    RETURN v_ticket;
  END IF;
  IF NOT app.support_transition_ok(v_ticket.status, p_status) THEN
    RAISE EXCEPTION 'support_invalid_transition' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.support_event (ticket_id, actor_kind, actor_user_id, kind, from_status, to_status)
  VALUES (p_id, 'support', p_admin, 'status_changed', v_ticket.status, p_status);
  UPDATE app.support_ticket SET status = p_status, updated_at = clock_timestamp(), user_activity_at = clock_timestamp()
   WHERE id = p_id RETURNING * INTO v_ticket;
  RETURN v_ticket;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_support_set_status(p_session_id text, p_ip inet, p_user_agent text, p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_admin text;
  v_ticket app.support_ticket;
  v_email text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed') THEN
    RAISE EXCEPTION 'support_invalid_transition' USING ERRCODE = 'P0001';
  END IF;
  v_admin := app.platform_gate(p_session_id, 'platform.support.status', jsonb_build_object('ticketId', p_id, 'to', p_status), p_ip, p_user_agent);
  v_ticket := app.platform_support_change(v_admin, p_id, p_status);
  SELECT email INTO v_email FROM public.auth_user WHERE id = v_ticket.user_id;
  RETURN jsonb_build_object('id', v_ticket.id, 'status', v_ticket.status, 'notify_email', v_email, 'locale', v_ticket.context->>'locale');
END;
$$;
--> statement-breakpoint

-- Destek yanıtı veya iç not; isteğe bağlı durum değişikliği aynı işlemde. İç not kullanıcıya görünür hareket sayılmaz.
CREATE FUNCTION app.platform_support_reply(p_session_id text, p_ip inet, p_user_agent text, p_id uuid, p_body text, p_internal boolean, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_admin text;
  v_ticket app.support_ticket;
  v_message uuid;
  v_email text;
  v_internal boolean := coalesce(p_internal, false);
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed') THEN
    RAISE EXCEPTION 'support_invalid_transition' USING ERRCODE = 'P0001';
  END IF;
  v_admin := app.platform_gate(p_session_id, CASE WHEN v_internal THEN 'platform.support.note' ELSE 'platform.support.reply' END,
    jsonb_build_object('ticketId', p_id, 'status', p_status), p_ip, p_user_agent);
  v_ticket := app.platform_support_change(v_admin, p_id, p_status);
  INSERT INTO app.support_message (ticket_id, author_kind, author_user_id, internal, body)
  VALUES (p_id, 'support', v_admin, v_internal, p_body) RETURNING id INTO v_message;
  -- Durumsuz iç not kullanıcıya giden hiçbir alanı değiştirmez (updated_at, sıra, okunmamış); yalnız staff_activity_at.
  UPDATE app.support_ticket SET updated_at = CASE WHEN v_internal AND p_status IS NULL THEN updated_at ELSE clock_timestamp() END,
         user_activity_at = CASE WHEN v_internal THEN user_activity_at ELSE clock_timestamp() END,
         staff_activity_at = clock_timestamp()
   WHERE id = p_id RETURNING * INTO v_ticket;
  SELECT email INTO v_email FROM public.auth_user WHERE id = v_ticket.user_id;
  RETURN jsonb_build_object('id', v_message, 'status', v_ticket.status,
    'notify_email', CASE WHEN v_internal AND p_status IS NULL THEN NULL ELSE v_email END, 'locale', v_ticket.context->>'locale');
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_support_attachment(p_session_id text, p_ip inet, p_user_agent text, p_id uuid, p_attachment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.support.attachment', jsonb_build_object('ticketId', p_id, 'attachmentId', p_attachment), p_ip, p_user_agent);
  SELECT jsonb_build_object('storage_key', a.storage_key, 'name', a.display_name, 'content_type', a.content_type, 'sha256', a.sha256)
    INTO v FROM app.support_attachment a WHERE a.id = p_attachment AND a.ticket_id = p_id;
  IF v IS NULL THEN
    RAISE EXCEPTION 'support_not_found' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  app.support_create_ticket(text, text, text, uuid, text, jsonb), app.support_list_tickets(), app.support_unread_count(),
  app.support_get_ticket(uuid), app.support_reply(uuid, text), app.support_mark_read(uuid), app.support_upload_check(uuid),
  app.support_add_attachment(uuid, text, text, text, integer, text, integer, bigint), app.support_get_attachment(uuid, uuid),
  app.support_record_quarantine(uuid, text, integer, text, text),
  app.platform_support_list(text, inet, text, text, text, integer, integer), app.platform_support_get(text, inet, text, uuid),
  app.platform_support_set_status(text, inet, text, uuid, text),
  app.platform_support_reply(text, inet, text, uuid, text, boolean, text),
  app.platform_support_attachment(text, inet, text, uuid, uuid)
TO accrora_app;
