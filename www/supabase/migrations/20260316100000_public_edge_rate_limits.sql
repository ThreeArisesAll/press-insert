create table if not exists public.edge_rate_limits (
  scope text not null,
  fingerprint_hash text not null,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  last_request_at timestamptz not null default timezone('utc', now()),
  last_origin text,
  last_user_agent text,
  primary key (scope, fingerprint_hash)
);

alter table public.edge_rate_limits enable row level security;

create index if not exists idx_edge_rate_limits_last_request_at
  on public.edge_rate_limits(last_request_at);

create or replace function public.consume_edge_rate_limit(
  p_scope text,
  p_fingerprint_hash text,
  p_window_seconds integer,
  p_max_requests integer,
  p_origin text default null,
  p_user_agent text default null
)
returns table (
  allowed boolean,
  retry_after_seconds integer,
  request_count integer,
  window_started_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  current_time timestamptz := timezone('utc', now());
  next_window_start timestamptz := timezone('utc', now());
  current_row public.edge_rate_limits%rowtype;
begin
  if p_window_seconds <= 0 then
    raise exception 'p_window_seconds must be positive';
  end if;

  if p_max_requests <= 0 then
    raise exception 'p_max_requests must be positive';
  end if;

  loop
    update public.edge_rate_limits
    set
      request_count = case
        when current_time >= window_started_at + make_interval(secs => p_window_seconds) then 1
        else request_count + 1
      end,
      window_started_at = case
        when current_time >= window_started_at + make_interval(secs => p_window_seconds) then next_window_start
        else window_started_at
      end,
      last_request_at = current_time,
      last_origin = p_origin,
      last_user_agent = p_user_agent
    where scope = p_scope
      and fingerprint_hash = p_fingerprint_hash
    returning * into current_row;

    if found then
      exit;
    end if;

    begin
      insert into public.edge_rate_limits (
        scope,
        fingerprint_hash,
        window_started_at,
        request_count,
        last_request_at,
        last_origin,
        last_user_agent
      )
      values (
        p_scope,
        p_fingerprint_hash,
        next_window_start,
        1,
        current_time,
        p_origin,
        p_user_agent
      )
      returning * into current_row;

      exit;
    exception
      when unique_violation then
        null;
    end;
  end loop;

  return query
  select
    current_row.request_count <= p_max_requests as allowed,
    greatest(
      0,
      ceil(
        extract(
          epoch from (
            current_row.window_started_at + make_interval(secs => p_window_seconds) - current_time
          )
        )
      )::integer
    ) as retry_after_seconds,
    current_row.request_count,
    current_row.window_started_at;
end;
$$;

revoke all on function public.consume_edge_rate_limit(text, text, integer, integer, text, text) from public;
grant execute on function public.consume_edge_rate_limit(text, text, integer, integer, text, text) to service_role;
