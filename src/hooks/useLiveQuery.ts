import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';

/**
 * Zero-extra-dependency reactive hook over Dexie's built-in `liveQuery` observable.
 */
export function useLiveQuery<T>(
  querier: () => Promise<T> | T,
  deps: readonly unknown[],
  defaultValue: T,
): T {
  const [value, setValue] = useState<T>(defaultValue);

  useEffect(() => {
    let active = true;
    const observable = liveQuery(querier);
    const subscription = observable.subscribe({
      next: (result) => {
        if (active) setValue(result);
      },
      error: (err) => {
        if (active) {
          console.error('[Wavdeck] liveQuery error:', err);
        }
      },
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return value;
}
