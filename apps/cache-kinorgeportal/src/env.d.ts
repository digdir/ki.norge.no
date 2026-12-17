interface Env {
	FRONTEND: Fetcher;
	/**
	 * Link statistics, see src/link-counts.ts. Optional: without the binding the label is
	 * still removed from the address, but nothing is counted.
	 */
	LINK_COUNTS?: D1Database;
	/** Fallback mode, see src/fallback-switch.ts. Optional: without them the worker never leaves normal mode. */
	SNAPSHOT?: Fetcher;
	FALLBACK_KV?: KVNamespace;
}
