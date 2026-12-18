import type { Dataset } from './open-data';
import { aiInitiativesDataset } from './open-data-ai-initiatives';
import { guidanceDataset } from './open-data-guidance';

/** The datasets on /data, in the order the page shows them. */
export const allDatasets: Dataset[] = [guidanceDataset, aiInitiativesDataset];
