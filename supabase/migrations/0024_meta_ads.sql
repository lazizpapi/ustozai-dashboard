-- Meta ads: what the Facebook and Instagram target campaigns spent and bought.
--
-- Copied once a day from the Marketing API (src/lib/collectors/meta-ads.ts),
-- re-reading the last ten days each time, because Meta keeps attributing
-- installs to a day for several days after it ends. Every write is an upsert,
-- so the re-read corrects rather than duplicates.
--
-- Spend is in the ad account's own currency, which for UstozAI is US dollars.
-- It is not converted: revenue elsewhere in this database is in som (tiyin),
-- and putting the two side by side needs a dated exchange rate that this
-- migration does not pretend to have.
--
-- "date" is the day as Meta reports it, in the ad account's own timezone. It
-- can sit a day apart from the stores' days and the app's Tashkent days.
--
-- Only the CEO and Marketing may see ad spend. That is enforced by the page
-- (src/lib/roles.ts), and these tables back it up by having no read policy at
-- all: only the service role behind those pages can read them.

create table meta_ads (
  ad_id          text primary key check (ad_id ~ '^\d+$'),
  account_id     text not null check (account_id ~ '^\d+$'),
  name           text,
  campaign_id    text,
  campaign_name  text,
  adset_id       text,
  adset_name     text,
  status         text,
  thumbnail_url  text,
  created_at     timestamptz,
  collected_at   timestamptz not null default now()
);

comment on table meta_ads is
  'One row per ad: its name, campaign and ad set, delivery status and a '
  'thumbnail of the creative. Names come from the insights rows, status and '
  'thumbnail from the ads list; each write sets only its own columns.';
comment on column meta_ads.thumbnail_url is
  'Signed by Meta and expires. Refreshed every run, so an old one may 404.';

create table meta_ads_daily (
  ad_id           text not null references meta_ads (ad_id) on delete cascade,
  date            date not null,
  spend           numeric(12, 2) not null check (spend >= 0),
  impressions     integer check (impressions >= 0),
  reach           integer check (reach >= 0),
  clicks          integer check (clicks >= 0),
  link_clicks     integer check (link_clicks >= 0),
  installs        integer not null check (installs >= 0),
  video_plays_3s  integer check (video_plays_3s >= 0),
  thruplays       integer check (thruplays >= 0),
  video_p25       integer check (video_p25 >= 0),
  video_p50       integer check (video_p50 >= 0),
  video_p75       integer check (video_p75 >= 0),
  video_p100      integer check (video_p100 >= 0),
  collected_at    timestamptz not null default now(),
  primary key (ad_id, date)
);

comment on table meta_ads_daily is
  'One row per ad per day it delivered. Spend in the ad account currency (USD).';
comment on column meta_ads_daily.installs is
  'App installs as Meta attributes them. Zero when Meta reported the day and '
  'named no install, which is how it sends a zero.';
comment on column meta_ads_daily.video_plays_3s is
  'Null means not reported, never zero: an image ad has no video to play.';

create index meta_ads_daily_recent_idx on meta_ads_daily (date desc);

create table meta_ads_breakdown_daily (
  date          date not null,
  breakdown     text not null check (breakdown in ('age_gender', 'region', 'placement')),
  bucket        text not null check (char_length(bucket) between 1 and 200),
  spend         numeric(12, 2) not null check (spend >= 0),
  impressions   integer check (impressions >= 0),
  clicks        integer check (clicks >= 0),
  installs      integer not null check (installs >= 0),
  collected_at  timestamptz not null default now(),
  primary key (date, breakdown, bucket)
);

comment on table meta_ads_breakdown_daily is
  'The whole ad account split by age and gender ("18-24/female"), region, or '
  'placement ("instagram/instagram_reels"), one row per bucket per day. iPhone '
  'installs carry no age, gender or region, an Apple privacy limit, so '
  'installs here undercount against meta_ads_daily.';

create index meta_ads_breakdown_daily_recent_idx on meta_ads_breakdown_daily (date desc);

alter table meta_ads enable row level security;
alter table meta_ads_daily enable row level security;
alter table meta_ads_breakdown_daily enable row level security;

-- Deliberately no read policy, as with jarvis_calls: ad spend is for the CEO
-- and Marketing only, and every legitimate reader is the service role.
