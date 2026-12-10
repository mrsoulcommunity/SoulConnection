import React, { useCallback, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { formatBytes } from '../utils/format.js';
import {
  Section, Toggle, SelectField, SettingsFilterProvider, CategoryGroup,
} from './settingsPrimitives.jsx';
import NetworkSettings from './NetworkSettings.jsx';
import FailoverSettings from './FailoverSettings.jsx';
import UpdatePanel from './UpdatePanel.jsx';
import ShieldPanel from './ShieldPanel.jsx';
import { ConfirmModal } from './ManageModals.jsx';

const INTERVAL_OPTIONS = [
  { value: 0, label: 'خاموش' },
  { value: 6 * 3600000, label: 'هر 6 ساعت' },
  { value: 12 * 3600000, label: 'هر 12 ساعت' },
  { value: 24 * 3600000, label: 'هر 24 ساعت' },
];

const LOG_LEVELS = [
  { value: 'warning', label: 'هشدار (پیش‌فرض)' },
  { value: 'info', label: 'اطلاعات' },
  { value: 'debug', label: 'دیباگ' },
];

const RECONNECT_ATTEMPTS = [
  { value: 3, label: '3 بار' },
  { value: 5, label: '5 بار (پیش‌فرض)' },
  { value: 10, label: '10 بار' },
  { value: 20, label: '20 بار' },
];

// Kept short deliberately: every dropdown in Settings shares one width, and a
// label longer than it would widen this one control and break the column.
const RECONNECT_DELAYS = [
  { value: 1000, label: '1 ثانیه' },
  { value: 2000, label: '2 ثانیه (پیش‌فرض)' },
  { value: 5000, label: '5 ثانیه' },
];

const SETTINGS_CATEGORIES = [
  { id: 'general', label: 'عمومی' },
  { id: 'network', label: 'شبکه و DNS' },
  { id: 'stability', label: 'پایداری و سپر' },
  { id: 'data', label: 'داده و سیستم' },
  { id: 'all', label: 'همه' },
];

// The search box sits above everything and filters whole cards. Kept in the
// header rather than inside the scroller so it stays reachable at any scroll
// position -- a filter you have to scroll back up to reach is a filter nobody
// uses twice.
function SettingsSearch({ query, onChange, hits, total, category, onCategoryChange }) {
  return (
    <div className="settings-sticky-head">
      <div className="settings-search">
        <span className="settings-search-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
        <input
          className="settings-search-input"
          type="search"
          value={query}
          placeholder="جستجو در تنظیمات… (مثلاً: پورت، اعلان، DNS)"
          onChange={(e) => onChange(e.target.value)}
          aria-label="جستجو در تنظیمات"
        />
        {query && (
          <>
            <span className={`settings-search-count ${hits ? '' : 'none'}`}>
              {hits ? `${hits} از ${total} بخش` : 'چیزی پیدا نشد'}
            </span>
            <button aria-label="پاک کردن" className="icon-btn ghost settings-search-clear" title="پاک کردن" onClick={() => onChange('')}>
              <Icon name="close" size={13} />
            </button>
          </>
        )}
      </div>
      {!query && (
        <div className="settings-cats" role="tablist" aria-label="دسته‌بندی تنظیمات">
          {SETTINGS_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={category === c.id}
              className={`settings-cat ${category === c.id ? 'active' : ''}`}
              onClick={() => onCategoryChange(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SettingsView({
  settings, connectionState, connectionMode, profiles, appInfo, systemProxy,
  updaterStatus, onCheckForUpdates, onDownloadUpdate, onDownloadAndInstall, onInstallUpdate,
  onCancelUpdateDownload, onCancelAutoInstall, onOpenUpdateFolder,
  shield, shieldProgress, onShieldTune, onShieldCancel, onShieldClear, onShieldManualKey,
  onUpdate, onUpdateChecked, onOpenLogsFolder,
  onExportBackup, onImportBackup, onResetUsage, onResetAllUsage,
  onSystemProxySetDesired, onSystemProxySync, onOpenProxyFolder, onResetNetworkDefaults,
  onResetAllSettings,
  killSwitchBlocking, health, failover,
}) {
  const portsLocked = connectionState !== 'disconnected';
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('general');
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [showAllUsage, setShowAllUsage] = useState(false);
  const viewRef = useRef(null);
  const totalUsage = useMemo(
    () => (profiles || []).reduce((sum, p) => sum + (p.totalBytes || 0), 0),
    [profiles]
  );
  const usedProfiles = useMemo(
    () => (profiles || [])
      .filter((p) => p.totalBytes > 0)
      .sort((a, b) => (b.totalBytes || 0) - (a.totalBytes || 0)),
    [profiles]
  );

  const handleCategoryChange = useCallback((nextCategory) => {
    setCategory(nextCategory);
    viewRef.current?.closest('.settings-pane')?.scrollTo({ top: 0 });
  }, []);

  // Reported by the cards themselves as they decide whether they match, rather
  // than counted by scanning the DOM for them afterwards. The scan was always
  // one keystroke behind: hiding a card is the card's own state, so the pass
  // that hides it does not re-render this component, and the effect doing the
  // counting never ran against the DOM it was describing. See
  // SettingsFilterProvider.
  //
  // Deliberately still not a remount-on-query (a `key`) -- that would throw
  // away the tab, draft and log-feed state living inside the cards on every
  // keystroke.
  const [counts, setCounts] = useState({ hits: 0, total: 0 });
  const handleCounts = useCallback((next) => {
    setCounts((prev) => (prev.hits === next.hits && prev.total === next.total ? prev : next));
  }, []);

  return (
    <div className="settings-view" ref={viewRef}>
      <SettingsSearch
        query={query}
        onChange={setQuery}
        hits={counts.hits}
        total={counts.total}
        category={category}
        onCategoryChange={handleCategoryChange}
      />

      <SettingsFilterProvider query={query} category={category} onCounts={handleCounts}>
        <div className="settings-cards">
          <CategoryGroup category="general" label="عمومی">
            <Section title="اتصال" icon="bolt" description="رفتار برنامه هنگام اجرا و اتصال">
              <Toggle
                label="اجرای خودکار با ویندوز"
                hint={<>برنامه‌ی <bdi dir="ltr">Soul Connection</bdi> هنگام ورود به ویندوز خودکار اجرا می‌شود</>}
                checked={settings.launchOnStartup}
                onChange={(v) => onUpdate({ launchOnStartup: v })}
              />
              <Toggle
                label="اجرای پروکسی محلی هنگام شروع"
                hint="به آخرین سرور فعال، خودکار وصل می‌شود؛ پروکسی سیستم را خودکار روشن نمی‌کند"
                checked={settings.runLocalProxyOnStartup}
                onChange={(v) => onUpdate({ runLocalProxyOnStartup: v })}
              />
              <Toggle
                label="شروع به‌صورت کوچک‌شده"
                hint="پنجره هنگام اجرا نمایش داده نمی‌شود"
                checked={settings.startMinimized}
                onChange={(v) => onUpdate({ startMinimized: v })}
              />
              <Toggle
                label="کوچک‌شدن به Tray"
                hint="با بستن پنجره، برنامه به‌جای خروج، مخفی می‌شود"
                checked={settings.minimizeToTray}
                onChange={(v) => onUpdate({ minimizeToTray: v })}
              />
              <Toggle
                label="بازیابی نشست قبلی"
                hint="آخرین تب، جستجو، مرتب‌سازی و گروه‌های بازشده به همان حالت قبل برمی‌گردند"
                checked={settings.restorePreviousSession}
                onChange={(v) => onUpdate({ restorePreviousSession: v })}
              />
              <Toggle
                label="مرتب‌سازی بر اساس پینگ بعد از تست"
                hint="وقتی پینگ همه‌ی سرورها گرفته شد، فهرست از کمترین پینگ به بیشترین مرتب می‌شود تا سریع‌ترین سرورها بالا باشند"
                checked={settings.sortByPingAfterTest !== false}
                onChange={(v) => onUpdate({ sortByPingAfterTest: v })}
              />
            </Section>

            <Section title="اتصال مجدد خودکار" icon="refresh" description="رفتار برنامه وقتی تانل ناخواسته قطع می‌شود">
              <Toggle
                label="اتصال مجدد خودکار"
                hint="در صورت قطعی ناخواسته‌ی تانل، خودکار تلاش برای وصل‌شدن دوباره"
                checked={settings.autoReconnect}
                onChange={(v) => onUpdate({ autoReconnect: v })}
              />
              <SelectField
                label="تعداد تلاش"
                hint="بعد از این تعداد تلاش ناموفق، برنامه دست می‌کشد و خبر می‌دهد"
                value={settings.reconnectAttempts ?? 5}
                options={RECONNECT_ATTEMPTS}
                disabled={!settings.autoReconnect}
                child
                onChange={(v) => onUpdate({ reconnectAttempts: Number(v) })}
              />
              <SelectField
                label="فاصله‌ی بین تلاش‌ها"
                hint="هر تلاش کمی بیشتر از قبلی صبر می‌کند؛ این عدد گام آن است — کمتر یعنی سریع‌تر، بیشتر یعنی صبورتر"
                value={settings.reconnectDelayMs ?? 2000}
                options={RECONNECT_DELAYS}
                disabled={!settings.autoReconnect}
                child
                onChange={(v) => onUpdate({ reconnectDelayMs: Number(v) })}
              />
            </Section>

            <Section title="اعلان‌ها" icon="info" description="کدام رویدادها روی ویندوز اعلان نشان بدهند">
              <Toggle
                label="نمایش اعلان‌ها"
                hint="با خاموش‌کردن این گزینه، هیچ اعلانی از برنامه نمایش داده نمی‌شود"
                checked={settings.notifications !== false}
                onChange={(v) => onUpdate({ notifications: v })}
              />
              <Toggle
                label="وصل و قطع شدن"
                hint="اتصال موفق، قطعی ناخواسته و تلاش‌های اتصال مجدد"
                checked={settings.notifyConnection !== false}
                disabled={settings.notifications === false}
                child
                onChange={(v) => onUpdate({ notifyConnection: v })}
              />
              <Toggle
                label="تعویض خودکار سرور"
                hint="وقتی سیستم جابه‌جایی خودکار، سرور را عوض می‌کند"
                checked={settings.notifyFailover !== false}
                disabled={settings.notifications === false}
                child
                onChange={(v) => onUpdate({ notifyFailover: v })}
              />
              <Toggle
                label="به‌روزرسانی‌ها"
                hint="انتشار نسخه‌ی جدید و به‌روزرسانی ساب‌اسکریپشن‌ها"
                checked={settings.notifyUpdates !== false}
                disabled={settings.notifications === false}
                child
                onChange={(v) => onUpdate({ notifyUpdates: v })}
              />
              {settings.notifications === false && (
                <p className="setting-hint settings-note">
                  هشدارهای مهم (مثل ناموفق‌بودن Kill Switch) هم نمایش داده نمی‌شوند.
                </p>
              )}
            </Section>

            <Section title="ظاهر و حرکت" icon="sliders" description="جلوه‌های حرکتی رابط کاربری">
              <Toggle
                label="کاهش جلوه‌های حرکتی"
                hint="جلوه‌های محیطی (هاله‌ی دور دکمه، نور پس‌زمینه و درخشش‌های تکرارشونده) خاموش می‌شوند و بقیه‌ی انیمیشن‌ها خیلی کوتاه‌تر اجرا می‌شوند — برای سیستم‌های ضعیف‌تر"
                checked={settings.reduceMotion === true}
                onChange={(v) => onUpdate({ reduceMotion: v })}
              />
              <p className="setting-hint settings-note">
                اگر در خود ویندوز «نمایش انیمیشن‌ها» را خاموش کرده باشی، برنامه بدون نیاز به این کلید هم آن را رعایت می‌کند.
              </p>
            </Section>

            <Section title="ساب‌اسکریپشن" icon="refresh" description="به‌روزرسانی خودکار">
              <SelectField
                label="به‌روزرسانی خودکار ساب‌اسکریپشن‌ها"
                hint="فهرست سرورها در این فاصله‌ها خودکار از منبع تازه گرفته می‌شود"
                value={settings.subAutoUpdateInterval}
                options={INTERVAL_OPTIONS}
                onChange={(v) => onUpdate({ subAutoUpdateInterval: Number(v) })}
              />
            </Section>
          </CategoryGroup>

          <CategoryGroup category="network" label="شبکه و DNS">
            <NetworkSettings
              settings={settings}
              connectionState={connectionState}
              connectionMode={connectionMode}
              systemProxy={systemProxy}
              killSwitchBlocking={killSwitchBlocking}
              onUpdate={onUpdate}
              onUpdateChecked={onUpdateChecked}
              onSystemProxySetDesired={onSystemProxySetDesired}
              onSystemProxySync={onSystemProxySync}
              onOpenProxyFolder={onOpenProxyFolder}
              onResetNetworkDefaults={onResetNetworkDefaults}
            />
          </CategoryGroup>

          <CategoryGroup category="stability" label="پایداری و سپر">
            <FailoverSettings
              settings={settings}
              health={health}
              failover={failover}
              onUpdate={onUpdate}
            />

            <ShieldPanel
              shield={shield}
              mode={settings.shieldMode || 'auto'}
              progress={shieldProgress}
              onTune={onShieldTune}
              onCancel={onShieldCancel}
              onClear={onShieldClear}
              onModeChange={(v) => onUpdate({ shieldMode: v })}
              onManualKeyChange={onShieldManualKey}
            />
          </CategoryGroup>

          <CategoryGroup category="data" label="داده و سیستم">
            <Section title="مصرف داده" icon="database" description="میزان ترافیک مصرفی هر سرور">
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">مجموع مصرف همه‌ی سرورها</span>
                  <span className="setting-hint mono" dir="ltr">{formatBytes(totalUsage)}</span>
                </div>
                <button
                  className="btn icon-inline-btn danger-ghost"
                  onClick={onResetAllUsage}
                  disabled={!totalUsage}
                >
                  <Icon name="trash" size={14} />
                  پاک کردن
                </button>
              </div>
              {usedProfiles.length === 0 && (
                <p className="setting-hint settings-note">
                  هنوز از هیچ سروری ترافیکی عبور نکرده است.
                </p>
              )}
              {(showAllUsage ? usedProfiles : usedProfiles.slice(0, 6)).map((p) => (
                <div className="setting-row" key={p.id}>
                  <div className="setting-text">
                    <span className="setting-label">{p.name || p.address}</span>
                    <span className="setting-hint mono" dir="ltr">{formatBytes(p.totalBytes)}</span>
                  </div>
                  <button aria-label="ریست این سرور" className="icon-btn" title="ریست این سرور" onClick={() => onResetUsage(p.id)}>
                    <Icon name="refresh" size={14} />
                  </button>
                </div>
              ))}
              {usedProfiles.length > 6 && (
                <button
                  type="button"
                  className="settings-expand-btn"
                  onClick={() => setShowAllUsage((v) => !v)}
                >
                  {showAllUsage ? 'نمایش کمتر' : `نمایش همه‌ی ${usedProfiles.length} سرور`}
                </button>
              )}
            </Section>

            <Section title="تاریخچه‌ی نشست‌ها" icon="history" description="نگه‌داشتن سابقه‌ی اتصال‌ها برای گزارش مصرف">
              <Toggle
                label="ثبت تاریخچه‌ی نشست‌ها"
                hint="بعد از بسته‌شدن هر اتصال، یک سطر ذخیره می‌شود: نام سرور، زمان، مدت و حجم مصرف‌شده. هیچ‌وقت از این دستگاه خارج نمی‌شود"
                checked={settings.sessionHistoryEnabled !== false}
                onChange={(v) => onUpdate({ sessionHistoryEnabled: v })}
              />
              <p className="setting-hint settings-note">
                خاموش‌کردن این کلید، تاریخچه‌ی ذخیره‌شده را هم پاک می‌کند — گزارش کامل در صفحه‌ی «مصرف» است.
              </p>
            </Section>

            <Section title="پشتیبان‌گیری" icon="shield" description="ذخیره و بازیابی کانفیگ‌ها و تنظیمات">
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">خروجی گرفتن از کانفیگ‌ها</span>
                  <span className="setting-hint">همه‌ی سرورها، ساب‌اسکریپشن‌ها و تنظیمات را در یک فایل JSON ذخیره کن</span>
                </div>
                <button className="btn icon-inline-btn" onClick={onExportBackup}>
                  <Icon name="arrowDown" size={14} />
                  خروجی
                </button>
              </div>
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">بازیابی از فایل پشتیبان</span>
                  <span className="setting-hint warn">کانفیگ‌های فعلی جایگزین می‌شوند</span>
                </div>
                <button className="btn icon-inline-btn" onClick={onImportBackup} disabled={portsLocked}>
                  <Icon name="arrowUp" size={14} />
                  بازیابی
                </button>
              </div>
            </Section>

            <Section title="لاگ و عیب‌یابی" icon="sliders" description="سطح جزئیات لاگ Xray و محل فایل‌ها">
              <SelectField
                label="سطح لاگ Xray"
                hint="هرچه جزئی‌تر، فایل لاگ سنگین‌تر؛ برای عیب‌یابی «دیباگ» را موقت روشن کن"
                value={settings.xrayLogLevel}
                options={LOG_LEVELS}
                onChange={(v) => onUpdate({ xrayLogLevel: v })}
              />
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">پوشه‌ی لاگ‌ها و کانفیگ فعال</span>
                </div>
                <button className="btn icon-inline-btn" onClick={onOpenLogsFolder}>
                  <Icon name="folder" size={14} />
                  باز کردن
                </button>
              </div>
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">بازگرداندن همه‌ی تنظیمات به پیش‌فرض</span>
                  <span className="setting-hint">
                    همه‌ی تنظیمات این صفحه به حالت اولیه برمی‌گردند. سرورها، ساب‌اسکریپشن‌ها و قوانین مسیریابی دست‌نخورده می‌مانند.
                  </span>
                </div>
                <button
                  className="btn icon-inline-btn danger-ghost"
                  disabled={portsLocked}
                  onClick={() => setConfirmResetAll(true)}
                >
                  <Icon name="refresh" size={14} />
                  بازنشانی
                </button>
              </div>
              {portsLocked && (
                <p className="setting-hint settings-note">برای بازنشانی، اول قطع اتصال کن.</p>
              )}
            </Section>

            <UpdatePanel
              appInfo={appInfo}
              update={updaterStatus}
              mode={settings.autoUpdateMode || 'auto'}
              onCheck={onCheckForUpdates}
              onDownload={onDownloadUpdate}
              onDownloadAndInstall={onDownloadAndInstall}
              onInstallNow={onInstallUpdate}
              onCancelDownload={onCancelUpdateDownload}
              onCancelAuto={onCancelAutoInstall}
              onOpenFolder={onOpenUpdateFolder}
              onModeChange={(v) => onUpdate({ autoUpdateMode: v })}
            />
          </CategoryGroup>

          {query.trim() && counts.total > 0 && counts.hits === 0 && (
            <div className="list-empty">
              <Icon name="search" size={22} />
              <p>تنظیمی با «<bdi>{query.trim()}</bdi>» پیدا نشد</p>
              <button className="btn" onClick={() => setQuery('')}>پاک‌کردن جستجو</button>
            </div>
          )}
        </div>
      </SettingsFilterProvider>

      {confirmResetAll && (
        <ConfirmModal
          title="بازگرداندن تنظیمات به پیش‌فرض"
          message="همه‌ی تنظیمات برنامه (اتصال، شبکه، اعلان‌ها، Kill Switch، جابه‌جایی خودکار و بقیه) به حالت اولیه برمی‌گردند. سرورها، ساب‌اسکریپشن‌ها، قوانین مسیریابی و آمار مصرف حذف نمی‌شوند. ادامه می‌دهی؟"
          confirmLabel="بازنشانی"
          onClose={() => setConfirmResetAll(false)}
          onConfirm={onResetAllSettings}
        />
      )}
    </div>
  );
}
