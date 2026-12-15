-- Şirket profili ve uyum takvimi (K211, A51–A54). Takvim öğeleri kodda hesaplanır (@accrora/core compliance); burada yalnız
-- şirketin profil bilgisi, kullanıcının eklediği öğeler ve öğe durumları tutulur. 0000–0036 değiştirilmez.
--  * Profil: okuma tüm üyeler, yazma sahip/yönetici. Biçim API'de (EIN, eyalet), sınırlar ve güvenli metin burada da.
--  * Kullanıcı öğesi ve durum: yazma sahip/yönetici/muhasebeci. Silme yetkisi yok: öğe arşivlenir, durum "open"a döner.

CREATE TABLE public.company_profile (
  tenant_id uuid PRIMARY KEY NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  entity_type text,
  formation_jurisdiction text,
  formation_date date,
  registration_number text,
  tax_id text,
  foreign_owned boolean DEFAULT false NOT NULL,
  registered_agent_name text,
  registered_agent_address text,
  registered_agent_renewal_date date,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT company_profile_entity_type_check CHECK (entity_type IS NULL OR entity_type IN ('c_corp', 's_corp', 'llc', 'sole_prop', 'partnership', 'nonprofit', 'tr_ltd', 'tr_as', 'other')),
  CONSTRAINT company_profile_jurisdiction_check CHECK (formation_jurisdiction IS NULL OR formation_jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  CONSTRAINT company_profile_dates_check CHECK ((formation_date IS NULL OR formation_date BETWEEN '1900-01-01' AND '2200-12-31')
    AND (registered_agent_renewal_date IS NULL OR registered_agent_renewal_date BETWEEN '1900-01-01' AND '2200-12-31')),
  CONSTRAINT company_profile_text_check CHECK (
    (registration_number IS NULL OR (char_length(registration_number) BETWEEN 1 AND 50 AND registration_number = btrim(registration_number) AND registration_number !~ '[[:cntrl:]​-‏  ‪-‮⁦-⁩﻿]'))
    AND (tax_id IS NULL OR (char_length(tax_id) BETWEEN 1 AND 50 AND tax_id = btrim(tax_id) AND tax_id !~ '[[:cntrl:]​-‏  ‪-‮⁦-⁩﻿]'))
    AND (registered_agent_name IS NULL OR (char_length(registered_agent_name) BETWEEN 1 AND 200 AND registered_agent_name = btrim(registered_agent_name) AND registered_agent_name !~ '[[:cntrl:]​-‏  ‪-‮⁦-⁩﻿]'))
    AND (registered_agent_address IS NULL OR (char_length(registered_agent_address) BETWEEN 1 AND 500 AND registered_agent_address = btrim(registered_agent_address) AND registered_agent_address !~ '[[:cntrl:]​-‏  ‪-‮⁦-⁩﻿]')))
);
--> statement-breakpoint
CREATE TABLE public.compliance_custom_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  title text NOT NULL,
  due_date date NOT NULL,
  recurrence text NOT NULL,
  note text,
  archived_at timestamp with time zone,
  created_by text REFERENCES public.auth_user(id) ON DELETE restrict,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT compliance_custom_item_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT compliance_custom_item_recurrence_check CHECK (recurrence IN ('none', 'yearly')),
  CONSTRAINT compliance_custom_item_date_check CHECK (due_date BETWEEN '1900-01-01' AND '2200-12-31'),
  CONSTRAINT compliance_custom_item_title_check CHECK (char_length(title) BETWEEN 1 AND 200 AND title = btrim(title) AND title !~ '[[:cntrl:]​-‏  ‪-‮⁦-⁩﻿]'),
  CONSTRAINT compliance_custom_item_note_check CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 500 AND note !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏  ‪-‮⁦-⁩﻿]'))
);
--> statement-breakpoint
CREATE INDEX compliance_custom_item_tenant_idx ON public.compliance_custom_item (tenant_id);
--> statement-breakpoint
CREATE TABLE public.compliance_status (
  tenant_id uuid NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  item_key text NOT NULL,
  status text NOT NULL,
  completed_on date,
  note text,
  updated_by text REFERENCES public.auth_user(id) ON DELETE restrict,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT compliance_status_pk PRIMARY KEY (tenant_id, item_key),
  CONSTRAINT compliance_status_key_check CHECK (item_key ~ '^[a-z0-9.-]{1,80}:[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT compliance_status_status_check CHECK (status IN ('open', 'done', 'not_applicable')),
  -- Tamamlandıysa tarih zorunlu; açık öğede tarih yok.
  CONSTRAINT compliance_status_completed_check CHECK ((status = 'done') = (completed_on IS NOT NULL)),
  CONSTRAINT compliance_status_date_check CHECK (completed_on IS NULL OR completed_on BETWEEN '1900-01-01' AND '2200-12-31'),
  CONSTRAINT compliance_status_note_check CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 500 AND note !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏  ‪-‮⁦-⁩﻿]'))
);
--> statement-breakpoint

-- ============================================================== yazarı ve zamanı veritabanı belirler
CREATE FUNCTION app.compliance_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'compliance_status' THEN
    NEW.updated_by := app.current_user_id();
  ELSIF TG_OP = 'INSERT' THEN
    NEW.created_by := app.current_user_id();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.compliance_stamp() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER compliance_custom_item_stamp BEFORE INSERT OR UPDATE ON public.compliance_custom_item
FOR EACH ROW EXECUTE FUNCTION app.compliance_stamp();
--> statement-breakpoint
CREATE TRIGGER compliance_status_stamp BEFORE INSERT OR UPDATE ON public.compliance_status
FOR EACH ROW EXECUTE FUNCTION app.compliance_stamp();
--> statement-breakpoint

-- ============================================================== yetkiler ve satır güvenliği
GRANT SELECT, INSERT, UPDATE (entity_type, formation_jurisdiction, formation_date, registration_number, tax_id, foreign_owned,
  registered_agent_name, registered_agent_address, registered_agent_renewal_date, updated_at) ON public.company_profile TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (title, due_date, recurrence, note, archived_at, updated_at) ON public.compliance_custom_item TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, completed_on, note, updated_by, updated_at) ON public.compliance_status TO accrora_app;
--> statement-breakpoint
ALTER TABLE public.company_profile ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.compliance_custom_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.compliance_status ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_profile_select ON public.company_profile FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY company_profile_insert ON public.company_profile FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY company_profile_update ON public.company_profile FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY compliance_custom_item_select ON public.compliance_custom_item FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY compliance_custom_item_insert ON public.compliance_custom_item FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'));
--> statement-breakpoint
CREATE POLICY compliance_custom_item_update ON public.compliance_custom_item FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'));
--> statement-breakpoint
CREATE POLICY compliance_status_select ON public.compliance_status FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY compliance_status_insert ON public.compliance_status FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'));
--> statement-breakpoint
CREATE POLICY compliance_status_update ON public.compliance_status FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin', 'accountant'));
