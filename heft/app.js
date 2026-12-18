// define api endpoint
const WORKER_URL = 'https://api.heyfordy.dev/bheft';

const daysContainer = document.getElementById('daysContainer');
const refreshBtn = document.getElementById('refreshBtn');
const loader = document.getElementById('loader');
const authBtn = document.getElementById('authBtn');
const authBtnText = document.getElementById('authBtnText');
const loginModal = document.getElementById('loginModal');
const passwordInput = document.getElementById('passwordInput');
const cancelLoginBtn = document.getElementById('cancelLoginBtn');
const submitLoginBtn = document.getElementById('submitLoginBtn');

const prevWeekBtn = document.getElementById('prevWeekBtn');
const nextWeekBtn = document.getElementById('nextWeekBtn');
const resetWeekBtn = document.getElementById('resetWeekBtn');
const weekLabel = document.getElementById('weekLabel');
const dateLabel = document.getElementById('dateLabel');

const saveDebounceMap = new Map();
const currentEntriesMap = new Map();
const dayDraftsMap = new Map();

let authToken = localStorage.getItem('auth_token') || null;
let currentOffset = 0;
let currentWeekMeta = { number: null, currentNumber: null, offset: 0 };

const LOCATION_LABELS = {
  betrieb: '🛠️ Betrieb',
  schule: '📚 BBS',
  lehrgang: '📝 HWK',
};

const PRESENCE_LABELS = {
  anwesend: '👤 Anwesend',
  krank: '🤒 Krank/AU',
  urlaub: '🏖️ Urlaub',
  sonderurlaub: 'Sonderurlaub',
  abwesend: '🚫 Abwesend',
  feiertag: '🏡 Feiertag',
};

const LOCATION_COLORS = {
  betrieb: 'bg-emerald-900 text-emerald-200',
  schule: 'bg-violet-900 text-violet-200',
  lehrgang: 'bg-amber-900 text-amber-200',
};

const PRESENCE_COLORS = {
  anwesend: 'bg-slate-700 text-slate-300',
  krank: 'bg-red-900 text-red-200',
  urlaub: 'bg-sky-900 text-sky-200',
  sonderurlaub: 'bg-sky-900 text-sky-200',
  abwesend: 'bg-orange-900 text-orange-200',
  feiertag: 'bg-pink-900 text-pink-200',
};

function updateAuthUi() {
  authBtnText.textContent = authToken ? '👋' : '✏️';
}

async function loadData() {
  daysContainer.innerHTML = '';
  loader.classList.remove('hidden');
  refreshBtn.classList.add('animate-spin');

  const headers = {};
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

  try {
    const res = await fetch(`${WORKER_URL}?offset=${currentOffset}`, { headers });
    const data = await res.json();

    if (data.days) {
      localStorage.setItem('cached_data', JSON.stringify(data));
      renderData(data);
    } else {
      throw new Error(data.error || 'Ungültiges Datenformat');
    }
  } catch (err) {
    const cachedDataStr = localStorage.getItem('cached_data');
    if (cachedDataStr) {
      renderData(JSON.parse(cachedDataStr));
      console.warn('API nicht erreichbar. Lade letzten lokalen Stand.');
    } else {
      alert('Netzwerkfehler: Worker nicht erreichbar und kein Offline-Speicher vorhanden.');
      weekLabel.textContent = 'Fehler beim Laden';
    }
  } finally {
    loader.classList.add('hidden');
    refreshBtn.classList.remove('animate-spin');
  }
}

