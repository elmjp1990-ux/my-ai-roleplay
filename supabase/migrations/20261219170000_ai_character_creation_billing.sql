-- Idempotent server-side billing for AI character creation (30 diamonds + 4 per optional image).
CREATE TABLE IF NOT EXISTS public.ai_character_creation_charges (
  request_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  base_cost integer NOT NULL CHECK (base_cost=30),
  image_count integer NOT NULL CHECK (image_count BETWEEN 0 AND 4),
  image_cost integer NOT NULL CHECK (image_cost=image_count*4),
  status text NOT NULL DEFAULT 'charged' CHECK (status IN ('charged','completed','refunded','image_refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ai_character_creation_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_character_creation_charges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_character_creation_charges TO service_role;

CREATE OR REPLACE FUNCTION public.begin_ai_character_creation(p_user_id uuid,p_request_id uuid,p_image_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_wallet public.wallet_accounts%ROWTYPE; v_charge public.ai_character_creation_charges%ROWTYPE; v_cost integer;
BEGIN
 IF p_user_id IS NULL OR p_request_id IS NULL OR p_image_count NOT BETWEEN 0 AND 4 THEN RAISE EXCEPTION 'invalid_ai_character_creation_request' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.account_deletion_requests WHERE user_id=p_user_id) THEN RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE='42501'; END IF;
 INSERT INTO public.ai_character_creation_charges(request_id,owner_id,base_cost,image_count,image_cost)
 VALUES(p_request_id,p_user_id,30,p_image_count,p_image_count*4) ON CONFLICT(request_id) DO NOTHING;
 SELECT * INTO v_charge FROM public.ai_character_creation_charges WHERE request_id=p_request_id FOR UPDATE;
 IF v_charge.owner_id<>p_user_id OR v_charge.image_count<>p_image_count THEN RAISE EXCEPTION 'ai_character_creation_request_conflict' USING ERRCODE='22023'; END IF;
 IF v_charge.status<>'charged' THEN RETURN jsonb_build_object('status',v_charge.status,'replayed',true); END IF;
 IF EXISTS(SELECT 1 FROM public.wallet_transactions WHERE user_id=p_user_id AND biz_type='ai_character_creation_charge' AND reference_id=p_request_id::text) THEN RETURN jsonb_build_object('status','charged','replayed',true); END IF;
 SELECT * INTO v_wallet FROM public.wallet_accounts WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_initialized'; END IF;
 v_cost:=30+p_image_count*4;
 IF COALESCE(v_wallet.diamonds,0)<v_cost THEN RAISE EXCEPTION 'ai_character_creation_insufficient_diamonds' USING ERRCODE='P0001'; END IF;
 UPDATE public.wallet_accounts SET diamonds=diamonds-v_cost,updated_at=now() WHERE user_id=p_user_id;
 INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id) VALUES(p_user_id,'diamonds',-v_cost,'ai_character_creation_charge',p_request_id::text);
 RETURN jsonb_build_object('status','charged','cost',v_cost,'balance_diamonds',v_wallet.diamonds-v_cost,'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION public.refund_ai_character_creation(p_user_id uuid,p_request_id uuid,p_refund_images boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_charge public.ai_character_creation_charges%ROWTYPE; v_refund integer;
BEGIN
 SELECT * INTO v_charge FROM public.ai_character_creation_charges WHERE request_id=p_request_id AND owner_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_charged'); END IF;
 IF v_charge.status='refunded' OR (p_refund_images AND v_charge.status='image_refunded') THEN RETURN jsonb_build_object('status',v_charge.status,'replayed',true); END IF;
 IF v_charge.status='completed' THEN RETURN jsonb_build_object('status','completed','refunded',false); END IF;
 v_refund:=CASE WHEN p_refund_images THEN v_charge.image_cost WHEN v_charge.status='image_refunded' THEN 30 ELSE 30+v_charge.image_cost END;
 IF v_refund=0 THEN UPDATE public.ai_character_creation_charges SET status='completed',updated_at=now() WHERE request_id=p_request_id; RETURN jsonb_build_object('status','completed','refund',0); END IF;
 UPDATE public.wallet_accounts SET diamonds=diamonds+v_refund,updated_at=now() WHERE user_id=p_user_id;
 INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id) VALUES(p_user_id,'diamonds',v_refund,CASE WHEN p_refund_images THEN 'ai_character_creation_image_refund' ELSE 'ai_character_creation_refund' END,p_request_id::text);
 UPDATE public.ai_character_creation_charges SET status=CASE WHEN p_refund_images THEN 'image_refunded' ELSE 'refunded' END,updated_at=now() WHERE request_id=p_request_id;
 RETURN jsonb_build_object('status',CASE WHEN p_refund_images THEN 'image_refunded' ELSE 'refunded' END,'refund',v_refund,'replayed',false);
END $$;
CREATE OR REPLACE FUNCTION public.complete_ai_character_creation(p_user_id uuid,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_charge public.ai_character_creation_charges%ROWTYPE;
BEGIN
 SELECT * INTO v_charge FROM public.ai_character_creation_charges WHERE request_id=p_request_id AND owner_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ai_character_creation_charge_not_found'; END IF;
 IF v_charge.status='completed' THEN RETURN jsonb_build_object('status','completed','replayed',true); END IF;
 IF v_charge.status NOT IN ('charged','image_refunded') THEN RAISE EXCEPTION 'ai_character_creation_charge_inactive'; END IF;
 UPDATE public.ai_character_creation_charges SET status='completed',updated_at=now() WHERE request_id=p_request_id;
 RETURN jsonb_build_object('status','completed','replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.begin_ai_character_creation(uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.refund_ai_character_creation(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complete_ai_character_creation(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ai_character_creation(uuid,uuid,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_ai_character_creation(uuid,uuid,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_ai_character_creation(uuid,uuid) TO service_role;
