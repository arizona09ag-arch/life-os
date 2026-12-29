'use strict';
// LIFE OS — Google Calendar OAuth connection layer.
// Access tokens stay in memory only; no client secret or refresh token is stored.
const LIFE_OS_GOOGLE_CLIENT_ID = '62316469028-gig4f59td4tiphu7dfinb6kb6nhod8da.apps.googleusercontent.com';
const LIFE_OS_GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
let lifeOsGoogleToken = null;
let lifeOsGoogleTokenExpiresAt = 0;
let lifeOsGoogleTokenClient = null;
let lifeOsGooglePendingResolve = null;
let lifeOsGooglePendingReject = null;
let lifeOsGoogleScriptPromise = null;

function googleStatus(message, connected = false) {
  const node = document.getElementById('googleCalendarStatus');
  const connect = document.getElementById('googleCalendarConnect');
  const disconnect = document.getElementById('googleCalendarDisconnect');
  if (node) node.textContent = message;
  if (connect) connect.hidden = connected;
  if (disconnect) disconnect.hidden = !connected;
}

function loadGoogleIdentityServices() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (lifeOsGoogleScriptPromise) return lifeOsGoogleScriptPromise;
  lifeOsGoogleScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => window.google?.accounts?.oauth2 ? resolve() : reject(new Error('Библиотека Google Identity Services не загрузилась.'));
    script.onerror = () => reject(new Error('Не удалось загрузить Google Identity Services. Проверь интернет-соединение.'));
    document.head.appendChild(script);
  }).catch(error => {
    lifeOsGoogleScriptPromise = null;
    throw error;
  });
  return lifeOsGoogleScriptPromise;
}

function googleTokenRequest(prompt) {
  return new Promise((resolve, reject) => {
    lifeOsGooglePendingResolve = resolve;
    lifeOsGooglePendingReject = reject;
    if (!lifeOsGoogleTokenClient) {
      lifeOsGoogleTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: LIFE_OS_GOOGLE_CLIENT_ID,
        scope: LIFE_OS_GOOGLE_SCOPE,
        callback: response => {
          const done = lifeOsGooglePendingResolve;
          const fail = lifeOsGooglePendingReject;
          lifeOsGooglePendingResolve = null;
          lifeOsGooglePendingReject = null;
          if (response.error) {
            fail?.(new Error(response.error_description || response.error));
            return;
          }
          if (!response.access_token) {
            fail?.(new Error('Google не вернул токен доступа.'));
            return;
          }
          lifeOsGoogleToken = response.access_token;
          lifeOsGoogleTokenExpiresAt = Date.now() + Math.max(0, Number(response.expires_in || 3600) - 60) * 1000;
          done?.(response.access_token);
        },
        error_callback: error => {
          const fail = lifeOsGooglePendingReject;
          lifeOsGooglePendingResolve = null;
          lifeOsGooglePendingReject = null;
          fail?.(new Error(error?.message || 'Окно авторизации Google было закрыто или заблокировано.'));
        }
      });
    }
    lifeOsGoogleTokenClient.requestAccessToken({ prompt: prompt || '' });
  });
}

