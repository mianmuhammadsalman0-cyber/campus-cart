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

drop trigger if exists enforce_university_email_before_email_change on auth.users;
create trigger enforce_university_email_before_email_change
before update of email on auth.users
for each row execute function public.enforce_university_email();

create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set email = lower(new.email)
  where id = new.id and email is distinct from lower(new.email);
  return new;
end;
$$;

drop trigger if exists sync_profile_email_after_auth_email_change on auth.users;
create trigger sync_profile_email_after_auth_email_change
after update of email on auth.users
for each row
when (old.email is distinct from new.email)
execute function public.sync_profile_email();
