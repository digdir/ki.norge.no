-- The målform of each address on the site that the CMS has had a page at, from the page's "Siden er på nynorsk" flag.
-- An address the CMS no longer lists keeps the målform it last had, so its earlier page views stay where they were.
-- Addresses the CMS has never listed, such as /ki-tiltak/, count as bokmål, the site's default.
CREATE TABLE page_languages (
	path TEXT PRIMARY KEY,
	language TEXT NOT NULL CHECK (language IN ('nb', 'nn')),
	content_type TEXT NOT NULL
) WITHOUT ROWID;
