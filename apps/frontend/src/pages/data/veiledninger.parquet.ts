import type { APIRoute } from 'astro';
import { fileResponse } from '../../lib/open-data';
import { guidanceDataset } from '../../lib/open-data-guidance';

export const GET: APIRoute = () => fileResponse(guidanceDataset, 'parquet');
