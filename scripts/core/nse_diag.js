/* Breakout Charts T1 — NSE Feed Diagnostics Dialog */
(() => {
  'use strict';
  const el = id => document.getElementById('nseDiag-' + id);

  async function check() {
    if (!el('connect')) return;
    el('connect').disabled = true;
    el('status').textContent = 'Checking published server report…';
    el('log').textContent = '';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      if (!/^https?:$/.test(location.protocol)) throw Error('Open the deployed website, not a local file.');
      const u = new URL('./nse-health.json', location.href);
      u.searchParams.set('t', Date.now());
      if (u.origin !== location.origin) throw Error('Report must be same-origin.');
      const r = await fetch(u, { mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw Error('Report unavailable (HTTP ' + r.status + '). Run the NSE health and Pages workflow first.');
      const d = await r.json();
      const isV5 = Number(d.diagnostic_version) >= 5 || (typeof d.checked_at_utc === 'string' && typeof d.latest_session === 'string');
      if (isV5) {
        const age = Date.now() - Date.parse(d.checked_at_utc);
        if (d.schema !== 1 || !Number.isFinite(age) || age < -300000 || !['available', 'stale', 'unavailable'].includes(d.status)) {
          throw Error('Invalid diagnostic report.');
        }
        const old = age > 36 * 3600000;
        const ok = !old && d.status === 'available';
        el('status').textContent = (old ? 'Old report — rerun workflow. ' : '') +
          (d.status === 'available' ? 'Published EOD archive validated.' : d.status === 'stale' ? 'Published EOD archive is stale.' : 'Published EOD archive unavailable.');
        el('status').className = ok ? 'ok' : 'bad';
        const checks = Object.entries(d.recent_session_checks || {}).sort(([a], [b]) => b.localeCompare(a))
          .map(([day, info]) => `${day} · ${info?.status || '—'} · ${info?.eq_symbols ?? '—'} EQ`);
        el('log').textContent = [
          'Diagnostic version: v' + (d.diagnostic_version || '5.0'),
          'Checked: ' + new Date(d.checked_at_utc).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST',
          'Latest session: ' + (d.latest_session || '—') + (Number.isFinite(d.age_days) ? ' (' + d.age_days + 'd calendar age)' : ''),
          'Sessions archived: ' + (d.available_sessions ?? '—'),
          'Source type: ' + (d.source_type || 'published_github_eod_archive'),
          'Source commit: ' + (d.source_commit ? String(d.source_commit).slice(0, 12) : '—'),
          'External requests: ' + (d.external_requests ? 'yes' : 'no (offline archive validation)'),
          d.daily_feed?.note || '',
          ...checks,
        ].filter(Boolean).join('\n');
      } else {
        const age = Date.now() - Date.parse(d.checked_at);
        if (d.schema !== 1 || !Number.isFinite(age) || age < -300000 || d.market_data_published !== false || !['connected', 'failed'].includes(d.status)) {
          throw Error('Invalid diagnostic report.');
        }
        const old = age > 36 * 3600000;
        el('status').textContent = (old ? 'Old report — rerun test. ' : '') + (d.status === 'connected' ? 'Server connection succeeded.' : 'Server connection failed.');
        el('status').className = !old && d.status === 'connected' ? 'ok' : 'bad';
        el('log').textContent = [
          'Checked: ' + new Date(d.checked_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST',
          'Tools discovered: ' + (d.tool_count ?? '—'),
          'Sample: ' + d.sample,
          ...(d.steps || []).map(x => x.method + ' · ' + (x.ok ? 'OK' : 'FAILED') + ' · HTTP ' + (x.http ?? '—') + ' · ' + (x.ms ?? '—') + ' ms'),
          d.error || '',
          d.sample_error || '',
        ].filter(Boolean).join('\n');
      }
    } catch (e) {
      el('status').className = 'bad';
      el('status').textContent = e.message;
      el('log').textContent = 'No verified server report. Existing prices were not changed.';
    } finally {
      clearTimeout(timer);
      el('connect').disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const dlg = el('dialog');
    if (!dlg) return;
    el('connect')?.addEventListener('click', check);
    el('open')?.addEventListener('click', () => {
      const m = document.getElementById('utilityMenu');
      if (m) m.open = false;
      if (!dlg.open) dlg.showModal();
      check();
    });
    el('close')?.addEventListener('click', () => dlg.close());
  });
})();