function renderData(data) {
  daysContainer.innerHTML = '';
  currentEntriesMap.clear();
  dayDraftsMap.clear();

  currentWeekMeta = {
    number: data.number || null,
    currentNumber: data.currentNumber || null,
    offset: data.offset ?? currentOffset,
  };

  if (currentOffset === 0) {
    weekLabel.textContent = `Aktuelle Woche (KW ${data.week || '?'})`;
    weekLabel.classList.add('text-blue-400');
    weekLabel.classList.remove('text-slate-200');
  } else {
    const offsetText = currentOffset < 0 ? `${-currentOffset} zurück` : `${currentOffset} vor`;
    weekLabel.textContent = `KW ${data.week || '?'} (${offsetText})`;
    weekLabel.classList.remove('text-blue-400');
    weekLabel.classList.add('text-slate-200');
  }

  if (data.from && data.to) {
    dateLabel.textContent = `${data.from} - ${data.to}`;
    dateLabel.classList.remove('hidden');
  } else {
    dateLabel.classList.add('hidden');
  }

  data.days.forEach((day) => {
    const entriesState = JSON.stringify(day.entries || []);
    currentEntriesMap.set(day.date, entriesState);

    const drafts = Array.isArray(day.drafts) ? day.drafts.map((d) => ({ ...d })) : [];
    if (drafts.length === 0 && day.note && !day.note.startsWith('{')) {
      // legacy free-text note stays as free text only
    }
    dayDraftsMap.set(day.date, {
      text: day.note || '',
      drafts,
      presence: day.draftPresence || day.presenceKey || 'anwesend',
      location: day.draftLocation || day.locationKey || 'betrieb',
    });

    const card = document.createElement('div');
    card.className = 'bg-slate-800 rounded-xl p-4 shadow-lg border border-slate-700';
    card.dataset.date = day.date;

    const entries = Array.isArray(day.entries) ? day.entries : [];
    const isSingle8h =
      entries.length === 1 &&
      (entries[0].hours === '8h:00min' || entries[0].hours === '8h:0min');

    let entriesHtml = '';
    if (entries.length === 0) {
      entriesHtml = `<div class="bg-slate-900 p-3 rounded-lg text-sm text-slate-600 italic">Noch kein Eintrag</div>`;
    } else if (isSingle8h) {
      entriesHtml = `<div class="bg-slate-900 p-3 rounded-lg text-sm text-slate-300 whitespace-pre-wrap">${escapeHtml(entries[0].text) || '<span class="text-slate-600 italic">Kein Text</span>'}</div>`;
    } else {
      entriesHtml = entries
        .map(
          (entry) => `
        <div class="bg-slate-900 p-3 rounded-lg text-sm text-slate-300 mb-2 last:mb-0">
          <div class="flex justify-between items-start gap-2 mb-1">
            <div class="whitespace-pre-wrap flex-1">${escapeHtml(entry.text) || '<span class="text-slate-600 italic">Kein Text</span>'}</div>
            <span class="text-xs bg-slate-700 text-slate-300 py-0.5 px-2 rounded-full whitespace-nowrap">${entry.hours || ''}</span>
          </div>
        </div>`
        )
        .join('');
    }

    const locKey = day.locationKey || normalizeLocationClient(day.location);
    const presKey = day.presenceKey || normalizePresenceClient(day.presence);
    const locCls = LOCATION_COLORS[locKey] || LOCATION_COLORS.betrieb;
    const presCls = PRESENCE_COLORS[presKey] || PRESENCE_COLORS.anwesend;

    let notesSectionHtml = '';
    if (authToken) {
      const state = dayDraftsMap.get(day.date);
      notesSectionHtml = `
        <div class="mt-4 border-t border-slate-700 pt-3">
          <div class="flex flex-wrap gap-2 mb-2">
            <select data-role="location" data-date="${day.date}" class="bg-slate-700 text-xs rounded-lg px-2 py-1.5 text-white outline-none">
              <option value="betrieb" ${state.location === 'betrieb' ? 'selected' : ''}>🛠️ Betrieb</option>
              <option value="schule" ${state.location === 'schule' ? 'selected' : ''}>📚 BBS</option>
              <option value="lehrgang" ${state.location === 'lehrgang' ? 'selected' : ''}>📝 HWK</option>
            </select>
            <select data-role="presence" data-date="${day.date}" class="bg-slate-700 text-xs rounded-lg px-2 py-1.5 text-white outline-none">
              <option value="anwesend" ${state.presence === 'anwesend' ? 'selected' : ''}>👤 Anwesend</option>
              <option value="krank" ${state.presence === 'krank' ? 'selected' : ''}>🤒 Krank/AU</option>
              <option value="urlaub" ${state.presence === 'urlaub' ? 'selected' : ''}>🏖️ Urlaub</option>
              <option value="sonderurlaub" ${state.presence === 'sonderurlaub' ? 'selected' : ''}>Sonderurlaub</option>
              <option value="abwesend" ${state.presence === 'abwesend' ? 'selected' : ''}>🚫 Abwesend</option>
              <option value="feiertag" ${state.presence === 'feiertag' ? 'selected' : ''}>🏡 Feiertag</option>
            </select>
          </div>

          <h3 class="text-xs uppercase text-slate-400 font-semibold mb-1">Entwurf Tätigkeiten</h3>
          <div data-role="drafts" data-date="${day.date}" class="space-y-2 mb-2">
            ${renderDraftRows(day.date, state.drafts)}
          </div>
          <button data-role="add-draft" data-date="${day.date}" class="text-xs text-blue-400 hover:text-blue-300 mb-3">+ Tätigkeit hinzufügen</button>

          <h3 class="text-xs uppercase text-slate-400 font-semibold mb-1">Freie Notiz</h3>
          <textarea
            class="w-full bg-slate-700 border-none rounded-lg p-3 text-sm text-white placeholder-slate-400 focus:ring-2 focus:ring-blue-500 outline-none resize-y mb-3"
            rows="2"
            placeholder="Optionale Notiz..."
            data-role="freetext"
            data-date="${day.date}"
          >${escapeHtml(state.text)}</textarea>

          <button
            data-role="push"
            data-date="${day.date}"
            class="w-full bg-green-700 hover:bg-green-600 text-white text-sm font-medium py-2 rounded-lg transition disabled:opacity-50"
          >🔄 • Hochladen / Synchronisieren</button>
          <p data-role="push-status" data-date="${day.date}" class="text-xs text-slate-500 mt-1 hidden"></p>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="flex justify-between items-center mb-2">
        <h2 class="text-lg font-bold text-white">${day.day || ''} ${day.date}</h2>
        <span class="text-sm bg-blue-900 text-blue-200 py-1 px-3 rounded-full">${day.total || '0h:00min'}</span>
      </div>
      <div class="flex flex-wrap gap-1.5 mb-3">
        <span class="text-xs ${locCls} py-0.5 px-2 rounded-full">${LOCATION_LABELS[locKey] || day.location || '🛠️ Betrieb'}</span>
        <span class="text-xs ${presCls} py-0.5 px-2 rounded-full">${PRESENCE_LABELS[presKey] || day.presence || '👤 Anwesend'}</span>
      </div>
      <div class="mb-1">
        <h3 class="text-xs uppercase text-slate-400 font-semibold mb-1">Einträge (BLok)</h3>
        ${entriesHtml}
      </div>
      ${notesSectionHtml}
    `;

    daysContainer.appendChild(card);
  });

  if (authToken) bindNoteUi();
}

function renderDraftRows(date, drafts) {
  if (!drafts || drafts.length === 0) {
    return `<div class="text-xs text-slate-600 italic">Keine Entwurf-Tätigkeiten</div>`;
  }
  return drafts
    .map(
      (d, i) => `
    <div class="bg-slate-900 p-2 rounded-lg flex flex-col gap-2" data-draft-index="${i}">
      <textarea data-role="draft-text" data-date="${date}" data-index="${i}" rows="2"
        class="w-full bg-slate-800 border-none rounded p-2 text-sm text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-blue-500 resize-y"
        placeholder="Tätigkeit...">${escapeHtml(d.text || '')}</textarea>
      <div class="flex items-center gap-2">
        <input data-role="draft-hours" data-date="${date}" data-index="${i}" type="text"
          class="w-20 bg-slate-800 border-none rounded px-2 py-1 text-sm text-white outline-none focus:ring-1 focus:ring-blue-500"
          value="${escapeHtml(String(d.hours ?? '8'))}" placeholder="Std" />
        <span class="text-xs text-slate-500">Std</span>
        <button data-role="remove-draft" data-date="${date}" data-index="${i}"
          class="ml-auto text-xs text-red-400 hover:text-red-300">Entfernen</button>
      </div>
    </div>`
    )
    .join('');
}

function bindNoteUi() {
  document.querySelectorAll('[data-role="freetext"]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const date = e.target.dataset.date;
      const state = dayDraftsMap.get(date);
      if (!state) return;
      state.text = e.target.value;
      scheduleSave(date);
    });
  });

  document.querySelectorAll('[data-role="location"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      const date = e.target.dataset.date;
      const state = dayDraftsMap.get(date);
      if (!state) return;
      state.location = e.target.value;
      scheduleSave(date);
    });
  });

  document.querySelectorAll('[data-role="presence"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      const date = e.target.dataset.date;
      const state = dayDraftsMap.get(date);
      if (!state) return;
      state.presence = e.target.value;
      scheduleSave(date);
    });
  });

  document.querySelectorAll('[data-role="add-draft"]').forEach((el) => {
    el.addEventListener('click', (e) => {
      const date = e.target.dataset.date;
      const state = dayDraftsMap.get(date);
      if (!state) return;
      state.drafts.push({ text: '', hours: '8' });
      refreshDraftsUi(date);
      scheduleSave(date);
    });
  });

  document.querySelectorAll('[data-role="push"]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const date = e.target.dataset.date;
      await pushDay(date, e.target);
    });
  });

  bindDraftRowEvents();
}

