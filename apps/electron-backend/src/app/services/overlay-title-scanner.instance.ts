import { getDatabase } from '../database/connection';
import { OverlayTitleScanner } from './overlay-title-scanner.service';

export const overlayTitleScanner = new OverlayTitleScanner(() => getDatabase());
