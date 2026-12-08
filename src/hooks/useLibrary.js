import { useCallback, useRef, useState } from 'react';

// The config library: everything that adds, edits or removes profiles and
// subscriptions, plus the add-config modal's open state (the add flow is the
// modal, so they travel together). Mutation answers from main are written
// back through `main.set`; anything main pushes on its own (a tray import, a
// scheduled subscription refresh) arrives via useMainState's
// `onProfilesChanged` and needs nothing from here.
export default function useLibrary(main, showToast) {
  const { refresh, set } = main;
  const [showAdd, setShowAdd] = useState(false);
  const [updatingSubs, setUpdatingSubs] = useState(false);
  const [refreshingSubIds, setRefreshingSubIds] = useState(() => new Set());
  const refreshingRef = useRef(new Set());

  const openAdd = useCallback(() => setShowAdd(true), []);
  const closeAdd = useCallback(() => setShowAdd(false), []);

  const handleAddLink = useCallback(async (link) => {
    const { profiles: added, duplicates } = await window.soul.addLink(link);
    await refresh({ preserveSelection: true });
    setShowAdd(false);
    const dupNote = duplicates > 0 ? ` (${duplicates} مورد تکراری نادیده گرفته شد)` : '';
    showToast(added.length > 1 ? `${added.length} کانفیگ اضافه شد${dupNote}` : `کانفیگ اضافه شد${dupNote}`);
  }, [refresh, showToast]);

  const handleAddSubscription = useCallback(async (url) => {
    const { profiles: added } = await window.soul.addSubscription(url);
    await refresh({ preserveSelection: true });
    setShowAdd(false);
    showToast(`${added.length} کانفیگ از ساب‌اسکریپشن اضافه شد`);
  }, [refresh, showToast]);

  // ---- "add whatever is on the clipboard" ----
  //
  // Two entry points reach this (the global Ctrl+V and the command palette),
  // and they must agree about what counts as a config: a paste that Ctrl+V
  // accepts and the palette rejects is a bug the user reads as the palette
  // being broken. So the detection lives here, with the adders it calls,
  // rather than in whichever surface happened to need it first.
  //
  // The config prefix is looked for ANYWHERE in the paste, not just at the
  // very start -- a multi-config paste routinely has a leading blank line, a
  // label, or other text before the first real link.
  const handleAddFromClipboard = useCallback(async () => {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      showToast('دسترسی به کلیپ‌بورد ممکن نشد', 'error');
      return;
    }
    text = (text || '').trim();
    if (!text) return;
    try {
      if (/(vmess|vless|trojan|ss):\/\//i.test(text)) {
        await handleAddLink(text);
      } else if (/^https?:\/\//i.test(text)) {
        await handleAddSubscription(text);
      } else {
        showToast('محتوای کلیپ‌بورد یک کانفیگ یا لینک سابسکریپشن معتبر نیست', 'error');
      }
    } catch (err) {
      showToast(err.message || 'خطا در افزودن از کلیپ‌بورد', 'error');
    }
  }, [handleAddLink, handleAddSubscription, showToast]);

  const handleAddCustom = useCallback(async (fields) => {
    await window.soul.addCustomConfig(fields);
    await refresh({ preserveSelection: true });
    setShowAdd(false);
    showToast('کانفیگ اضافه شد');
  }, [refresh, showToast]);

  const handleDelete = useCallback(async (id) => {
    try {
      const updated = await window.soul.deleteProfile(id);
      set.setProfiles(updated);
      set.setActiveProfileId((cur) => (cur === id ? null : cur));
    } catch (err) {
      showToast(err.message || 'حذف ناموفق بود', 'error');
    }
  }, [set, showToast]);

  const handleRenameProfile = useCallback(async (id, name) => {
    const updated = await window.soul.renameProfile(id, name);
    set.setProfiles(updated);
  }, [set]);

  const handleEditProfile = useCallback(async (id, link) => {
    const updated = await window.soul.updateProfile(id, link);
    set.setProfiles(updated);
    showToast('کانفیگ به‌روزرسانی شد');
  }, [set, showToast]);

  const handleToggleFavorite = useCallback(async (profile) => {
    try {
      const updated = await window.soul.setFavorite(profile.id, !profile.favorite);
      set.setProfiles(updated);
    } catch (err) {
      showToast(err.message || 'خطا در ذخیره', 'error');
    }
  }, [set, showToast]);

  const handleRefreshSubscription = useCallback(async (id) => {
    if (refreshingRef.current.has(id)) return; // already refreshing -- ignore repeat clicks
    refreshingRef.current.add(id);
    setRefreshingSubIds(new Set(refreshingRef.current));
    try {
      const { profiles: added } = await window.soul.refreshSubscription(id);
      await refresh({ preserveSelection: true });
      showToast(`${added.length} کانفیگ به‌روزرسانی شد`);
    } catch (err) {
      showToast(err.message || 'خطا در به‌روزرسانی', 'error');
    } finally {
      refreshingRef.current.delete(id);
      setRefreshingSubIds(new Set(refreshingRef.current));
    }
  }, [refresh, showToast]);

  // `refreshAllSubscriptions` resolves per-subscription failures instead of
  // rejecting -- one blocked feed must not abandon the other nine -- so the
  // toast has to read the results rather than assume the absence of a throw
  // means success. It used to announce that everything had been updated even
  // when every single fetch had failed.
  const handleUpdateAllSubscriptions = useCallback(async () => {
    if (updatingSubs) return;
    setUpdatingSubs(true);
    try {
      const results = await window.soul.refreshAllSubscriptions();
      await refresh({ preserveSelection: true });
      const list = Array.isArray(results) ? results : [];
      const failed = list.filter((r) => r && r.error).length;
      const ok = list.length - failed;
      if (!list.length) showToast('ساب‌اسکریپشنی برای به‌روزرسانی نیست');
      else if (!ok) showToast(`هیچ‌کدام از ${failed} ساب‌اسکریپشن به‌روز نشد`, 'error');
      else if (failed) showToast(`${ok} ساب‌اسکریپشن به‌روز شد، ${failed} مورد ناموفق بود`, 'error');
      else showToast('همه‌ی ساب‌اسکریپشن‌ها به‌روزرسانی شدند');
    } catch (err) {
      showToast(err.message || 'خطا در به‌روزرسانی', 'error');
    } finally {
      setUpdatingSubs(false);
    }
  }, [updatingSubs, refresh, showToast]);

  const handleDeleteSubscription = useCallback(async (id) => {
    try {
      const updated = await window.soul.deleteSubscription(id);
      set.setProfiles(updated);
      await refresh({ preserveSelection: true });
    } catch (err) {
      showToast(err.message || 'حذف ساب‌اسکریپشن ناموفق بود', 'error');
    }
  }, [set, refresh, showToast]);

  const handleUpdateSubscription = useCallback(async (id, patch) => {
    const updated = await window.soul.updateSubscription(id, patch);
    set.setSubscriptions(updated);
    showToast('ساب‌اسکریپشن به‌روزرسانی شد');
  }, [set, showToast]);

  return {
    showAdd,
    openAdd,
    closeAdd,
    updatingSubs,
    refreshingSubIds,
    handleAddLink,
    handleAddSubscription,
    handleAddFromClipboard,
    handleAddCustom,
    handleDelete,
    handleRenameProfile,
    handleEditProfile,
    handleToggleFavorite,
    handleRefreshSubscription,
    handleUpdateAllSubscriptions,
    handleDeleteSubscription,
    handleUpdateSubscription,
  };
}