function bindDraftRowEvents() {
  document.querySelectorAll('[data-role="draft-text"]').forEach((el) => {
    el.oninput = (e) => {
      const date = e.target.dataset.date;
      const idx = parseInt(e.target.dataset.index, 10);
      const state = dayDraftsMap.get(date);
      if (!state || !state.drafts[idx]) return;
      state.drafts[idx].text = e.target.value;
      scheduleSave(date);
    };
  });

  document.querySelectorAll('[data-role="draft-hours"]').forEach((el) => {
    el.oninput = (e) => {
      const date = e.target.dataset.date;
      const idx = parseInt(e.target.dataset.index, 10);
      const state = dayDraftsMap.get(date);
      if (!state || !state.drafts[idx]) return;
      state.drafts[idx].hours = e.target.value;
      scheduleSave(date);
    };
  });

  document.querySelectorAll('[data-role="remove-draft"]').forEach((el) => {
    el.onclick = (e) => {
      const date = e.target.dataset.date;
      const idx = parseInt(e.target.dataset.index, 10);
      const state = dayDraftsMap.get(date);
      if (!state) return;
      state.drafts.splice(idx, 1);
      refreshDraftsUi(date);
      scheduleSave(date);
    };
  });
}

function refreshDraftsUi(date) {
  const container = document.querySelector(`[data-role="drafts"][data-date="${date}"]`);
  const state = dayDraftsMap.get(date);
  if (!container || !state) return;
  container.innerHTML = renderDraftRows(date, state.drafts);
  bindDraftRowEvents();
}

