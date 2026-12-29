# Documentation for ki.norge.no

ki.norge.no is the portal for artificial intelligence in the public sector, run by Digitaliseringsdirektoratet. The editorial team writes the content in Umbraco, which runs in Altinn dis-core, and an Astro frontend on Cloudflare Workers displays it. Search runs against Elastic Cloud.

## For operations

- [System documentation](system-documentation.md): how the parts fit together, the environments and the health check.
- [Deploy](deploy.md): how new versions are released, and in which order.
- [Content mirroring to tt02](content-mirroring-tt02.md): how content is copied from prod to tt02.
- [Dependencies](dependencies.md): where the dependencies live, and how they are updated.
- [Composers in the CMS](cms-composers.md): what runs in the CMS, and which config turns it on.
- [Cache purge](cloudflare-cache-purge.md): how the Cloudflare cache is purged when something is published.
- [Snapshot and fallback mode](snapshot-fallback.md): how the site is served from a copy when the CMS is down, and how fallback is turned on and off.
- [Web statistics](web-statistics.md): page views and traffic sources at statistikk-kinorge.altinn.no, and how it is set up in Cloudflare.
- [Link statistics](link-statistics.md): how often the menu and footer links are used, and why it needs no consent.
- [Local database copy](local-database-copy.md): how a developer runs the CMS against a copy of the prod or tt02 database.
- [Developing with agentctl](agentctl.md): how a developer sets up an agent that works on the code in a sandbox.

## The rest

All the documents are listed in [llms.txt](llms.txt), with one line each. The decision log and the reports are in [reports/](reports/).
