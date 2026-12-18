import { bindings, defineConfig } from 'cf/config';

// The environment is chosen with --mode: `astro build --mode tt02` and `cf deploy --mode tt02`.
// Without a mode, Astro uses `development` for dev and `production` for a plain build. Both get the
// base Worker, which has no vars and is only used locally and in CI.
//
// Secrets are not declared here, and a deploy keeps those already on the Worker. List and set them with
//   pnpm exec cf workers secrets list --worker ki-norge-frontend-<environment>
//   pnpm exec cf workers secrets update <NAME> --worker ki-norge-frontend-<environment> --type secret_text

const ACCOUNT_ID = '4c4f444ed739a1c06fe2f2aa5195a8a8';
const WORKER_NAME = 'ki-norge-frontend';

// Rate limits for the two open API routes. Period must be 10 or 60.
//
// namespace applies per Cloudflare account, not per worker: two bindings with the same id share a
// counter even if they live in different workers. The account here is Digdir's shared account, so
// the ids are deliberately not 1001 and 1002, which are the values in Cloudflare's own documentation
// and thus what everyone else gets if they copy the example.
//
// The limit on search is generous on purpose. The audience is public sector employees, and a whole
// municipality can sit behind one outgoing IP. See src/lib/turnstile.ts.
function rateLimits(namespaces: { tiltak: string; search: string }) {
  return {
    TILTAK_LIMIT: bindings.rateLimit({ namespace: namespaces.tiltak, simple: { limit: 5, period: 60 } }),
    SEARCH_LIMIT: bindings.rateLimit({ namespace: namespaces.search, simple: { limit: 60, period: 60 } }),
  };
}

const PROD_RATE_LIMITS = { tiltak: '73101', search: '73102' };

// Tenant and client id for Microsoft Graph, which "Del KI-tiltak" sends through, are identifiers,
// not secrets. The Turnstile site key is public. If TURNSTILE_SECRET_KEY is missing, the route
// rejects submissions with 503.
const SHARED_VARS = {
  // Hybrid search (Elastic): endpoint and index are public. prod and tt02 use the same cluster and
  // index, which holds prod content.
  ES_ENDPOINT: bindings.text('https://kinorgeportal-elasticsearch-tt02-a61b24.es.germanywestcentral.azure.elastic.cloud'),
  KI_INDEX: bindings.text('ki-content'),
  GRAPH_TENANT_ID: bindings.text('008e560f-08af-4cec-a056-b35447503991'),
  GRAPH_CLIENT_ID: bindings.text('ac5194d9-cdac-404b-9568-9006a149c395'),
  // tt02 sends to the same, real mailbox as prod.
  KI_TILTAK_MAILBOX: bindings.text('ki-tiltak@kin.norge.no'),
  TURNSTILE_SITE_KEY: bindings.text('0x4AAAAAAEnMGfLvgsIVZ_Cl'),
};

const ENVIRONMENTS = {
  tt02: {
    UMBRACO_URL: bindings.text('https://kinorgeportal.tt02.dis-core.altinn.cloud'),
    ...SHARED_VARS,
    // Separate ids, so tt02 doesn't share a counter with prod.
    ...rateLimits({ tiltak: '73111', search: '73112' }),
  },
  prod: {
    UMBRACO_URL: bindings.text('https://kinorgeportal.prod.dis-core.altinn.cloud'),
    ...SHARED_VARS,
    ...rateLimits(PROD_RATE_LIMITS),
  },
};

const MODES_WITHOUT_ENVIRONMENT = ['development', 'production'];

export default defineConfig((ctx) => {
  const environment = environmentFor(ctx.mode);
  return {
    accountId: ACCOUNT_ID,
    worker: {
      name: environment ? `${WORKER_NAME}-${environment}` : WORKER_NAME,
      compatibilityDate: '2026-05-29',
      compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
      entrypoint: '@astrojs/cloudflare/entrypoints/server',
      observability: { enabled: true },
      env: {
        ...(environment ? ENVIRONMENTS[environment] : rateLimits(PROD_RATE_LIMITS)),
        ASSETS: bindings.assets(),
      },
    },
  };
});

/** Stops on an unknown mode, so a typo doesn't build a Worker without vars under the base name. */
function environmentFor(mode: string | undefined): keyof typeof ENVIRONMENTS | undefined {
  if (mode === undefined || MODES_WITHOUT_ENVIRONMENT.includes(mode)) return undefined;
  if (mode in ENVIRONMENTS) return mode as keyof typeof ENVIRONMENTS;
  throw new Error(`Unknown mode "${mode}". Use ${Object.keys(ENVIRONMENTS).join(' or ')}, or no mode.`);
}
