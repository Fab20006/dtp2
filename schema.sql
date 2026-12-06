-- =====================================================================
--  Double Trouble Party : base de données Supabase
--  À coller en entier dans  Supabase > SQL Editor > New query > Run
--  (peut être relancé sans risque)
-- =====================================================================

-- ---------- Tables ---------------------------------------------------
create table if not exists public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 40),
  tag         text not null check (char_length(tag) between 2 and 5),
  banner_url  text,
  created_at  timestamptz not null default now()
);
create unique index if not exists teams_name_key on public.teams (lower(name));
create unique index if not exists teams_tag_key  on public.teams (lower(tag));

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  pseudo      text not null check (char_length(pseudo) between 2 and 20),
  avatar_url  text,
  team_id     uuid references public.teams(id) on delete set null,
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);
create unique index if not exists profiles_pseudo_key on public.profiles (lower(pseudo));

-- ---------- Outil : "l'utilisateur connecté est-il admin ?" -----------
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- ---------- Création automatique du profil à l'inscription -----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, pseudo)
  values (new.id, btrim(new.raw_user_meta_data->>'pseudo'));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Règles du tournoi : 6 équipes max, 5 joueurs max ---------
create or replace function public.enforce_team_limit()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (select count(*) from public.teams) >= 6 then
    raise exception 'Maximum 6 équipes';
  end if;
  return new;
end;
$$;
drop trigger if exists teams_limit on public.teams;
create trigger teams_limit before insert on public.teams
  for each row execute function public.enforce_team_limit();

create or replace function public.enforce_team_size()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.team_id is not null
     and (tg_op = 'INSERT' or new.team_id is distinct from old.team_id)
     and (select count(*) from public.profiles where team_id = new.team_id and id <> new.id) >= 5 then
    raise exception 'Une équipe compte 5 joueurs maximum';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_team_size on public.profiles;
create trigger profiles_team_size before insert or update of team_id on public.profiles
  for each row execute function public.enforce_team_size();

-- Un joueur ne peut modifier que sa photo : pas son pseudo, son équipe ni son statut admin.
-- (auth.uid() est vide quand c'est toi qui modifies depuis le SQL Editor : c'est autorisé.)
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.id is distinct from old.id
       or new.pseudo is distinct from old.pseudo
       or new.team_id is distinct from old.team_id
       or new.is_admin is distinct from old.is_admin then
      raise exception 'Modification non autorisée';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_protect on public.profiles;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- ---------- Suppression d'un compte (admin uniquement) ---------------
create or replace function public.admin_delete_user(target uuid)
returns void
language plpgsql security definer set search_path = public, auth
as $$
begin
  if not public.is_admin() then
    raise exception 'Réservé aux admins';
  end if;
  if target = auth.uid() then
    raise exception 'Tu ne peux pas supprimer ton propre compte';
  end if;
  delete from auth.users where id = target;   -- le profil part avec (cascade)
end;
$$;
revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;

-- ---------- Droits d'accès (RLS) -------------------------------------
alter table public.teams    enable row level security;
alter table public.profiles enable row level security;

grant select on public.teams, public.profiles to anon, authenticated;
grant insert, update, delete on public.teams to authenticated;
grant update on public.profiles to authenticated;

-- Tout le monde (même sans compte) peut voir les équipes et les joueurs.
drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select using (true);

drop policy if exists teams_admin_insert on public.teams;
create policy teams_admin_insert on public.teams for insert to authenticated with check (public.is_admin());
drop policy if exists teams_admin_update on public.teams;
create policy teams_admin_update on public.teams for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists teams_admin_delete on public.teams;
create policy teams_admin_delete on public.teams for delete to authenticated using (public.is_admin());

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select using (true);

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- ---------- Stockage des images (photos de profil + bannières) -------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', true, 2097152, array['image/jpeg','image/png','image/webp']),
  ('banners', 'banners', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists images_read on storage.objects;
create policy images_read on storage.objects for select
  using (bucket_id in ('avatars', 'banners'));

-- Photos de profil : chacun écrit uniquement dans son dossier (avatars/<son id>/...)
drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Bannières : admins uniquement
drop policy if exists banners_insert on storage.objects;
create policy banners_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'banners' and public.is_admin());

drop policy if exists banners_delete on storage.objects;
create policy banners_delete on storage.objects for delete to authenticated
  using (bucket_id = 'banners' and public.is_admin());

-- =====================================================================
--  APRÈS avoir créé ton propre compte sur le site, lance cette ligne
--  (avec TON pseudo) pour te donner les droits admin :
--
--    update public.profiles set is_admin = true where lower(pseudo) = lower('TonPseudo');
-- =====================================================================
