# Open data at /data

`ki.norge.no/data` publishes content from the site as open datasets that can be downloaded. The page has one card per dataset: description, row count, last updated, how often it is updated, licence, file links and the columns.

The files are made by the frontend on request, like `/llms.txt`. There is no build step and no file in the repo.

## Where things are

- `apps/frontend/src/lib/open-data.ts`: the `Dataset` and `Column` types, and the writers for Parquet, JSON and JSON Lines.
- `apps/frontend/src/lib/open-data-list.ts`: `allDatasets`, the datasets that are published. The page, the card and the line in `/llms.txt` are built from this list. A dataset that is not in it is not on the site.
- `apps/frontend/src/pages/data/index.astro` and `src/components/open-data/DatasetCard.astro`: the page.
- `/data` is in the sitemap (`STATIC_ROUTES` in `src/lib/sitemap.ts`). The line in `/llms.txt` is left out while `allDatasets` is empty.

## Adding a dataset

1. Write a module `src/lib/open-data-<name>.ts`, with an English name (for example `open-data-ai-initiatives.ts` for `ki-tiltak`), that exports a `Dataset`: title, description and update text in Norwegian, the columns with type, description and an example, the formats, and `getRows()`.
2. Add the id to `Dataset['id']` in `open-data.ts`.
3. Add one route per format in `src/pages/data/`, for example `<id>.parquet.ts`:
   `export const GET: APIRoute = () => fileResponse(dataset, 'parquet');`
4. Add the dataset to `allDatasets`.
5. If the rows come from the CMS, purge `/data` and the files on publish in `apps/cms-umbraco/CachePurge/FrontendUrlResolver.cs`, see [cloudflare-cache-purge.md](cloudflare-cache-purge.md).

## Rules every file follows

- Only the declared columns, in every format. A missing value is `null`, and fields that are not columns are dropped.
- Column types: `string`, `int`, `string[]`, `date` and `timestamp`. A value of the wrong type fails the file.
- `date` is `YYYY-MM-DD`. A time is turned into its day in Oslo.
- `timestamp` is UTC with millisecond precision, an ISO string in JSON Lines.
- An empty or unreadable date or timestamp is `null`.
- Parquet is compressed with Snappy.
- If `getRows()` throws, or a file cannot be written, the answer is 502 with `Cache-Control: private, no-store`, never an empty file.
- The files are answered with `Access-Control-Allow-Origin: *`, so tools in the browser on other sites can read them.
- If a dataset cannot be read, `/data` is answered with `private, no-store`, so the page is not cached without it.

## Caching

- `src/middleware.ts` gives the page and the files the site-wide policy: ten minutes at the edge.
- The CMS purges `/data` and a dataset's files on publish only when their paths are in `FrontendUrlResolver.cs` (step 5 above). Otherwise a change shows within the ten minutes.

## Veiledninger

`src/lib/open-data-guidance.ts`, served as `/data/veiledninger.parquet` and `/data/veiledninger.jsonl`.

- **A row is a guidance page:** the overview of a guide with steps (`veiledning`), each step (`steg`), each article under a step (`stegartikkel`) and each single-page guide (`enkel`). The rows are ordered by guide title: the overview, then its steps by part and step, each followed by its articles. The single pages come last.
- **Source:** the Umbraco Delivery API. Every content type is read to the end, page by page. A step article belongs to the step above it in the Umbraco tree. `forrige` and `neste` follow the steps' order, as the step pages do. An overview's `neste` is its first step, and the first step has no `forrige`, because the site has no link back to the overview, only the breadcrumb.
- **`tekst`:** the page's content blocks, rendered with the same components as the page (Astro's container API) and converted with `htmlToMarkdown`, as the `.md` pages are. Title and ingress have their own columns.
- **Links:** internal links are resolved to their address on the site. A link to a page that is gone keeps its text. A failed lookup fails the file with 502, so a file with broken links is never cached. Addresses always use `https://ki.norge.no`, also on tt02.
- **Cost:** about 25 Delivery API requests per file with today's content: 4 lists, one lookup per internal link target, and one ancestor lookup per step article or nested link target.
- **Purge:** publishing a `veiledningGuide`, `veiledningSteg`, `stegartikkel` or `enkelVeiledning` purges `/data` and both files.

## KI-tiltak

`src/lib/open-data-ai-initiatives.ts`, served as `/data/ki-tiltak.parquet` and `/data/ki-tiltak.jsonl`.

- **A row is an initiative** on `/ki-tiltak`, in the page's order (by name). The rows are built from `kiTiltak` in `src/lib/ki-tiltak.ts`, so the agency names, the empty markers (NA, ikke oppgitt) and the free text for Annet are the page's.
- **Source:** `src/data/ki-tiltak.json` in the repo. The files change when that file changes and the site deploys. The CMS is not involved, so nothing is purged on publish.
- **Left out:** `kontaktinfo`, by choice: the dataset carries no contact addresses, though the page shows one. And `utfall`, which the site never shows. A test checks that no column in either file holds an email address, and names the initiative and column when one does.
- **`url`:** the initiative on the page, `https://ki.norge.no/ki-tiltak?tiltak=<id>`, which opens its details.
- **`beskrivelse`:** as in the json file, markdown links and lists included, with Windows line breaks made plain.
- **`tekst`:** "KI-tiltak i offentlig sektor: <navn>", then agencies, topics, phase (with how it ended), type of AI and delivery, then the description: one text that makes sense without the other columns, for search and language models.
- **`opprettet`:** the register's timestamp has no offset, so it is read as Oslo time and its date kept as written, the same on Workers and on a laptop.

## Not decided yet

- The licence (`LICENCE`) and the contact address (`CONTACT`) in `open-data.ts` are placeholders.
