import type { APIRoute } from 'astro';
import { fileResponse } from '../../lib/open-data';
import { veiledningerDataset } from '../../lib/open-data-veiledninger';

export const GET: APIRoute = () => fileResponse(veiledningerDataset, 'parquet');
