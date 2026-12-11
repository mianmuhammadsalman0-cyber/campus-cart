create or replace function public.enforce_university_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  email_domain text;
begin
  email_domain := lower(split_part(coalesce(new.email, ''), '@', 2));
  if email_domain = '' or not exists (
    select 1 from public.university_email_domains where domain = email_domain
  ) then
    raise exception 'Use an email address from a university domain configured for CampusCart';
  end if;
  return new;
end;
$$;