function scheduleSave(date) {
  if (saveDebounceMap.has(date)) clearTimeout(saveDebounceMap.get(date));
  saveDebounceMap.set(
    date,
    setTimeout(() => saveNoteToWorker(date), 500)
  );
}

async function saveNoteToWorker(date) {
  if (!authToken) return;
  const state = dayDraftsMap.get(date);
  if (!state) return;
  const entriesState = currentEntriesMap.get(date) || '[]';

  try {
    await fetch(`${WORKER_URL}/notes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        date,
        text: state.text,
        drafts: state.drafts,
        presence: state.presence,
        location: state.location,
        entriesState,
      }),
    });
  } catch (err) {
    console.error('Failed to save note', err);
  }
}

async function pushDay(date, btn) {
  if (!authToken) return;
  const state = dayDraftsMap.get(date);
  if (!state) return;

  const activities = (state.drafts || []).filter((d) => (d.text || '').trim() || state.presence !== 'anwesend');
  if (activities.length === 0 && state.presence === 'anwesend') {
    alert('Keine Tätigkeiten zum Pushen vorhanden.');
    return;
  }

  const statusEl = document.querySelector(`[data-role="push-status"][data-date="${date}"]`);
  btn.disabled = true;
  if (statusEl) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = 'Push läuft…';
    statusEl.className = 'text-xs text-slate-400 mt-1';
  }

  try {
    const res = await fetch(`${WORKER_URL}/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        date,
        offset: currentOffset,
        weekNumber: currentWeekMeta.number,
        number: currentWeekMeta.number,
        activities: activities.length
          ? activities
          : [{ text: PRESENCE_LABELS[state.presence] || state.presence, hours: '8' }],
        location: state.location,
        presence: state.presence,
      }),
    });
    const data = await res.json();
    if (data.ok) {
      if (statusEl) {
        statusEl.textContent = `${data.created?.length || 0} Eintrag/Einträge gepusht.`;
        statusEl.className = 'text-xs text-green-400 mt-1';
      }
      setTimeout(() => loadData(), 800);
    } else {
      if (statusEl) {
        const extra = data.looksLikeLogin
          ? ' (Session/Login bei BLok fehlgeschlagen)'
          : data.targetNumber
            ? ` (Woche ${data.targetNumber})`
            : '';
        statusEl.textContent = (data.error || 'Push fehlgeschlagen') + extra;
        statusEl.className = 'text-xs text-red-400 mt-1';
      }
      console.warn('push result', data);
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = 'Netzwerkfehler beim Push';
      statusEl.className = 'text-xs text-red-400 mt-1';
    }
  } finally {
    btn.disabled = false;
  }
}

