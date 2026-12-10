-- LONGER-REQUESTS (owner 2026-12-02: "can't you increase the time and wait; no need to finish it in 8 seconds"). Creating an intake and its
-- batches (intake_onboard: AUR30620 VoE takes about 18 seconds) ran past the 8-second limit of a signed-in request and was cancelled
-- ("canceling statement due to statement timeout"). Signed-in requests (role authenticated) may now run up to 60 seconds; anonymous ones keep
-- their limit. PostgREST reloads its role settings.
begin;

alter role authenticated set statement_timeout = '60s';
notify pgrst, 'reload config';

commit;
