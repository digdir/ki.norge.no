-- Dates are UTC calendar days (YYYY-MM-DD). "human" columns exclude traffic classified as bots,
-- see HUMAN_FILTER in src/analytics.ts.

CREATE TABLE page_views (
	date TEXT NOT NULL,
	path TEXT NOT NULL,
	views INTEGER NOT NULL,
	visits INTEGER NOT NULL,
	human_views INTEGER NOT NULL,
	human_visits INTEGER NOT NULL,
	PRIMARY KEY (date, path)
) WITHOUT ROWID;

-- An empty referrer_host means no referrer: typed or bookmarked addresses, apps and most bots.
CREATE TABLE referrer_views (
	date TEXT NOT NULL,
	referrer_host TEXT NOT NULL,
	views INTEGER NOT NULL,
	human_views INTEGER NOT NULL,
	PRIMARY KEY (date, referrer_host)
) WITHOUT ROWID;

-- A day is written in one transaction together with its row here, so a day listed here is complete.
-- sample_interval is how thinly Cloudflare had sampled the day when it was collected (1 in this many requests).
-- Days collected more than about three weeks late have a much higher one and only rough per-page numbers.
CREATE TABLE collected_days (
	date TEXT PRIMARY KEY,
	collected_at TEXT NOT NULL,
	sample_interval REAL NOT NULL
);

CREATE VIEW daily_totals AS
SELECT
	date,
	SUM(views) AS views,
	SUM(visits) AS visits,
	SUM(human_views) AS human_views,
	SUM(human_visits) AS human_visits
FROM page_views
GROUP BY date;