function normalizeLocationClient(raw) {
  const s = (raw || '').toLowerCase();
  if (s.includes('berufsschule') || s.includes('schule')) return 'schule';
  if (s.includes('überbetrieblich') || s.includes('lehrgang')) return 'lehrgang';
  return 'betrieb';
}

function normalizePresenceClient(raw) {
  const s = (raw || '').toLowerCase();
  if (s.includes('arbeitsunfähig') || s.includes('krank')) return 'krank';
  if (s.includes('sonderurlaub')) return 'sonderurlaub';
  if (s.includes('urlaub')) return 'urlaub';
  if (s.includes('feiertag')) return 'feiertag';
  if (s.includes('abwesend')) return 'abwesend';
  return 'anwesend';
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function handleLogin() {
  const password = passwordInput.value;
  if (!password) return;

  try {
    const res = await fetch(`${WORKER_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (res.ok) {
      const data = await res.json();
      authToken = data.token;
      localStorage.setItem('auth_token', authToken);
      loginModal.classList.add('hidden');
      passwordInput.value = '';
      updateAuthUi();
      loadData();
    } else {
      alert('Falsches Passwort!');
    }
  } catch (err) {
    alert('Fehler beim Anmelden.');
  }
}

authBtn.addEventListener('click', () => {
  if (authToken) {
    authToken = null;
    localStorage.removeItem('auth_token');
    updateAuthUi();
    loadData();
  } else {
    loginModal.classList.remove('hidden');
    passwordInput.focus();
  }
});

cancelLoginBtn.addEventListener('click', () => {
  loginModal.classList.add('hidden');
  passwordInput.value = '';
});

submitLoginBtn.addEventListener('click', handleLogin);

passwordInput.addEventListener('keyup', (e) => {
  if (e.key === 'Enter') handleLogin();
});

refreshBtn.addEventListener('click', loadData);

prevWeekBtn.addEventListener('click', () => {
  currentOffset--;
  loadData();
});

nextWeekBtn.addEventListener('click', () => {
  currentOffset++;
  loadData();
});

resetWeekBtn.addEventListener('click', () => {
  if (currentOffset !== 0) {
    currentOffset = 0;
    loadData();
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) =>
    console.error('Service Worker Registration failed', err)
  );
}

updateAuthUi();
loadData();
