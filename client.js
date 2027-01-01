window.__ModuleLoader__.load({
  id: '@gooftoken/dsh-update',
  factory(require) {
    const React = require('react')
    const NS = 'dsh-update'
    const ROUTE_BASE = '/api/dsh-update'
    const STORAGE_KEY = 'dsh-update.last-result'
    const REFRESH_HANDLED_KEY = 'dsh-update.ui-refresh-handled'
    const HMR_RELEASE_POLL_MS = 800
    let hmrGate = null
    let hmrReleaseTimer = null
    let hmrPausedBootId = null

    const DICT_ZH = {
      'tab.label': '全部更新',
      title: '一键更新全部插件',
      intro: '更新第三方 npm 插件到最新稳定版。安装期间当前页面保持旧版界面，不会自动刷新；全部完成后，含 Web 界面的更新只显示一个刷新操作，确认后仅刷新一次，需要重启的更新则另行确认。',
      action: '更新全部',
      'action.busy': '正在更新…',
      'progress.checking': '正在检查更新…',
      'progress.current.checking': '正在检查 {name}…',
      'progress.current.updating': '正在更新 {name}：{from} → {to}',
      'progress.current.updatingUnknown': '正在更新 {name} → {to}',
      'progress.count': '已完成 {completed} / {total}',
      'progress.restarting': '更新已完成，正在重启 DSH…',
      'progress.waiting': '等待 DSH 重新上线，恢复后页面会自动刷新。',
      'summary.updated': '已更新 {count} 个插件',
      'summary.updatedOne': '已更新 1 个插件',
      'summary.partial': '更新完成，{count} 个插件失败',
      'summary.current': '所有插件都是最新版本',
      'summary.empty': '没有可更新的插件',
      'summary.counts': '已更新 {updated} · 已是最新 {upToDate} · 已跳过 {skipped} · 失败 {failed}',
      'restart.hotReloaded': '更新已通过热重载生效。',
      'restart.completed': '全部更新已完成，DSH 已重启。',
      'restart.manual': '请手动重启 DSH 以加载需要重启的更改。',
      'restart.reason.no-exit-hook': '当前环境不支持自动重启，请手动重启 DSH。',
      'restart.reason.desktop': '当前为桌面端运行环境，请使用应用自带的重启功能。',
      'restart.reason.no-entrypoint': '无法确定 DSH 的启动命令，请手动重启。',
      'restart.reason.spawn-failed': '无法自动拉起新的 DSH 进程，请手动重启。',
      'restart.reason.restart-error': '请求重启失败，请手动重启 DSH。',
      'restart.reason.unavailable': '当前环境不可自动重启，请手动重启 DSH。',
      'restart.reason.restart-timeout': 'DSH 没有在预期时间内恢复，请检查进程状态或手动重启。',
      'refresh.completed': 'Web UI 已刷新，更新已生效。',
      'refresh.completedRestartPending': 'Web UI 已刷新，界面更新已生效，仍需重启 DSH。',
      'actions.label': '等待确认的操作',
      'action.refresh.title': '刷新 Web UI 后生效',
      'action.refresh.warning': '刷新WebUI会打断正在进行的压缩操作，但不会打断会话',
      'action.refresh.button': '刷新 Web UI…',
      'action.refresh.prompt': '确认现在刷新 Web UI？',
      'action.refresh.confirm': '确认刷新',
      'action.restart.title': '重启 DSH 后生效',
      'action.restart.warning': '会打断所有会话',
      'action.restart.button': '重启 DSH…',
      'action.restart.prompt': '确认现在重启 DSH？',
      'action.restart.confirm': '确认重启',
      'action.cancel': '取消',
      'item.applied': '已热重载',
      'item.webUiRefresh': '已更新，刷新 Web UI 后生效',
      'item.refreshed': '刷新后已生效',
      'item.restarted': '重启后已生效',
      'item.restart-required': '已更新，等待重启',
      'item.overridden': '已更新（配置被覆盖）',
      'item.updated': '已更新',
      'item.upToDate': '已是最新',
      'item.skipped': '已跳过',
      'item.failed': '失败',
      'reason.not-registry': '非 npm registry 安装，不参与更新',
      'reason.local': '本地安装，不参与自动更新',
      'reason.bundled': '随 DSH 提供，跟随 DSH 版本更新',
      'reason.git': 'Git 安装不参与自动更新',
      'reason.missing': '已安装文件缺失',
      'reason.no-stable-release': '没有兼容当前 DSH 的稳定版本',
      'failure.list-failed': '无法读取插件列表',
      'failure.internal': '更新过程意外中断',
      'failure.version-check-failed': '检查版本失败',
      'failure.version-check-refused': '检查版本失败',
      'failure.update-check-failed': '更新前检查失败，未改动',
      'failure.remove-failed': '移除旧版本失败',
      'failure.install-failed-restored': '新版本安装失败，已恢复旧版本',
      'failure.install-failed': '新版本安装失败',
      'failure.restore-failed': '旧版本恢复失败，请检查插件页',
      'failure.pending-builds': '需要先批准构建脚本',
      'failure.pending-buildsDetail': '请先批准以下构建脚本后重试：{names}',
      'failure.update-failed': '更新失败',
      'error.start': '无法开始更新。',
      'error.network': '网络请求失败，请检查 DSH 是否仍在运行。',
      'error.busy': '已有更新任务正在运行。',
      'error.pendingAction': '请先确认当前的刷新或重启操作。',
      'error.reconnecting': '状态连接中断，正在自动重试…',
      'error.refresh': '无法刷新 Web UI，请手动刷新浏览器页面。',
      'error.restart': '无法执行重启，请稍后重试。',
    }

    const DICT_EN = {
      'tab.label': 'Update all',
      title: 'Update all plugins',
      intro: 'Update third-party npm plugins to their latest stable releases. This page keeps the old interface and is not refreshed automatically while plugins install. After all installations finish, Web-client updates offer a single action that refreshes once when confirmed; updates that need a restart ask separately.',
      action: 'Update all',
      'action.busy': 'Updating…',
      'progress.checking': 'Checking for updates…',
      'progress.current.checking': 'Checking {name}…',
      'progress.current.updating': 'Updating {name}: {from} → {to}',
      'progress.current.updatingUnknown': 'Updating {name} → {to}',
      'progress.count': '{completed} of {total} done',
      'progress.restarting': 'Updates complete. Restarting DSH…',
      'progress.waiting': 'Waiting for DSH to come back; the page will refresh automatically.',
      'summary.updated': '{count} plugins updated',
      'summary.updatedOne': '1 plugin updated',
      'summary.partial': 'Update finished with {count} failed',
      'summary.current': 'All plugins are up to date',
      'summary.empty': 'Nothing to update',
      'summary.counts': 'Updated {updated} · Up to date {upToDate} · Skipped {skipped} · Failed {failed}',
      'restart.hotReloaded': 'Updates are live through hot reload.',
      'restart.completed': 'All updates finished and DSH restarted.',
      'restart.manual': 'Restart DSH manually to load changes that need a restart.',
      'restart.reason.no-exit-hook': 'This environment cannot restart itself; restart DSH manually.',
      'restart.reason.desktop': 'This is a desktop environment; use the app’s own restart action.',
      'restart.reason.no-entrypoint': 'Could not determine how DSH was launched; restart it manually.',
      'restart.reason.spawn-failed': 'Could not start a replacement DSH process; restart it manually.',
      'restart.reason.restart-error': 'The restart request failed; restart DSH manually.',
      'restart.reason.unavailable': 'Automatic restart is unavailable; restart DSH manually.',
      'restart.reason.restart-timeout': 'DSH did not come back in time; check the process or restart it manually.',
      'refresh.completed': 'Web UI refreshed; updates are now live.',
      'refresh.completedRestartPending': 'Web UI refreshed; interface updates are live. DSH still needs a restart.',
      'actions.label': 'Actions awaiting confirmation',
      'action.refresh.title': 'Refresh the Web UI to apply updates',
      'action.refresh.warning': 'Refreshing the Web UI interrupts ongoing compaction, but does not interrupt sessions',
      'action.refresh.button': 'Refresh Web UI…',
      'action.refresh.prompt': 'Refresh the Web UI now?',
      'action.refresh.confirm': 'Confirm refresh',
      'action.restart.title': 'Restart DSH to apply updates',
      'action.restart.warning': 'All sessions will be interrupted',
      'action.restart.button': 'Restart DSH…',
      'action.restart.prompt': 'Restart DSH now?',
      'action.restart.confirm': 'Confirm restart',
      'action.cancel': 'Cancel',
      'item.applied': 'Hot reloaded',
      'item.webUiRefresh': 'Updated, refresh Web UI to apply',
      'item.refreshed': 'Live after Web UI refresh',
      'item.restarted': 'Live after restart',
      'item.restart-required': 'Updated, restart pending',
      'item.overridden': 'Updated (overridden)',
      'item.updated': 'Updated',
      'item.upToDate': 'Up to date',
      'item.skipped': 'Skipped',
      'item.failed': 'Failed',
      'reason.not-registry': 'Not installed from an npm registry; not auto-updated',
      'reason.local': 'Local install; not auto-updated',
      'reason.bundled': 'Bundled with DSH and updated with DSH',
      'reason.git': 'Git installs are not auto-updated',
      'reason.missing': 'Installed files are missing',
      'reason.no-stable-release': 'No stable release compatible with this DSH',
      'failure.list-failed': 'Could not read the plugin list',
      'failure.internal': 'Update stopped unexpectedly',
      'failure.version-check-failed': 'Version check failed',
      'failure.version-check-refused': 'Version check failed',
      'failure.update-check-failed': 'Update check failed; nothing changed',
      'failure.remove-failed': 'Could not remove the old version',
      'failure.install-failed-restored': 'New version failed; previous version restored',
      'failure.install-failed': 'Could not install the new version',
      'failure.restore-failed': 'Rollback failed; check Plugins',
      'failure.pending-builds': 'Build scripts need approval',
      'failure.pending-buildsDetail': 'Approve these build scripts before retrying: {names}',
      'failure.update-failed': 'Update failed',
      'error.start': 'Could not start the update.',
      'error.network': 'Network request failed. Check that DSH is still running.',
      'error.busy': 'Another update batch is already running.',
      'error.pendingAction': 'Confirm the pending refresh or restart first.',
      'error.reconnecting': 'Status connection lost; retrying automatically…',
      'error.refresh': 'Could not refresh the Web UI. Refresh this page manually.',
      'error.restart': 'Could not restart DSH. Try again.',
    }

    const CSS = [
      '.dshu-root{box-sizing:border-box;display:flex;flex-direction:column;gap:16px;width:100%;padding:20px 24px 32px;color:var(--dsw-alias-label-primary,#1f2329);font-family:var(--dsw-font-family,system-ui,sans-serif);font-size:13px;line-height:1.6}',
      '.dshu-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;flex-wrap:wrap}',
      '.dshu-title{margin:0 0 4px;font-size:18px;line-height:1.4;font-weight:600}',
      '.dshu-intro{margin:0;max-width:740px;color:var(--dsw-alias-label-secondary,#5a6169);font-size:12px;line-height:1.65}',
      '.dshu-button{box-sizing:border-box;appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:1px solid transparent;border-radius:var(--dsw-radius-md,12px);padding:0 14px;min-height:36px;background:var(--dsw-alias-button-primary-fill,#4d6bfe);color:var(--dsw-alias-label-primary-foreground,#fff);font-family:inherit;font-size:14px;line-height:22px;font-weight:500;cursor:pointer;white-space:nowrap}',
      '.dshu-button:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#3f5be6)}',
      '.dshu-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}',
      '.dshu-button:disabled{opacity:.55;cursor:not-allowed}',
      '.dshu-button-secondary{border-color:var(--dsw-alias-border-l3,#e3e5e8);background:transparent;color:var(--dsw-alias-label-primary,#1f2329)}',
      '.dshu-button-secondary:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,#f2f3f5)}',
      '.dshu-card{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3,#e3e5e8);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,#fff);padding:14px 16px}',
      '.dshu-actions{display:flex;flex-direction:column;gap:12px}',
      '.dshu-action{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;border-left:3px solid var(--dsw-alias-state-warn-label,#b45309)}',
      '.dshu-action-restart{border-left-color:var(--dsw-alias-state-error-primary,#d64545)}',
      '.dshu-action-copy{min-width:0;flex:1 1 300px}',
      '.dshu-action-title{margin:0 0 3px;font-size:14px;line-height:1.45;font-weight:600}',
      '.dshu-action-warning{margin:0;color:var(--dsw-alias-label-primary,#1f2329);font-size:13px;line-height:1.6;font-weight:500;overflow-wrap:anywhere}',
      '.dshu-action-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dshu-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dshu-confirm-prompt{margin:0;color:var(--dsw-alias-label-primary,#1f2329);font-size:12px;font-weight:500}',
      '.dshu-progress-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}',
      '.dshu-progress-text{margin:0;font-weight:500;overflow-wrap:anywhere}',
      '.dshu-progress-count{margin-left:auto;color:var(--dsw-alias-label-secondary,#5a6169);font-size:12px;white-space:nowrap}',
      '.dshu-progress-track{height:6px;margin-top:10px;border-radius:999px;background:var(--dsw-alias-border-l3,#e3e5e8);overflow:hidden}',
      '.dshu-progress-bar{height:100%;border-radius:inherit;background:var(--dsw-alias-state-business-primary,#4d6bfe);transition:width .25s ease}',
      '.dshu-indeterminate .dshu-progress-bar{width:100%;background:repeating-linear-gradient(90deg,var(--dsw-alias-state-business-primary,#4d6bfe) 0 14px,color-mix(in srgb,var(--dsw-alias-state-business-primary,#4d6bfe) 45%,var(--dsw-alias-bg-layer-1,#fff)) 14px 28px);background-size:28px 100%;animation:dshu-stripes .8s linear infinite}',
      '@keyframes dshu-stripes{to{background-position:28px 0}}',
      '.dshu-progress-note{margin:8px 0 0;color:var(--dsw-alias-label-secondary,#5a6169);font-size:12px}',
      '.dshu-summary-head{display:flex;flex-direction:column;gap:4px}',
      '.dshu-summary-title{margin:0;font-size:15px;line-height:1.45;font-weight:600}',
      '.dshu-summary-line{margin:0;color:var(--dsw-alias-label-secondary,#5a6169);font-size:12px;line-height:1.6;overflow-wrap:anywhere}',
      '.dshu-summary-line.dshu-warning{color:var(--dsw-alias-label-primary,#1f2329);font-weight:500}',
      '.dshu-summary-line.dshu-error-text{color:var(--dsw-alias-label-primary,#1f2329)}',
      '.dshu-banner{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 38%,transparent);border-radius:8px;padding:10px 12px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 10%,transparent);color:var(--dsw-alias-label-primary,#1f2329);font-weight:500;font-size:12px;overflow-wrap:anywhere}',
      '.dshu-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}',
      '.dshu-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;column-gap:12px;row-gap:3px;padding:10px 0;border-top:1px solid var(--dsw-alias-border-l3,#e3e5e8)}',
      '.dshu-item:first-child{border-top:0;padding-top:0}',
      '.dshu-item:last-child{padding-bottom:0}',
      '.dshu-item-main{min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.dshu-name{font-weight:500;overflow-wrap:anywhere}',
      '.dshu-version{font:11px/1.5 var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);color:var(--dsw-alias-label-secondary,#5a6169);overflow-wrap:anywhere}',
      '.dshu-tag{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;align-self:start;justify-self:end;min-height:19px;max-width:min(100%,18rem);padding:1px 8px;border:0;border-radius:999px;font-size:11px;font-weight:500;line-height:17px;text-align:center;overflow-wrap:anywhere;background:color-mix(in srgb,var(--dsw-alias-label-secondary,#5a6169) 10%,transparent);color:var(--dsw-alias-label-secondary,#5a6169)}',
      '.dshu-tag-success{color:var(--dsw-alias-label-primary,#1f2329);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#15803d) 12%,transparent)}',
      '.dshu-tag-warning{color:var(--dsw-alias-label-primary,#1f2329);background:color-mix(in srgb,var(--dsw-alias-state-warn-label,#b45309) 14%,transparent)}',
      '.dshu-tag-error{color:var(--dsw-alias-label-primary,#1f2329);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 12%,transparent)}',
      '.dshu-detail{grid-column:1/-1;margin:2px 0 0;color:var(--dsw-alias-label-secondary,#5a6169);font-size:12px;line-height:1.55;overflow-wrap:anywhere}',
      '.dshu-detail-error{color:var(--dsw-alias-label-primary,#1f2329);font-weight:500}',
      '@media (max-width:640px){.dshu-root{padding:14px 12px 24px}.dshu-button{width:100%}.dshu-item{grid-template-columns:minmax(0,1fr)}.dshu-tag{justify-self:start;text-align:left;max-width:100%}}',
      '@media (prefers-reduced-motion:reduce){.dshu-progress-bar{transition:none}.dshu-indeterminate .dshu-progress-bar{animation:none}}',
    ].join('\n')

    function preferredLanguage() {
      try {
        return String(window.navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
      } catch {
        return 'en'
      }
    }

    function interpolate(template, params) {
      if (params === null || params === undefined || typeof params !== 'object') return template
      return template.replace(/\{(\w+)\}/g, (match, name) => Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match)
    }

    function makeTranslator(locale) {
      const dictionary = locale === 'zh' ? DICT_ZH : DICT_EN
      return function translateKey(key, params) {
        const template = Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : (Object.prototype.hasOwnProperty.call(DICT_EN, key) ? DICT_EN[key] : key)
        return interpolate(template, params)
      }
    }

    let fallbackTranslate = makeTranslator(preferredLanguage())
    let boundTranslate = null

    function t(key, params) {
      if (boundTranslate !== null) {
        try {
          const value = boundTranslate(key, params)
          if (typeof value === 'string' && value !== '' && value !== key) return interpolate(value, params)
        } catch {
          // Fall back to the bundle's own dictionary until the locale service is available.
        }
      }
      return fallbackTranslate(key, params)
    }

    function isActive(job) {
      return job !== null && typeof job === 'object' && (job.phase === 'checking' || job.phase === 'updating' || job.phase === 'restarting')
    }

    function retryDelay(failures) {
      return Math.min(4000, 500 * 2 ** Math.min(Math.max(failures, 1) - 1, 3))
    }

    function needsUiRefresh(job) {
      return job?.uiRefresh?.needed === true && job.uiRefresh.outcome === 'pending'
    }

    function needsRestart(job) {
      return job?.restart?.needed === true && job.restart.outcome === 'pending'
    }

    function withUiRefreshCompleted(job) {
      return { ...job, uiRefresh: { ...(job.uiRefresh ?? {}), needed: true, outcome: 'refreshed' } }
    }

    function shouldHoldUiModules(job) {
      return isActive(job) || (job?.phase === 'done' && needsUiRefresh(job))
    }

    function createHmrGate(entries) {
      if (entries === null || typeof entries !== 'object' || typeof entries.sync !== 'function' || typeof entries.reload !== 'function') return null
      const originalSync = entries.sync
      const originalReload = entries.reload
      let paused = false
      let hasGraph = false
      let queuedGraph
      const queuedReloads = new Map()
      const wrappedSync = function (graph) {
        if (!paused) return originalSync.call(entries, graph)
        hasGraph = true
        queuedGraph = graph
        return Promise.resolve()
      }
      const wrappedReload = function (id, rev) {
        if (!paused) return originalReload.call(entries, id, rev)
        queuedReloads.set(id, rev)
        return Promise.resolve()
      }
      entries.sync = wrappedSync
      entries.reload = wrappedReload
      return {
        pause() { paused = true },
        isPaused() { return paused },
        async release({ discard = false } = {}) {
          if (!paused) return
          paused = false
          const graph = queuedGraph
          const hadGraph = hasGraph
          const reloads = [...queuedReloads]
          queuedGraph = undefined
          hasGraph = false
          queuedReloads.clear()
          if (discard) return
          if (hadGraph) await originalSync.call(entries, graph)
          for (const [id, rev] of reloads) await originalReload.call(entries, id, rev)
        },
        restore() {
          if (paused) return false
          if (entries.sync === wrappedSync) entries.sync = originalSync
          if (entries.reload === wrappedReload) entries.reload = originalReload
          return true
        },
      }
    }

    function stopHmrReleaseWatch() {
      if (hmrReleaseTimer !== null) {
        clearTimeout(hmrReleaseTimer)
        hmrReleaseTimer = null
      }
      hmrPausedBootId = null
    }

    function releaseUiModules({ discard = false } = {}) {
      stopHmrReleaseWatch()
      const gate = hmrGate
      if (gate === null || !gate.isPaused()) return Promise.resolve()
      return gate.release({ discard }).catch((error) => {
        console.error('dsh-update: deferred Web UI updates could not be applied', error)
      })
    }

    function watchHmrRelease() {
      if (hmrGate === null || !hmrGate.isPaused() || hmrReleaseTimer !== null) return
      const tick = async () => {
        hmrReleaseTimer = null
        if (hmrGate === null || !hmrGate.isPaused()) return
        let answer
        try {
          answer = await statusRequest()
        } catch {
          if (hmrGate !== null && hmrGate.isPaused()) hmrReleaseTimer = setTimeout(tick, 1500)
          return
        }
        if (hmrGate === null || !hmrGate.isPaused()) return
        if (answer?.bootId === hmrPausedBootId && shouldHoldUiModules(answer?.job)) {
          hmrReleaseTimer = setTimeout(tick, HMR_RELEASE_POLL_MS)
          return
        }
        void releaseUiModules({ discard: answer?.bootId !== hmrPausedBootId })
      }
      hmrReleaseTimer = setTimeout(tick, HMR_RELEASE_POLL_MS)
    }

    function armHmrReleaseWatch(bootId) {
      if (hmrGate === null || !hmrGate.isPaused() || typeof bootId !== 'string') return
      hmrPausedBootId = bootId
      watchHmrRelease()
    }

    function pauseUiModules(bootId) {
      if (hmrGate === null) return
      hmrGate.pause()
      if (typeof bootId === 'string') armHmrReleaseWatch(bootId)
    }

    function refreshGuardKey(bootId, jobId) {
      return `${bootId}:${jobId}`
    }

    function wasRefreshHandled(key) {
      try { return window.sessionStorage.getItem(REFRESH_HANDLED_KEY) === key } catch { return false }
    }

    function markRefreshHandled(key) {
      try { window.sessionStorage.setItem(REFRESH_HANDLED_KEY, key) } catch { /* best effort */ }
    }

    function loadSavedJob() {
      try {
        const raw = window.sessionStorage.getItem(STORAGE_KEY)
        if (typeof raw !== 'string') return null
        const job = JSON.parse(raw)
        return job !== null && typeof job === 'object' && job.phase === 'done' && Array.isArray(job.items) ? job : null
      } catch {
        return null
      }
    }

    function saveJob(job) {
      try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(job)) } catch { /* storage may be unavailable or full */ }
    }

    function clearSavedJob() {
      try { window.sessionStorage.removeItem(STORAGE_KEY) } catch { /* storage may be unavailable */ }
    }

    class HostError extends Error {
      constructor(code, message, status = 0, payload = null) {
        super(message)
        this.name = 'HostError'
        this.code = code
        this.status = status
        this.payload = payload
      }
    }

    async function request(action, init, fetchImpl) {
      const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
      if (doFetch === undefined) throw new HostError('network', 'fetch is unavailable')
      let response
      try {
        response = await doFetch(`${ROUTE_BASE}/${action}`, init)
      } catch (error) {
        throw new HostError('network', error instanceof Error ? error.message : String(error))
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new HostError(`http-${response.status}`, `HTTP ${response.status}`, response.status)
      }
      if (!response.ok || payload?.ok === false) {
        const code = typeof payload?.code === 'string' ? payload.code : `http-${response.status}`
        const message = typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`
        throw new HostError(code, message, response.status, payload)
      }
      return payload
    }

    function startRequest(fetchImpl) {
      return request('start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        cache: 'no-store',
      }, fetchImpl)
    }

    function statusRequest(fetchImpl) {
      return request('status', { method: 'GET', cache: 'no-store' }, fetchImpl)
    }

    function restartRequest(jobId, fetchImpl) {
      return request('restart', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
        cache: 'no-store',
      }, fetchImpl)
    }

    function refreshRequest(jobId, fetchImpl) {
      return request('refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
        cache: 'no-store',
      }, fetchImpl)
    }

    function startErrorMessage(error, translate = t) {
      if (error instanceof HostError && error.code === 'network') return translate('error.network')
      if (error instanceof HostError && error.code === 'BUSY') return translate('error.busy')
      if (error instanceof HostError && error.code === 'ACTION_PENDING') return translate('error.pendingAction')
      const detail = error instanceof Error && error.message !== '' ? error.message : ''
      return detail === '' ? translate('error.start') : `${translate('error.start')} ${detail}`
    }

    function restartErrorMessage(error, translate = t) {
      if (error instanceof HostError && error.code === 'network') return translate('error.network')
      const detail = error instanceof Error && error.message !== '' ? error.message : ''
      return detail === '' ? translate('error.restart') : `${translate('error.restart')} ${detail}`
    }

    function progressModel(job, translate = t) {
      const total = Number.isFinite(job?.total) ? job.total : 0
      const completed = Number.isFinite(job?.completed) ? job.completed : 0
      const current = job?.current ?? null
      let text = translate('progress.checking')
      if (job?.phase === 'restarting') text = translate('progress.restarting')
      else if (current?.action === 'checking' && typeof current.name === 'string') text = translate('progress.current.checking', { name: current.name })
      else if (current?.action === 'updating' && typeof current.name === 'string') {
        text = typeof current.from === 'string'
          ? translate('progress.current.updating', { name: current.name, from: current.from, to: current.to })
          : translate('progress.current.updatingUnknown', { name: current.name, to: current.to })
      }
      const percent = job?.phase === 'restarting' ? 100 : total > 0 ? Math.min(100, Math.round(completed / total * 100)) : 0
      return {
        text,
        count: job?.phase === 'restarting' ? '' : translate('progress.count', { completed, total }),
        percent,
        indeterminate: job?.phase !== 'restarting' && total === 0,
      }
    }

    function failureLabel(item, translate = t) {
      const key = `failure.${item.code}`
      const label = translate(key)
      return label === key ? translate('failure.update-failed') : label
    }

    function itemPresentation(item, translate = t, restartCompleted = false, refreshCompleted = false) {
      if (item.status === 'updated') {
        if (item.application === 'applied') {
          if (item.webClient === true) {
            if (restartCompleted) return { label: translate('item.restarted'), tone: 'success', detail: null }
            if (refreshCompleted) return { label: translate('item.refreshed'), tone: 'success', detail: null }
            return { label: translate('item.webUiRefresh'), tone: 'warning', detail: null }
          }
          return { label: translate('item.applied'), tone: 'success', detail: null }
        }
        if (restartCompleted && item.application === 'restart-required') return { label: translate('item.restarted'), tone: 'success', detail: null }
        if (item.application === 'restart-required') return { label: translate('item.restart-required'), tone: 'warning', detail: null }
        if (item.application === 'overridden') return { label: translate('item.overridden'), tone: 'warning', detail: null }
        return { label: translate('item.updated'), tone: 'success', detail: null }
      }
      if (item.status === 'up-to-date') return { label: translate('item.upToDate'), tone: 'muted', detail: null }
      if (item.status === 'skipped') {
        const reasonKey = `reason.${item.reason}`
        const detail = translate(reasonKey)
        return { label: translate('item.skipped'), tone: 'muted', detail: detail === reasonKey ? null : detail }
      }
      if (item.status === 'failed') {
        const label = failureLabel(item, translate)
        let detail = typeof item.detail === 'string' && item.detail !== '' ? item.detail : null
        if (item.code === 'pending-builds' && Array.isArray(item.pendingBuilds) && item.pendingBuilds.length > 0) {
          const scripts = translate('failure.pending-buildsDetail', { names: item.pendingBuilds.join(', ') })
          detail = detail === null ? scripts : `${scripts} (${detail})`
        }
        return { label, tone: 'error', detail }
      }
      return { label: typeof item.status === 'string' ? item.status : '', tone: 'muted', detail: null }
    }

    function itemVersion(item) {
      if (typeof item.from === 'string' || typeof item.to === 'string') return `${item.from ?? '?'} → ${item.to ?? '?'}`
      return typeof item.version === 'string' && item.version !== '' ? item.version : null
    }

    function summaryModel(job, translate = t) {
      const items = Array.isArray(job?.items) ? job.items : []
      const completedWithoutDetails = job?.restart?.outcome === 'restart-completed' && job.restart.completedWithoutDetails === true
      const counts = { updated: 0, upToDate: 0, skipped: 0, failed: 0 }
      for (const item of items) {
        if (item?.status === 'updated') counts.updated++
        else if (item?.status === 'up-to-date') counts.upToDate++
        else if (item?.status === 'skipped') counts.skipped++
        else if (item?.status === 'failed') counts.failed++
      }
      let headline
      if (job?.error?.code) headline = translate(`failure.${job.error.code}`)
      else if (completedWithoutDetails) headline = translate('restart.completed')
      else if (counts.failed > 0) headline = translate('summary.partial', { count: counts.failed })
      else if (counts.updated > 0) headline = counts.updated === 1 ? translate('summary.updatedOne') : translate('summary.updated', { count: counts.updated })
      else if (counts.upToDate > 0 && counts.skipped === 0) headline = translate('summary.current')
      else headline = translate('summary.empty')

      let errorMessage = null
      if (job?.error?.code) errorMessage = typeof job.error.detail === 'string' && job.error.detail !== '' ? job.error.detail : null
      let restartMessage = null
      let restartTone = 'muted'
      if (job?.restart?.outcome === 'hot-reloaded') restartMessage = translate('restart.hotReloaded')
      else if (job?.restart?.outcome === 'restart-completed' && !completedWithoutDetails) restartMessage = translate('restart.completed')
      else if (job?.restart?.outcome === 'manual') {
        const reasonKey = `restart.reason.${job.restart.reason ?? 'unavailable'}`
        const localizedReason = translate(reasonKey)
        const base = localizedReason === reasonKey ? translate('restart.reason.unavailable') : localizedReason
        restartMessage = typeof job.restart.detail === 'string' && job.restart.detail !== '' ? `${base} (${job.restart.detail})` : base
        restartTone = 'warning'
      }
      let refreshMessage = null
      let refreshTone = 'muted'
      if (job?.restart?.outcome !== 'restart-completed') {
        if (job?.uiRefresh?.outcome === 'refreshed') {
          refreshMessage = translate(job?.restart?.needed === true ? 'refresh.completedRestartPending' : 'refresh.completed')
        }
      }
      return {
        headline,
        counts,
        countsLine: items.length > 0 ? translate('summary.counts', counts) : null,
        errorMessage,
        restartMessage,
        restartTone,
        refreshMessage,
        refreshTone,
      }
    }

    function h(type, props, ...children) {
      return React.createElement(type, props, ...children)
    }

    function UpdatePanel() {
      const [job, setJob] = React.useState(loadSavedJob)
      const [busy, setBusy] = React.useState(false)
      const [tracking, setTracking] = React.useState(null)
      const [restarting, setRestarting] = React.useState(false)
      const [confirming, setConfirming] = React.useState(null)
      const [restartBusy, setRestartBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const jobRef = React.useRef(job)
      const aliveRef = React.useRef(true)
      const bootIdRef = React.useRef(null)
      const refreshTriggerRef = React.useRef(null)
      const restartTriggerRef = React.useRef(null)
      const confirmCancelRef = React.useRef(null)
      const focusReturnRef = React.useRef(null)
      jobRef.current = job

      const finishJob = (next, bootId) => {
        bootIdRef.current = bootId
        const alreadyRefreshed = needsUiRefresh(next) && typeof bootId === 'string'
          && wasRefreshHandled(refreshGuardKey(bootId, next.jobId))
        const settled = alreadyRefreshed ? withUiRefreshCompleted(next) : next
        setJob(settled)
        jobRef.current = settled
        saveJob(settled)
        setTracking(null)
        setRestarting(false)
        setRestartBusy(false)
        if (!needsUiRefresh(settled)) void releaseUiModules()
      }

      React.useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      React.useEffect(() => {
        if (confirming !== null) {
          focusReturnRef.current = confirming
          confirmCancelRef.current?.focus?.()
          return
        }
        const previous = focusReturnRef.current
        focusReturnRef.current = null
        if (previous === 'refresh') refreshTriggerRef.current?.focus?.()
        else if (previous === 'restart') restartTriggerRef.current?.focus?.()
      }, [confirming])

      React.useEffect(() => {
        let cancelled = false
        statusRequest().then((answer) => {
          if (cancelled || !aliveRef.current) return
          if (typeof answer?.bootId === 'string') bootIdRef.current = answer.bootId
          const current = answer?.job
          if (current === null || typeof current !== 'object' || current.phase === 'idle') return
          if (isActive(current)) {
            pauseUiModules(answer.bootId)
            setJob(current)
            jobRef.current = current
            if (current.phase === 'restarting') setRestarting(true)
            setTracking({ bootId: answer.bootId, jobId: current.jobId })
          } else if (current.phase === 'done') {
            finishJob(current, answer.bootId)
          }
        }).catch(() => {  })
        return () => { cancelled = true }
      }, [])

      React.useEffect(() => {
        if (tracking === null) return undefined
        let cancelled = false
        let timer = null
        let failures = 0
        let restartSeen = restarting
        let restartDeadline = restartSeen ? Date.now() + 45000 : 0
        const poll = async () => {
          try {
            const answer = await statusRequest()
            if (cancelled) return
            if (failures >= 3) setError(null)
            failures = 0
            if (answer.bootId !== tracking.bootId) {
              const previous = jobRef.current
              if (previous !== null && typeof previous === 'object') {
                const planned = previous.restart?.needed === true || previous.phase === 'restarting'
                if (planned || isActive(previous)) {
                  const detailsLost = !planned
                  saveJob({
                    ...previous, ...(detailsLost ? { items: [], completed: 0, total: 0 } : {}),
                    phase: 'done', finishedAt: new Date().toISOString(), current: null,
                    restart: { ...(previous.restart ?? {}), needed: true, outcome: 'restart-completed', ...(detailsLost ? { completedWithoutDetails: true } : {}) },
                    uiRefresh: previous.uiRefresh?.needed === true ? { ...previous.uiRefresh, outcome: 'refreshed' } : (previous.uiRefresh ?? { needed: false, requiredBy: [], outcome: 'none' }),
                  })
                }
              }
              setTracking(null)
              setRestarting(false)
              void releaseUiModules({ discard: true })
              if (typeof window.location.reload === 'function') window.location.reload()
              return
            }
            const next = answer.job
            if (next === null || typeof next !== 'object') throw new HostError('http-500', 'missing job')
            if (next.jobId !== tracking.jobId && next.phase !== 'idle') {
              if (isActive(next)) {
                setJob(next)
                jobRef.current = next
                if (next.phase === 'restarting') setRestarting(true)
                setTracking({ bootId: tracking.bootId, jobId: next.jobId })
              } else if (next.phase === 'done') finishJob(next, tracking.bootId)
              return
            }
            setJob(next)
            jobRef.current = next
            if (next.phase === 'restarting') {
              if (!restartSeen) { restartSeen = true; restartDeadline = Date.now() + 45000; setRestarting(true) }
              timer = setTimeout(poll, 500)
              return
            }
            if (next.phase === 'done' || next.phase === 'idle') {
              if (next.phase === 'done') finishJob(next, tracking.bootId)
              else { setTracking(null); setRestarting(false); void releaseUiModules({ discard: true }) }
              return
            }
            timer = setTimeout(poll, 250)
          } catch {
            if (cancelled) return
            failures++
            if (restartSeen) {
              if (Date.now() >= restartDeadline) {
                const stalled = {
                  ...(jobRef.current ?? {}), phase: 'done', current: null,
                  restart: { ...(jobRef.current?.restart ?? {}), needed: true, outcome: 'manual', reason: 'restart-timeout' },
                }
                setJob(stalled)
                jobRef.current = stalled
                saveJob(stalled)
                setTracking(null)
                setRestarting(false)
                setRestartBusy(false)
                setError(t('error.network'))
                return
              }
              timer = setTimeout(poll, 1000)
              return
            }
            if (failures >= 3) setError(t('error.reconnecting'))
            timer = setTimeout(poll, retryDelay(failures))
          }
        }
        void poll()
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [tracking])

      const active = isActive(job)

      const confirmRefresh = async () => {
        const current = jobRef.current
        const bootId = bootIdRef.current
        if (!needsUiRefresh(current) || restartBusy) return
        if (typeof bootId !== 'string' || typeof window.location.reload !== 'function') {
          setError(t('error.refresh'))
          return
        }
        setRestartBusy(true)
        setError(null)
        setConfirming(null)
        try {
          const answer = await refreshRequest(current.jobId)
          if (!aliveRef.current) return
          const next = answer?.job ?? withUiRefreshCompleted(current)
          const nextBootId = typeof answer?.bootId === 'string' ? answer.bootId : bootId
          bootIdRef.current = nextBootId
          markRefreshHandled(refreshGuardKey(nextBootId, current.jobId))
          setJob(next)
          jobRef.current = next
          saveJob(next)
          stopHmrReleaseWatch()
          window.location.reload()
        } catch {
          if (aliveRef.current) setError(t('error.refresh'))
        } finally {
          if (aliveRef.current) setRestartBusy(false)
        }
      }

      const confirmRestart = async () => {
        const current = jobRef.current
        const bootId = bootIdRef.current
        if (restartBusy || !needsRestart(current)) return
        setRestartBusy(true)
        setError(null)
        setConfirming(null)
        try {
          const answer = await restartRequest(current.jobId)
          if (!aliveRef.current) return
          const next = answer?.job
          if (typeof answer?.bootId !== 'string' || next === null || typeof next !== 'object') {
            throw new HostError('http-500', 'missing restart answer')
          }
          bootIdRef.current = answer.bootId
          if (next.phase === 'restarting') {
            setJob(next)
            jobRef.current = next
            setRestarting(true)
            setTracking({ bootId: answer.bootId, jobId: next.jobId })
          } else if (next.phase === 'done') {
            finishJob(next, answer.bootId)
          } else {
            throw new HostError('http-500', 'unexpected restart state')
          }
        } catch (caught) {
          if (!aliveRef.current) return
          if (caught instanceof HostError && caught.code === 'network' && typeof bootId === 'string') {
            const optimistic = { ...current, phase: 'restarting', restart: { ...current.restart, outcome: 'restarting' } }
            setJob(optimistic)
            jobRef.current = optimistic
            setRestarting(true)
            setTracking({ bootId, jobId: current.jobId })
          } else {
            setError(restartErrorMessage(caught))
          }
        } finally {
          if (aliveRef.current) setRestartBusy(false)
        }
      }

      const start = async () => {
        if (busy || active || tracking !== null) return
        pauseUiModules()
        setBusy(true)
        setError(null)
        setRestarting(false)
        setConfirming(null)
        setRestartBusy(false)
        clearSavedJob()
        try {
          const answer = await startRequest()
          const running = answer?.job
          if (typeof answer?.bootId === 'string' && isActive(running)) armHmrReleaseWatch(answer.bootId)
          if (!aliveRef.current) return
          if (typeof answer?.bootId === 'string') bootIdRef.current = answer.bootId
          setJob(answer.job)
          jobRef.current = answer.job
          if (isActive(answer.job)) {
            if (answer.job.phase === 'restarting') setRestarting(true)
            setTracking({ bootId: answer.bootId, jobId: answer.job.jobId })
          } else if (answer.job.phase === 'done') {
            finishJob(answer.job, answer.bootId)
          }
        } catch (caught) {
          const busy = caught instanceof HostError && caught.code === 'BUSY' && caught.payload?.job && typeof caught.payload?.bootId === 'string'
          if (busy && isActive(caught.payload.job)) armHmrReleaseWatch(caught.payload.bootId)
          else void releaseUiModules()
          if (!aliveRef.current) return
          if (busy) {
            bootIdRef.current = caught.payload.bootId
            const running = caught.payload.job
            setJob(running)
            jobRef.current = running
            if (running.phase === 'restarting') setRestarting(true)
            if (isActive(running)) setTracking({ bootId: caught.payload.bootId, jobId: running.jobId })
            setError(t('error.busy'))
            return
          }
          setError(startErrorMessage(caught))
        } finally {
          if (aliveRef.current) setBusy(false)
        }
      }

      const progress = active ? progressModel(job) : null
      const summary = job?.phase === 'done' ? summaryModel(job) : null
      const items = Array.isArray(job?.items) ? job.items : []
      const refreshCompleted = job?.uiRefresh?.outcome === 'refreshed'

      const actionCard = (kind, titleKey, warningKey, buttonKey, promptKey, confirmKey, onConfirm) => {
        const warningId = `dshu-action-warning-${kind}`
        return h('section', {
          key: kind,
          className: `dshu-card dshu-action${kind === 'restart' ? ' dshu-action-restart' : ''}`,
          'data-testid': `dshu-action-${kind}`,
        },
          h('div', { className: 'dshu-action-copy' },
            h('h4', { className: 'dshu-action-title' }, t(titleKey)),
            h('p', { id: warningId, className: 'dshu-action-warning' }, t(warningKey))),
          h('div', { className: 'dshu-action-controls' },
            confirming === kind
              ? h('div', {
                className: 'dshu-confirm', role: 'group', 'aria-label': t(promptKey),
                onKeyDown: (event) => {
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  event.stopPropagation()
                  setConfirming(null)
                },
              },
                h('p', { className: 'dshu-confirm-prompt' }, t(promptKey)),
                h('button', {
                  type: 'button', className: 'dshu-button dshu-confirm-confirm', disabled: restartBusy,
                  'aria-describedby': warningId, onClick: () => { void onConfirm() },
                }, t(confirmKey)),
                h('button', {
                  ref: confirmCancelRef, type: 'button', className: 'dshu-button dshu-button-secondary dshu-confirm-cancel',
                  disabled: restartBusy, 'aria-describedby': warningId, onClick: () => setConfirming(null),
                }, t('action.cancel')))
              : h('button', {
                ref: kind === 'refresh' ? refreshTriggerRef : restartTriggerRef,
                type: 'button', className: 'dshu-button', disabled: restartBusy,
                onClick: () => setConfirming(kind),
              }, t(buttonKey))))
      }

      const actionCards = []
      if (job?.phase === 'done' && needsUiRefresh(job)) {
        actionCards.push(actionCard('refresh', 'action.refresh.title', 'action.refresh.warning', 'action.refresh.button', 'action.refresh.prompt', 'action.refresh.confirm', confirmRefresh))
      }
      if (job?.phase === 'done' && needsRestart(job)) {
        actionCards.push(actionCard('restart', 'action.restart.title', 'action.restart.warning', 'action.restart.button', 'action.restart.prompt', 'action.restart.confirm', confirmRestart))
      }

      return h('div', { className: 'dshu-root', 'data-testid': 'dsh-update-panel' },
        h('div', { className: 'dshu-head' },
          h('div', null,
            h('h2', { className: 'dshu-title' }, t('title')),
            h('p', { className: 'dshu-intro' }, t('intro'))),
          h('button', {
            type: 'button', className: 'dshu-button', disabled: busy || active || restartBusy || actionCards.length > 0,
            'aria-busy': busy || active || restartBusy, onClick: () => { void start() },
          }, busy || active ? t('action.busy') : t('action'))),
        error !== null ? h('div', { className: 'dshu-banner', role: 'alert' }, error) : null,
        progress !== null ? h('section', { className: 'dshu-card', role: 'status', 'aria-live': 'polite' },
          h('div', { className: 'dshu-progress-head' },
            h('p', { className: 'dshu-progress-text' }, progress.text),
            progress.count !== '' ? h('span', { className: 'dshu-progress-count' }, progress.count) : null),
          h('div', {
            className: `dshu-progress-track${progress.indeterminate ? ' dshu-indeterminate' : ''}`,
            role: 'progressbar', 'aria-label': progress.text, 'aria-valuemin': 0, 'aria-valuemax': 100,
            ...(progress.indeterminate ? {} : { 'aria-valuenow': progress.percent }),
          }, h('div', { className: 'dshu-progress-bar', style: progress.indeterminate ? undefined : { width: `${progress.percent}%` } })),
          restarting && job?.phase === 'restarting' ? h('p', { className: 'dshu-progress-note' }, t('progress.waiting')) : null) : null,
        summary !== null ? h('section', { className: 'dshu-card dshu-summary', role: 'status', 'aria-live': 'polite' },
          h('div', { className: 'dshu-summary-head' },
            h('h3', { className: 'dshu-summary-title' }, summary.headline),
            summary.restartMessage !== null ? h('p', { className: `dshu-summary-line${summary.restartTone === 'warning' ? ' dshu-warning' : ''}` }, summary.restartMessage) : null,
            summary.refreshMessage !== null ? h('p', { className: `dshu-summary-line${summary.refreshTone === 'warning' ? ' dshu-warning' : ''}` }, summary.refreshMessage) : null,
            summary.errorMessage !== null ? h('p', { className: 'dshu-summary-line dshu-error-text' }, summary.errorMessage) : null,
            summary.countsLine !== null ? h('p', { className: 'dshu-summary-line' }, summary.countsLine) : null)) : null,
        actionCards.length > 0 ? h('div', { className: 'dshu-actions', role: 'region', 'aria-label': t('actions.label') }, ...actionCards) : null,
        items.length > 0 ? h('section', { className: 'dshu-card' },
          h('ul', { className: 'dshu-list', 'aria-label': t('tab.label') }, items.map((item, index) => {
            const presentation = itemPresentation(item, t, job?.restart?.outcome === 'restart-completed', refreshCompleted)
            const version = itemVersion(item)
            return h('li', { key: `${item.name}:${index}`, className: 'dshu-item' },
              h('div', { className: 'dshu-item-main' },
                h('span', { className: 'dshu-name' }, item.name),
                version !== null ? h('span', { className: 'dshu-version' }, version) : null),
              h('span', { className: `dshu-tag dshu-tag-${presentation.tone}` }, presentation.label),
              presentation.detail !== null ? h('p', { className: `dshu-detail${presentation.tone === 'error' ? ' dshu-detail-error' : ''}` }, presentation.detail) : null)
          }))) : null)
    }

    function apply(ctx) {
      const modules = (typeof ctx.get === 'function' ? ctx.get('modules') : undefined) ?? ctx.modules
      hmrGate = createHmrGate(modules?.entries)
      if (hmrGate !== null) {
        ctx.effect(() => () => {
          if (hmrGate !== null && hmrGate.restore()) {
            stopHmrReleaseWatch()
            hmrGate = null
          }
        }, 'dsh-update: deferred Web UI refresh')
      }

      ctx.effect(() => {
        if (typeof document === 'undefined' || document === null || !document.head) return () => {}
        const style = document.createElement('style')
        style.setAttribute('data-dsh-update', '1')
        style.textContent = CSS
        document.head.appendChild(style)
        return () => { if (style.parentNode !== null && typeof style.parentNode.removeChild === 'function') style.parentNode.removeChild(style) }
      }, 'dsh-update: styles')

      const locale = typeof ctx.get === 'function' ? ctx.get('locale') : ctx.locale
      if (locale !== undefined && locale !== null) {
        if (typeof locale.register === 'function') {
          ctx.effect(() => {
            const dispose = locale.register(NS, { zh: DICT_ZH, en: DICT_EN })
            return typeof dispose === 'function' ? dispose : () => {}
          }, 'dsh-update: dictionaries')
        }
        if (typeof locale.bind === 'function') boundTranslate = locale.bind(NS)
      }

      const slots = typeof ctx.get === 'function' ? ctx.get('slots') : ctx.slots
      if (slots === undefined || slots === null || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return
      ctx.effect(() => {
        const dispose = slots.inject('plugins.tab', () => slots.register({
          name: 'plugins.tab', id: 'dsh-update', order: 20, locale: NS,
          label: () => t('tab.label'),
        }, UpdatePanel))
        return typeof dispose === 'function' ? dispose : () => {}
      }, 'dsh-update: plugins tab')
    }

    return {
      apply,
      inject: ['slots', 'locale'],
      __messages: { zh: DICT_ZH, en: DICT_EN },
      __test: {
        HostError, makeTranslator, request, startRequest, statusRequest, restartRequest, refreshRequest, startErrorMessage, restartErrorMessage,
        progressModel, itemPresentation, itemVersion, summaryModel, isActive, retryDelay, needsUiRefresh, needsRestart, withUiRefreshCompleted,
        shouldHoldUiModules, createHmrGate, pauseUiModules, armHmrReleaseWatch, releaseUiModules, stopHmrReleaseWatch,
        Panel: UpdatePanel, CSS,
      },
    }
  },
})
