-- Everything Umami stores about visits, by age. Websites, users, teams and saved reports stay. All or nothing: if a
-- new Umami version renames a table, this fails and says so in the log instead of leaving part of the data behind.
begin;
select now() - make_interval(months => :months) as oldest \gset
delete from event_data where created_at < :'oldest';
delete from revenue where created_at < :'oldest';
delete from session_data where created_at < :'oldest';
delete from session_link where created_at < :'oldest';
delete from heatmap_event where created_at < :'oldest';
delete from session_replay where created_at < :'oldest';
delete from error_event where created_at < :'oldest';
delete from website_event where created_at < :'oldest';
delete from session s where s.created_at < :'oldest'
  and not exists (select 1 from website_event e where e.session_id = s.session_id);
commit;
