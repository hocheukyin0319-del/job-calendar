(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const urlEditToken = params.get('edit') || '';
  const urlViewToken = params.get('view') || '';

  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const SHORT_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  // Local today ISO (YYYY-MM-DD)
  const now = new Date();
  const TODAY_ISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  // App state
  let jobs = [];
  let role = 'editor';
  let shareLinks = { viewPath: '', editPath: '' };
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth();
  let selectedJobId = null;
  let ongoingVisible = true;
  function safeGetStorage(k, fallback) {
    try { return localStorage.getItem(k) || fallback; } catch { return fallback; }
  }
  function safeSetStorage(k, v) {
    try { localStorage.setItem(k, v); } catch {}
  }
  let currentTheme = safeGetStorage('jc_theme', 'dark');

  // Editor modal state
  let editingJobId = null;
  let edDuration = 3;
  let edColor = 3;
  let edMode = 'count';

  // Date helpers (UTC-safe YYYY-MM-DD math)
  function parseISO(str) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  function toISO(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  function isWeekendDate(date) {
    const d = date.getUTCDay();
    return d === 0 || d === 6; // Sunday or Saturday
  }
  function nextWeekdayISO(iso) {
    const dt = parseISO(iso);
    while (isWeekendDate(dt)) dt.setUTCDate(dt.getUTCDate() + 1);
    return toISO(dt);
  }
  function getJobWorkingDates(startIso, workingDays, includeWeekends = false) {
    const dates = [];
    const cur = parseISO(startIso);
    const target = Math.max(1, Number(workingDays) || 1);
    let guard = 0;
    while (dates.length < target && guard < 150) {
      if (includeWeekends || !isWeekendDate(cur)) dates.push(toISO(cur));
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
    return dates;
  }
  function getOriginalDays(job) {
    return Math.max(1, Number(job.originalDays ?? job.days) || 1);
  }
  function getDelayDays(job) {
    return Math.max(0, (Number(job.days) || 1) - getOriginalDays(job));
  }
  function formatRange(startIso, days, includeWeekends = false) {
    const dates = getJobWorkingDates(startIso, days, includeWeekends);
    if (dates.length === 0) return startIso;
    const s = parseISO(dates[0]);
    const e = parseISO(dates[dates.length - 1]);
    const sm = SHORT_MONTHS[s.getUTCMonth()], sd = s.getUTCDate();
    const em = SHORT_MONTHS[e.getUTCMonth()], ed = e.getUTCDate();
    if (dates.length === 1) return `${sm} ${sd}`;
    if (sm === em) return `${sm} ${sd}–${ed}`;
    return `${sm} ${sd}–${em} ${ed}`;
  }

  function apiHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (urlEditToken) h['x-edit-token'] = urlEditToken;
    if (urlViewToken) h['x-view-token'] = urlViewToken;
    return h;
  }

  async function persistJobs() {
    if (role !== 'editor') return;
    try {
      await fetch('/api/jobs', {
        method: 'PUT',
        headers: apiHeaders(),
        body: JSON.stringify({ jobs })
      });
    } catch (err) {
      console.error('Failed to save jobs:', err);
    }
  }

  function getJobStats(job) {
    if (job.mode === 'count') {
      const total = Math.max(1, Number(job.totalCount) || 1);
      const ret = Math.min(total, Number(job.counts?.retouched) || 0);
      const pct = Math.round((ret / total) * 100);
      return { total, done: ret, pct, label: `${ret}/${total} ${job.unit || 'items'}` };
    }
    const items = Array.isArray(job.items) ? job.items : [];
    const total = items.length;
    const ret = items.filter(i => i.retouched).length;
    const pct = total ? Math.round((ret / total) * 100) : 0;
    return { total, done: ret, pct, label: `${ret}/${total} items` };
  }

  function syncAutoDone(job) {
    const s = getJobStats(job);
    if (s.total > 0 && s.done >= s.total) {
      job.status = 'Done';
    } else if (s.done < s.total && job.status === 'Done') {
      job.status = 'Ongoing';
    }
  }

  function isJobActiveToday(job) {
    const dates = getJobWorkingDates(job.startDate, job.days, Boolean(job.includeWeekends));
    if (dates.length === 0) return false;
    return TODAY_ISO >= dates[0] && TODAY_ISO <= dates[dates.length - 1];
  }

  function buildMonthWeeks(year, month) {
    const first = new Date(Date.UTC(year, month, 1));
    const startDow = (first.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    const cur = new Date(first);
    cur.setUTCDate(first.getUTCDate() - startDow);

    const weeks = [];
    for (let w = 0; w < 6; w++) {
      const week = [];
      let hasCurrentMonth = false;
      for (let d = 0; d < 7; d++) {
        const iso = toISO(cur);
        const inMonth = cur.getUTCMonth() === month;
        if (inMonth) hasCurrentMonth = true;
        week.push({ iso, day: cur.getUTCDate(), out: !inMonth, today: iso === TODAY_ISO });
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      if (w < 5 || hasCurrentMonth) weeks.push(week);
    }
    return weeks;
  }

  // =========================================================================
  // RENDERING
  // =========================================================================
  function renderHeader() {
    document.body.dataset.theme = currentTheme;
    document.getElementById('btn-toggle-theme').textContent = currentTheme === 'dark' ? '☀' : '☾';
    const activeCount = jobs.filter(j => j.status !== 'Done').length;
    document.getElementById('active-jobs-count').textContent = activeCount;

    const ongBtn = document.getElementById('btn-toggle-ongoing');
    ongBtn.classList.toggle('is-active', ongoingVisible);
    document.getElementById('ongoing-state-txt').textContent = ongoingVisible ? 'ON' : 'OFF';

    const isEditor = role === 'editor';
    document.querySelectorAll('.editor-only').forEach(el => el.classList.toggle('hidden', !isEditor));
    document.getElementById('viewer-badge').classList.toggle('hidden', isEditor);
  }

  function renderCalendar() {
    document.getElementById('cal-month-title').textContent = `${MONTH_NAMES[viewMonth]} ${viewYear}`;
    const weeks = buildMonthWeeks(viewYear, viewMonth);
    const container = document.getElementById('cal-weeks');
    container.innerHTML = '';
    const isEditor = role === 'editor';

    weeks.forEach(week => {
      // Collect per-job date segments (split into normal vs delayed/extended days)
      const jobRows = [];
      jobs.forEach(job => {
        const allDates = getJobWorkingDates(job.startDate, job.days, Boolean(job.includeWeekends));
        const origDays = getOriginalDays(job);
        const normalSet = new Set(allDates.slice(0, origDays));
        const delaySet = new Set(allDates.slice(origDays));
        const firstDate = allDates[0];

        const normCols = [];
        const delayCols = [];
        week.forEach((cell, idx) => {
          const col = idx + 1;
          if (normalSet.has(cell.iso)) normCols.push(col);
          else if (delaySet.has(cell.iso)) delayCols.push(col);
        });

        if (normCols.length === 0 && delayCols.length === 0) return;

        jobRows.push({
          job,
          normStart: normCols.length ? normCols[0] : null,
          normSpan: normCols.length ? (normCols[normCols.length - 1] - normCols[0] + 1) : 0,
          delayStart: delayCols.length ? delayCols[0] : null,
          delaySpan: delayCols.length ? (delayCols[delayCols.length - 1] - delayCols[0] + 1) : 0,
          isFirstWeek: week.some(c => c.iso === firstDate)
        });
      });

      const weekEl = document.createElement('div');
      weekEl.className = 'cal-week';
      const rowHeight = jobRows.length <= 1 ? 54 : 34 + jobRows.length * 22;

      const cells = document.createElement('div');
      cells.className = 'cal-cells';
      cells.style.height = `${rowHeight}px`;

      week.forEach(cell => {
        const cellEl = document.createElement('div');
        cellEl.className = `cal-cell${isEditor ? ' is-clickable' : ''}`;
        const num = document.createElement('span');
        num.className = `day-num${cell.today ? ' is-today' : ''}${cell.out ? ' is-out' : ''}`;
        num.textContent = cell.day;
        cellEl.appendChild(num);
        if (isEditor) {
          cellEl.addEventListener('click', () => openJobEditor(null, cell.iso));
        }
        cells.appendChild(cellEl);
      });
      weekEl.appendChild(cells);

      if (jobRows.length > 0) {
        const barsEl = document.createElement('div');
        barsEl.className = 'cal-bars';

        jobRows.forEach(seg => {
          const j = seg.job;
          const s = getJobStats(j);
          const delayDays = getDelayDays(j);
          const isSelected = j.id === selectedJobId;
          const barRow = document.createElement('div');
          barRow.className = 'cal-bar-row';

          const selectJob = e => {
            e.stopPropagation();
            selectedJobId = j.id;
            renderAll();
          };

          const adjacentInWeek = seg.normStart && seg.delayStart && (seg.normStart + seg.normSpan === seg.delayStart);

          if (seg.normStart) {
            const btn = document.createElement('button');
            btn.style.gridColumn = `${seg.normStart} / span ${seg.normSpan}`;
            btn.className = `job-bar j-color-${j.colorIdx}${isSelected ? ' is-selected' : ''}${adjacentInWeek ? ' join-right' : ''}`;
            btn.innerHTML = `
              <span class="job-bar-title">${seg.isFirstWeek ? escapeHtml(j.title) : '↳ ' + escapeHtml(j.title)}</span>
              <span class="job-bar-meta">${j.days}d · ${s.done}/${s.total}</span>
            `;
            btn.addEventListener('click', selectJob);
            barRow.appendChild(btn);
          }

          if (seg.delayStart) {
            const dBtn = document.createElement('button');
            dBtn.style.gridColumn = `${seg.delayStart} / span ${seg.delaySpan}`;
            dBtn.className = `job-bar job-bar-delay${isSelected ? ' is-selected' : ''}${adjacentInWeek ? ' join-left' : ''}`;
            dBtn.title = `Extended / delayed by +${delayDays} working day(s)`;
            dBtn.innerHTML = adjacentInWeek
              ? `<span class="job-bar-meta">+${delayDays}d</span>`
              : `<span class="job-bar-title">↳ ${escapeHtml(j.title)}</span><span class="job-bar-meta">+${delayDays}d</span>`;
            dBtn.addEventListener('click', selectJob);
            barRow.appendChild(dBtn);
          }

          barsEl.appendChild(barRow);
        });
        weekEl.appendChild(barsEl);
      }

      container.appendChild(weekEl);
    });
  }

  function renderOngoing() {
    const section = document.getElementById('ongoing-section');
    section.classList.toggle('hidden', !ongoingVisible);
    if (!ongoingVisible) return;

    const featured = jobs
      .filter(j => isJobActiveToday(j) || j.status === 'Ongoing' || j.status === 'Next Up')
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    const wrap = document.getElementById('ongoing-wrap');
    wrap.innerHTML = '';

    if (featured.length === 0) {
      wrap.innerHTML = `
        <div class="glass-card ongoing-card">
          <div class="ongoing-info">
            <span class="ongoing-eyebrow">All Caught Up</span>
            <span class="ongoing-title">No ongoing or upcoming jobs</span>
            <span class="ongoing-meta">Tap + on the calendar to schedule a shoot.</span>
          </div>
        </div>
      `;
      return;
    }

    const r = 24;
    const circ = 2 * Math.PI * r;

    featured.forEach(job => {
      const s = getJobStats(job);
      const offset = circ * (1 - s.pct / 100);
      const eyebrow = isJobActiveToday(job) ? 'Ongoing Now' : job.status;

      const card = document.createElement('button');
      card.className = `glass-card ongoing-card${featured.length > 1 ? ' is-multi' : ''}`;
      card.innerHTML = `
        <div class="ring-box">
          <svg class="ring-svg" viewBox="0 0 58 58">
            <circle class="ring-track" cx="29" cy="29" r="${r}" />
            <circle class="ring-fill" cx="29" cy="29" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
          </svg>
          <span class="ring-pct">${s.pct}%</span>
        </div>
        <div class="ongoing-info">
          <span class="ongoing-eyebrow">
            <span class="active-dot" style="background:var(--j${job.colorIdx}-bar); box-shadow:none;"></span>
            ${escapeHtml(eyebrow)}
          </span>
          <span class="ongoing-title">${escapeHtml(job.title)}</span>
          <span class="ongoing-meta">${formatRange(job.startDate, job.days, Boolean(job.includeWeekends))} · ${job.days}d${getDelayDays(job) > 0 ? ` <span class="delay-tag">(+${getDelayDays(job)}d)</span>` : ''} · ${s.label} retouched</span>
        </div>
      `;
      card.addEventListener('click', () => {
        selectedJobId = job.id;
        const dt = parseISO(job.startDate);
        viewYear = dt.getUTCFullYear();
        viewMonth = dt.getUTCMonth();
        renderAll();
      });
      wrap.appendChild(card);
    });
  }

  function renderTrackingSheet() {
    const job = jobs.find(j => j.id === selectedJobId) || jobs[0];
    const body = document.getElementById('sheet-body');
    if (!job) {
      document.getElementById('sheet-title').textContent = 'No jobs yet';
      body.innerHTML = `<div style="padding:14px 12px; font-size:12.5px; color:var(--muted);">Tap + to create your first job.</div>`;
      return;
    }

    selectedJobId = job.id;
    const isEditor = role === 'editor';
    const s = getJobStats(job);
    const delayDays = getDelayDays(job);

    document.getElementById('sheet-dot').style.background = `var(--j${job.colorIdx}-bar)`;
    document.getElementById('sheet-title').textContent = job.title;
    document.getElementById('sheet-days').innerHTML = delayDays > 0
      ? `${job.days}d<span class="delay-tag">+${delayDays}</span>`
      : `${job.days}d`;
    body.innerHTML = '';

    if (job.mode === 'count') {
      // SIMPLE COUNT / PAX MODE (3 stages: Received, Shot, Retouched)
      const sub = document.createElement('div');
      sub.className = 'sheet-subbar';
      sub.innerHTML = `<span>${formatRange(job.startDate, job.days, Boolean(job.includeWeekends))} · ${s.label} retouched</span><span>Count (${escapeHtml(job.unit || 'items')})</span>`;
      body.appendChild(sub);

      const stages = [
        ['received', 'Received'],
        ['shot', 'Shot'],
        ['retouched', 'Retouched']
      ];
      stages.forEach(([key, label]) => {
        const total = Math.max(1, Number(job.totalCount) || 1);
        const val = Math.min(total, Number(job.counts?.[key]) || 0);
        const pct = Math.round((val / total) * 100);
        const row = document.createElement('div');
        row.className = 'count-row';
        row.innerHTML = `
          <span class="count-label${isEditor ? ' is-bulk' : ''}" data-bulk-k="${key}" title="${isEditor ? `Tap to toggle all ${label}` : ''}">${label}</span>
          <div class="count-bar-bg">
            <div class="count-bar-fill" style="width:${pct}%; background:var(--j${job.colorIdx}-bar);"></div>
          </div>
          <div class="count-stepper">
            ${isEditor ? `<button class="count-btn" data-k="${key}" data-d="-1" aria-label="Decrease ${label}">−</button>` : ''}
            <span class="count-val">${val}/${total} ${escapeHtml(job.unit || 'items')}</span>
            ${isEditor ? `<button class="count-btn" data-k="${key}" data-d="1" aria-label="Increase ${label}">+</button>` : ''}
          </div>
        `;
        body.appendChild(row);
      });

      if (isEditor) {
        body.querySelectorAll('.count-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const k = btn.dataset.k;
            const d = Number(btn.dataset.d);
            job.counts = job.counts || { received: 0, shot: 0, retouched: 0 };
            job.counts[k] = Math.max(0, Math.min(job.totalCount, (job.counts[k] || 0) + d));
            syncAutoDone(job);
            renderAll();
            persistJobs();
          });
        });
        body.querySelectorAll('.count-label.is-bulk').forEach(lbl => {
          lbl.addEventListener('click', () => {
            const k = lbl.dataset.bulkK;
            const total = Math.max(1, Number(job.totalCount) || 1);
            job.counts = job.counts || { received: 0, shot: 0, retouched: 0 };
            job.counts[k] = (job.counts[k] || 0) >= total ? 0 : total;
            syncAutoDone(job);
            renderAll();
            persistJobs();
          });
        });
      }
    } else {
      // DETAILED SHEET MODE (3 stages: Rec, Sht, Ret — tap column headers for 1-tap bulk toggle)
      const sub = document.createElement('div');
      sub.className = 'sheet-subbar';
      sub.innerHTML = isEditor
        ? `<span>SKU / Item</span>
           <div class="stage-cols-head">
             <button type="button" class="stage-col-btn" data-col="received" title="Toggle all Received">Rec</button>
             <button type="button" class="stage-col-btn" data-col="shot" title="Toggle all Shot">Sht</button>
             <button type="button" class="stage-col-btn" data-col="retouched" title="Toggle all Retouched">Ret</button>
           </div>`
        : `<span>SKU / Item</span>
           <div class="stage-cols-head"><span>Rec</span><span>Sht</span><span>Ret</span></div>`;
      body.appendChild(sub);

      const items = Array.isArray(job.items) ? job.items : [];

      if (isEditor) {
        sub.querySelectorAll('.stage-col-btn').forEach(colBtn => {
          colBtn.addEventListener('click', () => {
            const field = colBtn.dataset.col;
            if (!items.length) return;
            const allChecked = items.every(i => Boolean(i[field]));
            items.forEach(i => { i[field] = !allChecked; });
            syncAutoDone(job);
            renderAll();
            persistJobs();
          });
        });
      }

      const rowsWrap = document.createElement('div');
      rowsWrap.className = 'item-rows';

      items.forEach(item => {
        const row = document.createElement('div');
        row.className = 'item-row';

        const left = document.createElement('div');
        left.className = 'item-left';
        left.innerHTML = `<span class="item-sku">${escapeHtml(item.sku)}</span><span class="item-name">${escapeHtml(item.name)}</span>`;

        const right = document.createElement('div');
        right.className = 'stage-btns';

        [
          ['received', 'is-rec', 'Received'],
          ['shot', 'is-sht', 'Shot'],
          ['retouched', 'is-ret', 'Retouched']
        ].forEach(([field, activeCls, title]) => {
          const on = Boolean(item[field]);
          const btn = document.createElement('button');
          btn.className = `stage-btn${on ? ' ' + activeCls : ''}${isEditor ? '' : ' is-readonly'}`;
          btn.innerHTML = on
            ? '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.8" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
            : '·';
          btn.title = `${title}: ${on ? 'Done' : 'Pending'}`;
          if (isEditor) {
            btn.addEventListener('click', () => {
              item[field] = !item[field];
              syncAutoDone(job);
              renderAll();
              persistJobs();
            });
          }
          right.appendChild(btn);
        });

        row.appendChild(left);
        row.appendChild(right);
        rowsWrap.appendChild(row);
      });
      body.appendChild(rowsWrap);

      if (isEditor) {
        const addWrap = document.createElement('div');
        addWrap.className = 'quick-add-wrap';
        addWrap.innerHTML = `
          <input id="quick-item-input" class="quick-add-input" type="text" placeholder="+ Quick add item..." />
          <button id="btn-quick-add" class="quick-add-btn">Add</button>
        `;
        body.appendChild(addWrap);

        const doAdd = () => {
          const inp = document.getElementById('quick-item-input');
          const val = inp.value.trim();
          if (!val) return;
          job.items = job.items || [];
          const num = String(job.items.length + 1).padStart(2, '0');
          job.items.push({ sku: `IT${num}`, name: val, received: true, shot: false, retouched: false });
          renderAll();
          persistJobs();
        };
        document.getElementById('btn-quick-add').addEventListener('click', doAdd);
        document.getElementById('quick-item-input').addEventListener('keydown', e => {
          if (e.key === 'Enter') doAdd();
        });
      }
    }
  }

  function renderAll() {
    renderHeader();
    renderCalendar();
    renderOngoing();
    renderTrackingSheet();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================================
  // CREATE / EDIT JOB MODAL
  // =========================================================================
  const modalEditor = document.getElementById('modal-editor');

  function renderEditorUI() {
    document.getElementById('ed-dur-val').textContent = `${edDuration}d`;

    const dots = document.getElementById('ed-colors');
    dots.innerHTML = '';
    [1, 2, 3, 4, 5].forEach(c => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `color-dot-btn${edColor === c ? ' is-active' : ''}`;
      b.style.background = `var(--j${c}-bar)`;
      b.addEventListener('click', () => { edColor = c; renderEditorUI(); });
      dots.appendChild(b);
    });

    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.mode === edMode);
    });
    document.getElementById('ed-count-fields').classList.toggle('hidden', edMode !== 'count');
  }

  function openJobEditor(jobId = null, defaultDate = TODAY_ISO) {
    if (role !== 'editor') return;
    editingJobId = jobId;
    const existing = jobId ? jobs.find(j => j.id === jobId) : null;

    document.getElementById('editor-heading').textContent = existing ? 'Edit / Extend Job' : 'Create New Job';
    document.getElementById('ed-title').value = existing ? existing.title : '';
    document.getElementById('ed-start').value = existing ? existing.startDate : defaultDate;
    document.getElementById('ed-weekend').checked = existing
      ? Boolean(existing.includeWeekends)
      : isWeekendDate(parseISO(defaultDate));
    document.getElementById('ed-status').value = existing ? existing.status : 'Next Up';
    edDuration = existing ? existing.days : 2;
    edColor = existing ? existing.colorIdx : 2;
    edMode = existing ? existing.mode : 'count';
    document.getElementById('ed-total').value = existing ? (existing.totalCount || 20) : 20;
    document.getElementById('ed-unit').value = existing ? (existing.unit || 'pax') : 'pax';
    document.getElementById('btn-delete-job').classList.toggle('hidden', !existing);

    renderEditorUI();
    modalEditor.classList.add('is-open');
    setTimeout(() => document.getElementById('ed-title').focus(), 50);
  }

  function closeJobEditor() {
    modalEditor.classList.remove('is-open');
  }

  document.getElementById('btn-create-job').addEventListener('click', () => openJobEditor(null, TODAY_ISO));
  document.getElementById('btn-edit-job').addEventListener('click', () => openJobEditor(selectedJobId));
  document.getElementById('btn-close-editor').addEventListener('click', closeJobEditor);
  modalEditor.addEventListener('click', e => { if (e.target === modalEditor) closeJobEditor(); });

  document.getElementById('ed-dur-minus').addEventListener('click', () => { edDuration = Math.max(1, edDuration - 1); renderEditorUI(); });
  document.getElementById('ed-dur-plus').addEventListener('click', () => { edDuration = Math.min(31, edDuration + 1); renderEditorUI(); });
  document.querySelectorAll('.mode-btn').forEach(btn => btn.addEventListener('click', () => { edMode = btn.dataset.mode; renderEditorUI(); }));

  document.getElementById('btn-save-job').addEventListener('click', () => {
    const title = document.getElementById('ed-title').value.trim() || 'Untitled Shoot';
    const startDate = document.getElementById('ed-start').value || TODAY_ISO;
    const includeWeekends = Boolean(document.getElementById('ed-weekend').checked);
    const status = document.getElementById('ed-status').value;
    const totalCount = Math.max(1, Number(document.getElementById('ed-total').value) || 10);
    const unit = document.getElementById('ed-unit').value;
    const resolvedStart = includeWeekends ? startDate : nextWeekdayISO(startDate);

    if (editingJobId) {
      const job = jobs.find(j => j.id === editingJobId);
      if (job) {
        if (job.originalDays == null) job.originalDays = job.days;
        job.title = title;
        job.startDate = resolvedStart;
        job.includeWeekends = includeWeekends;
        job.days = edDuration;
        job.status = status;
        job.colorIdx = edColor;
        job.mode = edMode;
        job.totalCount = totalCount;
        job.unit = unit;
        if (edMode === 'detailed' && (!job.items || job.items.length === 0)) {
          job.items = [{ sku: 'IT01', name: 'First Item', received: true, shot: false, retouched: false }];
        }
      }
    } else {
      const newId = 'j' + Date.now();
      jobs.push({
        id: newId,
        colorIdx: edColor,
        title,
        status,
        startDate: resolvedStart,
        includeWeekends,
        days: edDuration,
        originalDays: edDuration,
        mode: edMode,
        unit,
        totalCount,
        counts: { received: 0, shot: 0, retouched: 0 },
        items: edMode === 'detailed'
          ? [{ sku: 'IT01', name: 'First Item', received: true, shot: false, retouched: false }]
          : []
      });
      selectedJobId = newId;
      const dt = parseISO(resolvedStart);
      viewYear = dt.getUTCFullYear();
      viewMonth = dt.getUTCMonth();
    }

    closeJobEditor();
    renderAll();
    persistJobs();
  });

  let lastDeleted = null;
  let undoTimer = null;
  const undoToastEl = document.getElementById('undo-toast');
  const undoTextEl = document.getElementById('undo-toast-text');

  function showUndoToast(job, index) {
    lastDeleted = { job, index };
    undoTextEl.textContent = `Deleted "${job.title}"`;
    undoToastEl.classList.remove('hidden');
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoToastEl.classList.add('hidden');
      lastDeleted = null;
    }, 5000);
  }

  document.getElementById('btn-undo-delete').addEventListener('click', () => {
    if (!lastDeleted) return;
    clearTimeout(undoTimer);
    const { job, index } = lastDeleted;
    lastDeleted = null;
    undoToastEl.classList.add('hidden');
    jobs.splice(Math.min(index, jobs.length), 0, job);
    selectedJobId = job.id;
    renderAll();
    persistJobs();
  });

  document.getElementById('btn-delete-job').addEventListener('click', () => {
    if (!editingJobId) return;
    const idx = jobs.findIndex(j => j.id === editingJobId);
    if (idx < 0) return;
    const [removed] = jobs.splice(idx, 1);
    selectedJobId = jobs[0]?.id || null;
    closeJobEditor();
    renderAll();
    persistJobs();
    showUndoToast(removed, idx);
  });

  document.getElementById('btn-extend-day').addEventListener('click', () => {
    const job = jobs.find(j => j.id === selectedJobId);
    if (job && job.days < 31) {
      if (job.originalDays == null) job.originalDays = job.days;
      job.days += 1;
      renderAll();
      persistJobs();
    }
  });
  document.getElementById('btn-shrink-day').addEventListener('click', () => {
    const job = jobs.find(j => j.id === selectedJobId);
    if (job && job.days > 1) {
      if (job.originalDays == null) job.originalDays = job.days;
      job.days -= 1;
      renderAll();
      persistJobs();
    }
  });

  // =========================================================================
  // EXCEL / CSV UPLOAD & GOOGLE SHEET SYNC MODAL
  // =========================================================================
  const modalSheet = document.getElementById('modal-sheet');
  const sheetToast = document.getElementById('sheet-toast');

  function showSheetToast(msg) {
    sheetToast.textContent = msg;
    sheetToast.classList.remove('hidden');
  }

  function openSheetModal() {
    if (role !== 'editor') return;
    const sel = document.getElementById('sheet-target');
    sel.innerHTML = '';
    jobs.forEach(j => {
      const opt = document.createElement('option');
      opt.value = j.id;
      opt.textContent = `Into job: ${j.title}`;
      if (j.id === selectedJobId) opt.selected = true;
      sel.appendChild(opt);
    });
    const newOpt = document.createElement('option');
    newOpt.value = '__new__';
    newOpt.textContent = '+ Create new job from this sheet';
    sel.appendChild(newOpt);

    sheetToast.classList.add('hidden');
    document.getElementById('mobile-file-input').value = '';
    document.getElementById('file-picked-label').textContent = 'Auto-detects SKU, Item, Received, Shot, Retouched';
    modalSheet.classList.add('is-open');
  }

  function closeSheetModal() {
    modalSheet.classList.remove('is-open');
  }

  function applyImportedItems(items, suggestedTitle) {
    const target = document.getElementById('sheet-target').value;
    if (target === '__new__') {
      const newId = 'j' + Date.now();
      jobs.push({
        id: newId,
        colorIdx: (jobs.length % 5) + 1,
        title: suggestedTitle || 'Imported Sheet',
        status: 'Ongoing',
        startDate: TODAY_ISO,
        days: 3,
        mode: 'detailed',
        unit: 'items',
        totalCount: items.length,
        counts: { received: 0, shot: 0, retouched: 0 },
        items
      });
      selectedJobId = newId;
    } else {
      const job = jobs.find(j => j.id === target);
      if (job) {
        job.mode = 'detailed';
        job.items = items;
        selectedJobId = job.id;
      }
    }
    renderAll();
    persistJobs();
    showSheetToast(`Imported ${items.length} items!`);
    setTimeout(closeSheetModal, 750);
  }

  document.getElementById('btn-open-sheet').addEventListener('click', openSheetModal);
  document.getElementById('btn-close-sheet').addEventListener('click', closeSheetModal);
  modalSheet.addEventListener('click', e => { if (e.target === modalSheet) closeSheetModal(); });

  document.getElementById('mobile-file-input').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    document.getElementById('file-picked-label').textContent = `Uploading ${file.name}...`;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = String(reader.result).split(',')[1] || '';
        const res = await fetch('/api/upload-sheet', {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({ filename: file.name, base64 })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        applyImportedItems(data.items, data.suggestedTitle);
      } catch (err) {
        showSheetToast(err.message);
      }
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('btn-sync-gsheet').addEventListener('click', async () => {
    const url = document.getElementById('gsheet-url').value.trim();
    if (!url) return showSheetToast('Paste a Google Sheet URL first.');
    showSheetToast('Syncing Google Sheet...');
    try {
      const res = await fetch('/api/sync-gsheet', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ url })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      applyImportedItems(data.items, data.suggestedTitle);
    } catch (err) {
      showSheetToast(err.message);
    }
  });

  // =========================================================================
  // SHARE LINKS MODAL (Colleague View-Only + Private Editor Link)
  // =========================================================================
  const modalShare = document.getElementById('modal-share');
  const shareToast = document.getElementById('share-toast');

  document.getElementById('btn-open-share').addEventListener('click', () => {
    const origin = window.location.origin;
    document.getElementById('share-view-url').value = origin + (shareLinks.viewPath || '');
    document.getElementById('share-edit-url').value = origin + (shareLinks.editPath || '');
    shareToast.classList.add('hidden');
    modalShare.classList.add('is-open');
  });
  document.getElementById('btn-close-share').addEventListener('click', () => modalShare.classList.remove('is-open'));
  modalShare.addEventListener('click', e => { if (e.target === modalShare) modalShare.classList.remove('is-open'); });

  async function copyInput(id) {
    const inp = document.getElementById(id);
    try {
      await navigator.clipboard.writeText(inp.value);
    } catch {
      inp.select();
      document.execCommand('copy');
    }
    shareToast.classList.remove('hidden');
    setTimeout(() => shareToast.classList.add('hidden'), 1800);
  }
  document.getElementById('btn-copy-view').addEventListener('click', () => copyInput('share-view-url'));
  document.getElementById('btn-copy-edit').addEventListener('click', () => copyInput('share-edit-url'));

  // =========================================================================
  // NAVIGATION, ANIMATED FINGER SWIPE & THEME CONTROLS
  // =========================================================================
  const calWeeksEl = document.getElementById('cal-weeks');
  const calTitleEl = document.getElementById('cal-month-title');
  let isAnimatingMonth = false;

  function animateMonthSwitch(delta) {
    if (isAnimatingMonth) return;
    isAnimatingMonth = true;
    const outX = delta > 0 ? '-32%' : '32%';
    const inX = delta > 0 ? '26%' : '-26%';

    calWeeksEl.style.transition = 'transform 140ms ease-out, opacity 140ms ease-out';
    calWeeksEl.style.transform = `translate3d(${outX}, 0, 0)`;
    calWeeksEl.style.opacity = '0';

    if (calTitleEl) {
      calTitleEl.style.transition = 'opacity 120ms ease-out';
      calTitleEl.style.opacity = '0.35';
    }

    setTimeout(() => {
      viewMonth += delta;
      if (viewMonth < 0) { viewMonth = 11; viewYear--; }
      else if (viewMonth > 11) { viewMonth = 0; viewYear++; }
      renderCalendar();

      calWeeksEl.style.transition = 'none';
      calWeeksEl.style.transform = `translate3d(${inX}, 0, 0)`;
      calWeeksEl.style.opacity = '0';
      // Force reflow before animating in
      void calWeeksEl.offsetWidth;

      calWeeksEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out';
      calWeeksEl.style.transform = 'translate3d(0, 0, 0)';
      calWeeksEl.style.opacity = '1';

      if (calTitleEl) {
        calTitleEl.style.transition = 'opacity 200ms ease-out';
        calTitleEl.style.opacity = '1';
      }

      setTimeout(() => {
        calWeeksEl.style.transition = '';
        calWeeksEl.style.transform = '';
        calWeeksEl.style.opacity = '';
        isAnimatingMonth = false;
      }, 230);
    }, 135);
  }

  document.getElementById('btn-prev-month').addEventListener('click', () => animateMonthSwitch(-1));
  document.getElementById('btn-next-month').addEventListener('click', () => animateMonthSwitch(1));
  document.getElementById('btn-today').addEventListener('click', () => {
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    renderCalendar();
  });

  // Real-time finger drag + smooth slide animation on calendar block
  const calSection = document.querySelector('.cal-hollow');
  if (calSection) {
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeDx = 0;
    let swipeMode = null; // null | 'horizontal' | 'vertical'

    calSection.addEventListener('touchstart', e => {
      if (e.touches.length !== 1 || isAnimatingMonth) return;
      swipeStartX = e.touches[0].clientX;
      swipeStartY = e.touches[0].clientY;
      swipeDx = 0;
      swipeMode = null;
      calWeeksEl.style.transition = 'none';
    }, { passive: true });

    calSection.addEventListener('touchmove', e => {
      if (e.touches.length !== 1 || isAnimatingMonth) return;
      const dx = e.touches[0].clientX - swipeStartX;
      const dy = e.touches[0].clientY - swipeStartY;

      if (!swipeMode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        swipeMode = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'horizontal' : 'vertical';
      }
      if (swipeMode !== 'horizontal') return;

      swipeDx = dx;
      const damped = Math.max(-130, Math.min(130, dx * 0.72));
      const fade = Math.max(0.45, 1 - Math.abs(damped) / 220);
      calWeeksEl.style.transform = `translate3d(${damped}px, 0, 0)`;
      calWeeksEl.style.opacity = String(fade);
    }, { passive: true });

    const finishSwipe = () => {
      if (swipeMode !== 'horizontal') {
        swipeMode = null;
        return;
      }
      swipeMode = null;
      if (Math.abs(swipeDx) >= 48) {
        animateMonthSwitch(swipeDx < 0 ? 1 : -1);
      } else {
        // Spring smoothly back to center
        calWeeksEl.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out';
        calWeeksEl.style.transform = 'translate3d(0, 0, 0)';
        calWeeksEl.style.opacity = '1';
      }
      swipeDx = 0;
    };

    calSection.addEventListener('touchend', finishSwipe, { passive: true });
    calSection.addEventListener('touchcancel', finishSwipe, { passive: true });
  }
  document.getElementById('btn-toggle-ongoing').addEventListener('click', () => {
    ongoingVisible = !ongoingVisible;
    renderHeader();
    renderOngoing();
  });
  document.getElementById('btn-toggle-theme').addEventListener('click', () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    safeSetStorage('jc_theme', currentTheme);
    renderHeader();
  });

  // =========================================================================
  // BOOTSTRAP & LIVE AUTO-REFRESH FOR VIEW-ONLY COLLEAGUES
  // =========================================================================
  async function refreshFromServer() {
    if (document.visibilityState !== 'visible') return;
    try {
      const res = await fetch('/api/state', { headers: apiHeaders(), cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const nextJobs = Array.isArray(data.jobs) ? data.jobs : [];
      if (JSON.stringify(nextJobs) !== JSON.stringify(jobs)) {
        jobs = nextJobs;
        if (selectedJobId && !jobs.some(j => j.id === selectedJobId)) {
          selectedJobId = jobs[0]?.id || null;
        }
        renderAll();
      }
    } catch {}
  }

  async function init() {
    try {
      const res = await fetch('/api/state', { headers: apiHeaders(), cache: 'no-store' });
      const data = await res.json();
      jobs = Array.isArray(data.jobs) ? data.jobs : [];
      role = data.role || 'viewer';
      shareLinks = data.shareLinks || {};
      const active = jobs.find(isJobActiveToday) || jobs.find(j => j.status === 'Ongoing') || jobs[0];
      selectedJobId = active ? active.id : null;
      renderAll();

      // Keep colleague View-Only sessions live automatically
      if (role === 'viewer') {
        setInterval(refreshFromServer, 30000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') refreshFromServer();
        });
      }
    } catch (err) {
      console.error('Failed to load Job Calendar state:', err);
    }
  }

  init();
})();
