
-- The legacy weather RPC is no longer a frontend endpoint.
-- The SECURITY DEFINER schedule resolver still calls it as its owner.
REVOKE ALL ON FUNCTION public.get_encounter_city_weather()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_encounter_city_weather()
  TO service_role;
