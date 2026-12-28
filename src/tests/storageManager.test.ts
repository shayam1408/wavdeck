import { describe, expect, it, vi } from 'vitest';
import {
  checkPersistentStorage,
  classifyStorageError,
  estimateStorageQuota,
  isQuotaExceededError,
  requestPersistentStorage,
} from '../core/storage/storageManager';

describe('storageManager', () => {
  it('classifies QuotaExceededError across browser names/codes', () => {
    expect(isQuotaExceededError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError({ message: 'Quota exceeded while writing Blob' })).toBe(true);
    expect(isQuotaExceededError(new Error('Network offline'))).toBe(false);
    expect(classifyStorageError({ name: 'QuotaExceededError' })).toMatch(/quota/i);
  });

  it('degrades gracefully when navigator.storage is missing', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true });
    try {
      expect(await checkPersistentStorage()).toEqual({ supported: false, persisted: null });
      expect(await requestPersistentStorage()).toEqual({ supported: false, granted: null });
      const est = await estimateStorageQuota();
      expect(est.supported).toBe(false);
      expect(est.quotaBytes).toBeNull();
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'storage', original);
      }
    }
  });

  it('reports estimated usage, quota, and remaining bytes accurately', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', {
      value: {
        persisted: vi.fn().mockResolvedValue(true),
        persist: vi.fn().mockResolvedValue(true),
        estimate: vi.fn().mockResolvedValue({ usage: 250, quota: 1000 }),
      },
      configurable: true,
    });
    try {
      expect(await checkPersistentStorage()).toEqual({ supported: true, persisted: true });
      const est = await estimateStorageQuota();
      expect(est.usageBytes).toBe(250);
      expect(est.quotaBytes).toBe(1000);
      expect(est.remainingBytes).toBe(750);
      expect(est.usagePercent).toBe(25);
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'storage', original);
      }
    }
  });
});
