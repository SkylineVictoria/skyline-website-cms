-- MULTI-TENANT: an RTO can be set up before its website address is known.
-- rules-register: none a correction inside the setup function
select tenancy.rewrite(array['tenancy.provision'], $q$coalesce\(d->>'address', ''\), coalesce\(t\.website, ''\), coalesce\(d->>'primary_color'$q$, $q$coalesce(d->>'address', ''), nullif(t.website, ''), coalesce(d->>'primary_color'$q$);
