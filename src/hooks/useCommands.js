import { useMemo } from 'react';

// ---- What the command palette can do ----
//
// One list, built from the domain hooks App already owns, so the palette
// itself decides nothing: it searches this and runs what the user picked.
// That is the same division App keeps everywhere else -- the hooks own the
// actions, the components are presentational -- and it is what stops the
// palette from becoming a second, divergent copy of the app's behaviour.
//
// A command that cannot run RIGHT NOW is not listed at all, rather than
// listed and greyed out. Two reasons, one of them a bug: a disabled row in a
// keyboard-driven list has to be skipped by the arrow keys, by Enter, by the
// "first result is selected" rule and by the scroll-into-view -- four places
// to get wrong for a row nobody wants. And a palette is read as "these are
// your options"; an option that does nothing when chosen is worse than an
// absent one. So "switch to tunnel mode" disappears while a tunnel is up
// (main refuses a mode change mid-connection), and "update every
// subscription" disappears when there are none.
//
// `keywords` carries what a user might TYPE but never SEES: the English name
// of a Persian label, a transliteration, the name of the underlying
// mechanism. It is searched exactly like the title, which is what keeps the
// palette reachable for someone whose keyboard is in the wrong layout.
export default function useCommands({
  main, connection, library, routingActions, settingsActions, systemProxyActions,
  pinger, tab, setTab, setFinderOpen,
}) {
  const {
    profiles, subscriptions, settings, connectionState, connectionMode,
    soulMode, systemProxy, routing, set,
  } = main;

  return useMemo(() => {
    const list = [];
    const add = (cmd) => { if (cmd) list.push(cmd); };

    const connected = connectionState === 'connected';
    const idle = connectionState === 'disconnected';
    const routingMode = routing?.mode || settings?.routingMode || 'proxy';

    // ---- اتصال ----
    const G_CONNECT = 'اتصال';
    add({
      id: 'connection.toggle',
      group: G_CONNECT,
      icon: 'power',
      title: connected || connectionState === 'connecting' ? 'قطع اتصال' : 'اتصال',
      hint: connected ? 'تونل فعال را ببند' : 'به سرور انتخاب‌شده وصل شو',
      keywords: 'connect disconnect vasl ghat وصل شدن قطع کردن',
      run: connection.handleToggleConnect,
    });
    add(connected && {
      id: 'connection.reconnect',
      group: G_CONNECT,
      icon: 'refresh',
      title: 'اتصال مجدد',
      hint: 'تونل را با تنظیمات فعلی دوباره بساز',
      keywords: 'reconnect restart tunnel راه‌اندازی دوباره',
      run: connection.handleReconnect,
    });
    add(profiles.length > 0 && {
      id: 'connection.best',
      group: G_CONNECT,
      icon: 'target',
      title: 'اتصال به بهترین سرور',
      hint: `سنجش و انتخاب از میان ${profiles.length} کانفیگ`,
      keywords: 'best auto select fastest بهترین سریع‌ترین خودکار',
      run: async () => {
        const r = await window.soul.connectBest();
        if (r && r.profile) set.setActiveProfileId(r.profile.id);
      },
    });
    add({
      id: 'connection.soul',
      group: G_CONNECT,
      icon: 'bolt',
      title: soulMode ? 'خروج از سرورهای سول کانکشن' : 'سرورهای سول کانکشن',
      hint: soulMode ? 'بازگشت به انتخاب دستی سرور' : 'استخر آماده — بهترین سرور خودکار انتخاب می‌شود',
      keywords: 'soul pool استخر رایگان',
      run: connection.handleSoulSelect,
    });
    // Main refuses a mode change while anything is connected or connecting, so
    // these exist only in the window where they would actually take effect.
    add(idle && connectionMode !== 'proxy' && {
      id: 'connection.mode.proxy',
      group: G_CONNECT,
      icon: 'globe',
      title: 'حالت پروکسی محلی',
      hint: 'فقط برنامه‌هایی که پروکسی را تنظیم کرده‌اند از تونل رد می‌شوند',
      keywords: 'proxy mode socks http حالت',
      run: () => connection.handleSetMode('proxy'),
    });
    add(idle && connectionMode !== 'tun' && {
      id: 'connection.mode.tun',
      group: G_CONNECT,
      icon: 'shield',
      title: 'حالت تونل سیستمی (TUN)',
      hint: 'تمام ترافیک ویندوز از تونل عبور می‌کند — نیاز به دسترسی مدیر',
      keywords: 'tun tunnel system وی پی ان کامل',
      run: () => connection.handleSetMode('tun'),
    });

    // ---- سرورها ----
    const G_SERVERS = 'سرورها';
    add({
      id: 'servers.finder',
      group: G_SERVERS,
      icon: 'radar',
      title: 'سرور یاب هوشمند',
      hint: 'تست دسته‌جمعی پینگ، پینگ واقعی و سرعت',
      shortcut: 'Ctrl+K',
      keywords: 'finder test speed benchmark جستجو تست سرعت',
      run: () => setFinderOpen(true),
    });
    add(profiles.length > 0 && {
      id: 'servers.pingAll',
      group: G_SERVERS,
      icon: 'signal',
      title: 'پینگ همه‌ی سرورها',
      hint: `سنجش تاخیر ${profiles.length} کانفیگ`,
      keywords: 'ping all sweep پینگ همه',
      run: () => pinger.handlePingAll(profiles.map((p) => p.id)),
    });
    add({
      id: 'servers.add',
      group: G_SERVERS,
      icon: 'plus',
      title: 'افزودن کانفیگ',
      hint: 'لینک، ساب‌اسکریپشن یا ورود دستی',
      keywords: 'add new config subscription افزودن جدید',
      run: library.openAdd,
    });
    add({
      id: 'servers.paste',
      group: G_SERVERS,
      icon: 'copy',
      title: 'افزودن از کلیپ‌بورد',
      hint: 'هرچه کپی کرده‌ای را تشخیص می‌دهد و اضافه می‌کند',
      shortcut: 'Ctrl+V',
      keywords: 'paste clipboard چسباندن',
      run: library.handleAddFromClipboard,
    });
    add(subscriptions.length > 0 && {
      id: 'servers.updateSubs',
      group: G_SERVERS,
      icon: 'refresh',
      title: 'به‌روزرسانی همه‌ی ساب‌اسکریپشن‌ها',
      hint: `${subscriptions.length} ساب‌اسکریپشن`,
      keywords: 'update subscriptions refresh به روز رسانی',
      run: library.handleUpdateAllSubscriptions,
    });

    // ---- مسیریابی ----
    const G_ROUTING = 'مسیریابی';
    const ROUTING_MODES = [
      ['proxy', 'همه از تونل', 'هیچ استثنایی جز شبکه‌ی محلی'],
      ['smart', 'مسیریابی هوشمند', 'قوانین برنامه‌ها و دامنه‌ها تصمیم می‌گیرند'],
      ['direct', 'همه مستقیم', 'تونل بالا می‌ماند ولی ترافیک از آن رد نمی‌شود'],
    ];
    for (const [mode, title, hint] of ROUTING_MODES) {
      add(routingMode !== mode && {
        id: `routing.mode.${mode}`,
        group: G_ROUTING,
        icon: 'filter',
        title: `حالت مسیریابی: ${title}`,
        hint,
        keywords: `routing ${mode} rules قوانین مسیر`,
        run: () => routingActions.handleSetRoutingMode(mode),
      });
    }

    // ---- سیستم ----
    const G_SYSTEM = 'سیستم';
    add({
      id: 'system.proxy',
      group: G_SYSTEM,
      icon: 'globe',
      title: systemProxy.desired ? 'خاموش‌کردن پروکسی سیستم' : 'روشن‌کردن پروکسی سیستم',
      hint: systemProxy.desired
        ? 'ویندوز به تنظیمات قبلی خودش برمی‌گردد'
        : 'مرورگر و برنامه‌های ویندوز از تونل رد می‌شوند',
      keywords: 'system proxy windows internet options پروکسی ویندوز',
      run: () => systemProxyActions.handleSystemProxySetDesired(!systemProxy.desired),
    });
    if (settings) {
      add({
        id: 'system.killSwitch',
        group: G_SYSTEM,
        icon: 'shield',
        title: settings.killSwitchEnabled ? 'غیرفعال‌کردن Kill Switch' : 'فعال‌کردن Kill Switch',
        hint: settings.killSwitchEnabled
          ? 'قطع تونل دیگر اینترنت را مسدود نمی‌کند'
          : 'اگر تونل بیفتد، تمام ترافیک مسدود می‌شود',
        keywords: 'kill switch firewall block قطع اضطراری فایروال',
        danger: !settings.killSwitchEnabled,
        run: () => settingsActions.handleUpdateSettings({ killSwitchEnabled: !settings.killSwitchEnabled }),
      });
      add({
        id: 'system.autoBest',
        group: G_SYSTEM,
        icon: 'target',
        title: settings.autoSelectBestServer
          ? 'خاموش‌کردن انتخاب خودکار بهترین سرور'
          : 'روشن‌کردن انتخاب خودکار بهترین سرور',
        hint: 'تعیین می‌کند دکمه‌ی اتصال خودش سرور را انتخاب کند یا نه',
        keywords: 'auto best select خودکار بهترین',
        run: () => settingsActions.handleUpdateSettings({ autoSelectBestServer: !settings.autoSelectBestServer }),
      });
      add({
        id: 'system.reduceMotion',
        group: G_SYSTEM,
        icon: 'sliders',
        title: settings.reduceMotion ? 'برگرداندن جلوه‌های حرکتی' : 'کاهش جلوه‌های حرکتی',
        hint: 'انیمیشن‌های همیشه‌درحرکت را خاموش می‌کند',
        keywords: 'motion animation reduce حرکت انیمیشن',
        run: () => settingsActions.handleUpdateSettings({ reduceMotion: !settings.reduceMotion }),
      });
    }

    // ---- رفتن به ----
    const G_GO = 'رفتن به';
    const TABS = [
      ['servers', 'کنترل اتصال', 'power'],
      ['routing', 'قوانین مسیریابی', 'filter'],
      ['insights', 'تاریخچه و مصرف', 'history'],
      ['settings', 'تنظیمات', 'settings'],
    ];
    for (const [key, title, icon] of TABS) {
      add(tab !== key && {
        id: `go.${key}`,
        group: G_GO,
        icon,
        title,
        keywords: `go open ${key} باز کردن صفحه`,
        run: () => setTab(key),
      });
    }
    add({
      id: 'go.logs',
      group: G_GO,
      icon: 'folder',
      title: 'باز کردن پوشه‌ی لاگ‌ها',
      keywords: 'logs folder xray لاگ پوشه',
      run: () => window.soul.openLogsFolder(),
    });
    add({
      id: 'go.checkUpdate',
      group: G_GO,
      icon: 'download',
      title: 'بررسی به‌روزرسانی برنامه',
      keywords: 'update check version نسخه به روزرسانی',
      run: () => window.soul.checkForUpdates(),
    });
    add({
      id: 'go.backup',
      group: G_GO,
      icon: 'database',
      title: 'پشتیبان‌گیری از کانفیگ‌ها و تنظیمات',
      keywords: 'backup export save پشتیبان خروجی',
      run: settingsActions.handleExportBackup,
    });

    return list;
  }, [
    profiles, subscriptions, settings, connectionState, connectionMode,
    soulMode, systemProxy, routing, set, connection, library, routingActions,
    settingsActions, systemProxyActions, pinger, tab, setTab, setFinderOpen,
  ]);
}
