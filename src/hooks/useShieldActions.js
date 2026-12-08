import { useCallback } from 'react';

// Adaptive Shield actions. The tune seeds `shieldProgress` optimistically so
// the panel reacts to the click at once; the real sweep readout then arrives
// on the push channel (useMainState), and the settled state is re-read when
// the sweep resolves rather than derived from events.
export default function useShieldActions(main, showToast) {
  const { activeProfileId, set } = main;

  const handleShieldTune = useCallback(async () => {
    try {
      set.setShieldProgress({ running: true, phase: 'start' });
      set.setShield(await window.soul.shieldTune(activeProfileId));
    } catch (err) {
      showToast(err.message || 'سنجش انجام نشد', 'error');
    } finally {
      set.setShieldProgress(null);
    }
  }, [activeProfileId, set, showToast]);

  const handleShieldCancel = useCallback(() => window.soul.shieldCancel?.(), []);

  const handleShieldClear = useCallback(async () => {
    try {
      set.setShield(await window.soul.shieldClear(activeProfileId));
    } catch (err) {
      showToast(err.message || 'پاک‌کردن نتایج ناموفق بود', 'error');
    }
  }, [activeProfileId, set, showToast]);

  const handleShieldManualKey = useCallback(async (key) => {
    try {
      set.setShield(await window.soul.shieldSetManualKey(key, activeProfileId));
    } catch (err) {
      showToast(err.message || 'تغییر روش سپر ناموفق بود', 'error');
    }
  }, [activeProfileId, set, showToast]);

  return { handleShieldTune, handleShieldCancel, handleShieldClear, handleShieldManualKey };
}
