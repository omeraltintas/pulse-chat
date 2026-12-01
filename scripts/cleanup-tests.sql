-- Otomatik test kalintilarini temizler; gercek kullanici mesajlarina dokunmaz.
-- Kullanim:
--   scp scripts/cleanup-tests.sql devops-lab:~/
--   ssh devops-lab "docker exec -i chat-postgres psql -U chat -d chat -f - < ~/cleanup-tests.sql"
begin;

delete from messages
where body like 'ping-%'
   or body like 'cross-%'
   or body like 'dm-%'
   or body like 'm3-%'
   or body like 'm4-%'
   or body like 'Merhaba Misafir-%'
   or body like '%Mesaj balonlar%'
   or body like 'DM taraf%';

-- Mesajsiz DM konusmalari
delete from conversations c
where c.kind = 'dm'
  and not exists (select 1 from messages m where m.conversation_id = c.id);

-- Test kullanicilari (uyelikleri cascade ile silinir)
delete from users
where display_name like 'smoke-%'
   or display_name like 'mx-%'
   or display_name like 'm3-%'
   or display_name like 'm4-%'
   or display_name like 'dbg-%'
   or display_name like 'dm-A-%'
   or display_name like 'dm-B-%'
   or display_name = 'exit-test';

-- Kalan mesajlari konusma basina 1..n olarak yeniden numarala
update messages set seq = seq + 1000000;

with ranked as (
  select id, row_number() over (partition by conversation_id order by seq) as rn
  from messages
)
update messages m
set seq = r.rn
from ranked r
where r.id = m.id;

update conversations c
set last_seq = coalesce(
  (select max(m.seq) from messages m where m.conversation_id = c.id), 0);

update conversation_members cm
set last_read_seq = c.last_seq
from conversations c
where c.id = cm.conversation_id;

commit;

select (select count(*) from users) as kullanici,
       (select count(*) from conversations) as konusma,
       (select count(*) from messages) as mesaj;