async function googleCalendarApi(path, options = {}) {
  if (!lifeOsGoogleToken || Date.now() >= lifeOsGoogleTokenExpiresAt) {
    throw new Error('Сеанс Google истёк. Подключи аккаунт повторно.');
  }
  const response = await fetch('https://www.googleapis.com/calendar/v3' + path, {
    method: options.method || 'GET',
    headers: { Authorization: 'Bearer ' + lifeOsGoogleToken, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body?.error?.message || ('Ошибка Google Calendar API: ' + response.status);
    if (response.status === 401) {
      lifeOsGoogleToken = null;
      lifeOsGoogleTokenExpiresAt = 0;
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return body;
}

async function connectGoogleCalendar() {
  const button = document.getElementById('googleCalendarConnect');
  if (button) button.disabled = true;
  googleStatus('Подключаем Google…');
  try {
    await loadGoogleIdentityServices();
    await googleTokenRequest('consent');
    // Verify that the granted token can actually read the primary calendar's events.
    await googleCalendarApi('/calendars/primary/events?maxResults=1&singleEvents=true');
    googleStatus('Google подключён. Можно запускать синхронизацию.', true);
    if (typeof notify === 'function') notify('Google Calendar подключён');
  } catch (error) {
    googleStatus('Не удалось подключить Google: ' + (error.message || 'неизвестная ошибка'));
    if (typeof notify === 'function') notify('Подключение Google не завершено');
  } finally {
    if (button) button.disabled = false;
  }
}


function googleEndDateTime(date, time, minutes) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const dt = new Date(y, m - 1, d, hh, mm + Math.max(15, Number(minutes) || 30), 0, 0);
  const pad = n => String(n).padStart(2, '0');
  return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()) +
    'T' + pad(dt.getHours()) + ':' + pad(dt.getMinutes()) + ':00';
}

async function syncGoogleCalendar() {
  const button = document.getElementById('googleCalendarSync');
  if (button) button.disabled = true;
  googleStatus('Синхронизируем задачи с Google Calendar…', true);
  try {
    if (!lifeOsGoogleToken || Date.now() >= lifeOsGoogleTokenExpiresAt) {
      await loadGoogleIdentityServices();
      await googleTokenRequest('');
    }
    if (typeof state === 'undefined' || !Array.isArray(state.tasks)) {
      throw new Error('Не удалось получить задачи LIFE OS.');
    }
    const tasks = state.tasks.filter(t => !t.repeat);
    let created = 0, updated = 0, skipped = state.tasks.length - tasks.length, conflicts = 0;
    const calendar = await googleCalendarApi('/calendars/primary');
    const calendarTimeZone = calendar.timeZone || 'UTC';
    for (const task of tasks) {
      if (!task || !task.title || !task.date) { skipped++; continue; }
      const body = {
        summary: task.title,
        description: [task.description, task.notes, task.links].filter(Boolean).join('\n\n'),
        extendedProperties: { private: { lifeOsTaskId: String(task.id) } }
      };
      if (!task.time) {
        const [y, m, d] = task.date.split('-').map(Number);
        const next = new Date(y, m - 1, d + 1);
        const pad = n => String(n).padStart(2, '0');
        const endDate = next.getFullYear() + '-' + pad(next.getMonth() + 1) + '-' + pad(next.getDate());
        body.start = { date: task.date };
        body.end = { date: endDate };
      } else {
        body.start = { dateTime: task.date + 'T' + task.time + ':00', timeZone: calendarTimeZone };
        body.end = { dateTime: googleEndDateTime(task.date, task.time, task.minutes), timeZone: calendarTimeZone };
      }
      const payloadSignature = JSON.stringify(body);
      if (task.gcalUpdated) body.extendedProperties.private.lifeOsLastSynced = task.gcalUpdated;
      let result;
      if (task.gcalId) {
        try {
          const remote = await googleCalendarApi('/calendars/primary/events/' + encodeURIComponent(task.gcalId));
          if (task.gcalUpdated && remote.updated && remote.updated !== task.gcalUpdated) {
            conflicts++;
            continue;
          }
          if (task.gcalUpdated && remote.updated === task.gcalUpdated && task.gcalPayload === payloadSignature) {
            skipped++;
            continue;
          }
          result = await googleCalendarApi('/calendars/primary/events/' + encodeURIComponent(task.gcalId), { method: 'PATCH', body });
          updated++;
        } catch (error) {
          if (error.status !== 404) throw error;
          result = await googleCalendarApi('/calendars/primary/events', { method: 'POST', body });
          created++;
        }
      } else {
        // Recover an event created by a previous interrupted run before inserting a new one.
        const existing = await googleCalendarApi('/calendars/primary/events?maxResults=1&privateExtendedProperty=' +
          encodeURIComponent('lifeOsTaskId=' + String(task.id)));
        const match = existing.items?.[0];
        if (match?.id) {
          result = await googleCalendarApi('/calendars/primary/events/' + encodeURIComponent(match.id), { method: 'PATCH', body });
          updated++;
        } else {
          result = await googleCalendarApi('/calendars/primary/events', { method: 'POST', body });
          created++;
        }
      }
      task.gcalId = result.id;
      task.gcalUpdated = result.updated || '';
      task.gcalPayload = payloadSignature;
    }
    if (typeof save === 'function') save();
    const message = 'Синхронизация завершена: создано ' + created + ', обновлено ' + updated +
      ', конфликтов ' + conflicts + ', пропущено ' + skipped + '.';
    googleStatus(message, true);
    if (typeof notify === 'function') notify(message);
  } catch (error) {
    googleStatus('Ошибка синхронизации: ' + (error.message || 'неизвестная ошибка'), !!lifeOsGoogleToken);
    if (typeof notify === 'function') notify('Синхронизация не завершена');
  } finally {
    if (button) button.disabled = false;
  }
}

function disconnectGoogleCalendar() {
  const token = lifeOsGoogleToken;
  lifeOsGoogleToken = null;
  lifeOsGoogleTokenExpiresAt = 0;
  lifeOsGoogleTokenClient = null;
  if (token && window.google?.accounts?.oauth2) {
    google.accounts.oauth2.revoke(token, () => {});
  }
  googleStatus('Google не подключён.');
  if (typeof notify === 'function') notify('Сеанс Google отключён');
}

document.addEventListener('DOMContentLoaded', () => {
  googleStatus('Google не подключён.');
});
