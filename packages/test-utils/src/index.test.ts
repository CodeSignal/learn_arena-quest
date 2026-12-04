import {
  createDisabledAnalytics,
  createDisabledBackend,
  createDisabledFlags,
} from '@arena-quest/contracts';
import { analyticsContract, backendContract, flagsContract } from './index.js';

// The disabled adapters must keep the same promises as the real ones.
backendContract('disabled backend', () => createDisabledBackend());
flagsContract('disabled flags', () => createDisabledFlags());
analyticsContract('disabled analytics', () => createDisabledAnalytics());
