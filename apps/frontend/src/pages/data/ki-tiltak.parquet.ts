import type { APIRoute } from 'astro';
import { fileResponse } from '../../lib/open-data';
import { aiInitiativesDataset } from '../../lib/open-data-ai-initiatives';

export const GET: APIRoute = () => fileResponse(aiInitiativesDataset, 'parquet');
