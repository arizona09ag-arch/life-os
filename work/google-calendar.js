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

async function googleCalendarApi(path) {
  if (!lifeOsGoogleToken || Date.now() >= lifeOsGoogleTokenExpiresAt) {
    throw new Error('Сеанс Google истёк. Подключи аккаунт повторно.');
  }
  const response = await fetch('https://www.googleapis.com/calendar/v3' + path, {
    headers: { Authorization: 'Bearer ' + lifeOsGoogleToken }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body?.error?.message || ('Ошибка Google Calendar API: ' + response.status);
    if (response.status === 401) {
      lifeOsGoogleToken = null;
      lifeOsGoogleTokenExpiresAt = 0;
    }
    throw new Error(message);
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
    googleStatus('Google подключён. Доступ к событиям подтверждён; синхронизация ещё не включена.', true);
    if (typeof notify === 'function') notify('Google Calendar подключён');
  } catch (error) {
    googleStatus('Не удалось подключить Google: ' + (error.message || 'неизвестная ошибка'));
    if (typeof notify === 'function') notify('Подключение Google не завершено');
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
