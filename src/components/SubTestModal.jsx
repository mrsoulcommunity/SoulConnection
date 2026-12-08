import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import * as engine from '../finder/testEngine.js';
import { recommend } from '../utils/score.js';
import useDialogChrome from '../hooks/useDialogChrome.js';
import TestDashboard from './finder/TestDashboard.jsx';

const PRIORITY = 'balanced';

// Runs a live test batch (via the shared Server Finder engine) scoped to a
// single subscription's profiles, reusing TestDashboard for the same live UI
// as the finder. With `autoConnectBest`, the best-scoring server is connected
// to automatically once *this* batch finishes.
//
// Two things here are less obvious than they look:
//
//   the batch is not ours to own    the engine is a module store shared with
//     the finder, so this sheet has to start a batch and then recognise its
//     own. `t.lastBatch` is whatever finished most recently, app-wide -- and
//     at the moment this component mounts it still holds the PREVIOUS batch's
//     result, because the render that reads it happens before the effect that
//     starts ours. Auto-connect fired on that stale value: right-clicking a
//     subscription and choosing "connect to the best server" would instantly
//     connect to whatever a finder run had recommended earlier, without
//     testing anything. `startedBatchRef` is what makes it wait for the batch
//     this sheet actually launched.
//
//   it is a real dialog             it renders a backdrop over the whole app
//     and runs a long operation behind it, and it answered neither Escape nor
//     Tab. Same chrome as every other dialog now.
export default function SubTestModal({
  sub, profiles, mode = 'ping', autoConnectBest = false,
  activeProfileId, connectionState, onConnect, onClose, onToast,
}) {
  const t = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const subProfiles = useMemo(() => profiles.filter((p) => p.subId === sub.id), [profiles, sub.id]);
  const startedRef = useRef(false);
  // The batch this sheet started. Until it has finished, `t.lastBatch` belongs
  // to somebody else and must not be acted on.
  const startedBatchRef = useRef(false);
  const autoConnectedRef = useRef(false);
  const { boxRef, onKeyDown, backdropProps } = useDialogChrome({ onClose });

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    engine.setProfileNames(Object.fromEntries(profiles.map((p) => [p.id, p.name || p.address])));
    if (engine.getSnapshot().status === 'idle' && subProfiles.length) {
      startedBatchRef.current = true;
      engine.startBatch(subProfiles.map((p) => p.id), mode);
    } else if (autoConnectBest) {
      // Another batch got in first, so there is nothing for this sheet to
      // decide from. Say so rather than silently doing nothing.
      onToast?.('یک تست دیگر در حال اجراست — صبر کن تا تمام شود', 'error');
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!autoConnectBest || autoConnectedRef.current) return;
    if (!startedBatchRef.current) return;      // the result on screen isn't ours
    if (t.status !== 'idle' || !t.lastBatch) return;
    autoConnectedRef.current = true;
    // A cancelled batch is the user saying "stop", not "pick one for me".
    if (t.lastBatch.cancelled) return;
    const best = recommend(subProfiles, t.results, PRIORITY);
    if (best) {
      onConnect(best.profile.id);
      onToast?.(`به بهترین سرور «${best.profile.name || best.profile.address}» وصل شد — امتیاز ${best.score}`);
    } else {
      onToast?.('هیچ سروری از این ساب‌اسکریپشن در دسترس نبود', 'error');
    }
  }, [t.status, t.lastBatch, autoConnectBest, subProfiles, t.results, onConnect, onToast]);

  // Closing the sheet must not stop the batch (the same rule the finder
  // overlay follows), so this is a plain dismiss.
  const handleRetest = useCallback(() => {
    if (t.batchIds.length && t.status === 'idle') {
      startedBatchRef.current = true;
      engine.startBatch(t.batchIds, t.lastBatch?.mode || mode);
    }
  }, [t.batchIds, t.status, t.lastBatch, mode]);

  return (
    <div className="finder-overlay" {...backdropProps}>
      <div
        ref={boxRef}
        className="finder dash-mode"
        role="dialog"
        aria-modal="true"
        aria-label={`تست سرورهای ${sub.name}`}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <TestDashboard
          t={t}
          profiles={subProfiles}
          priority={PRIORITY}
          activeProfileId={activeProfileId}
          connectionState={connectionState}
          onBack={onClose}
          onConnect={onConnect}
          onRetest={handleRetest}
        />
      </div>
    </div>
  );
}
