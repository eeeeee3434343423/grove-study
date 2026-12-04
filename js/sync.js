// Sync Manager: Local Disk Auto-Sync + Official Google Account Sign-In (Google Drive AppData) + Cloudflare Worker KV Sync

const SYNC_CFG_KEY = 'grove_sync_config_v2';
const DRIVE_FILENAME = 'grove-study-workspace-v2.json';
// Optional public Web OAuth Client ID fallback (can also be supplied via Vercel GOOGLE_CLIENT_ID env var)
const DEFAULT_GOOGLE_CLIENT_ID = '';

function isValidGoogleClientId(val) {
  const s = String(val || '').trim();
  return s.length > 15 && /\.apps\.googleusercontent\.com$/i.test(s);
}

function getLatestWorkspaceTimestamp(data) {
  if (!data || !data.maps) return 0;
  let maxTs = 0;
  for (const m of Object.values(data.maps)) {
    const ts = Date.parse(m?.updatedAt || m?.createdAt || '') || 0;
    if (ts > maxTs) maxTs = ts;
  }
  for (const d of Object.values(data.customDecks || {})) {
    const ts = Date.parse(d?.updatedAt || d?.createdAt || '') || 0;
    if (ts > maxTs) maxTs = ts;
  }
  return maxTs;
}

function isUntouchedStarterWorkspace(state) {
  if (!state || !state.maps) return true;
  const mapIds = Object.keys(state.maps);
  const starterMapIds = new Set(['map-industrial', 'map-motion', 'map-learning']);
  if (mapIds.some((id) => !starterMapIds.has(id))) return false;
  const deckIds = Object.keys(state.customDecks || {});
  if (deckIds.some((id) => id !== 'deck-sample-doc')) return false;
  if ((state.missedBank || []).length > 0) return false;
  // Starter maps all share the exact same createdAt === updatedAt timestamp from initial seed
  for (const m of Object.values(state.maps)) {
    if (m.createdAt && m.updatedAt && m.createdAt !== m.updatedAt) return false;
  }
  return true;
}

function mergeWorkspaces(localState, remoteState) {
  // Merge folders by id (preserving remote order first, then any local-only folders)
  const folderMap = new Map();
  for (const f of remoteState.folders || []) folderMap.set(f.id, f);
  for (const f of localState.folders || []) {
    if (!folderMap.has(f.id)) folderMap.set(f.id, f);
  }

  // Merge maps by id, preferring the newer updatedAt copy so edits on neither device are lost
  const maps = { ...(remoteState.maps || {}) };
  for (const [id, localMap] of Object.entries(localState.maps || {})) {
    const remoteMap = maps[id];
    if (!remoteMap) {
      maps[id] = localMap;
    } else {
      const lTs = Date.parse(localMap.updatedAt || localMap.createdAt || '') || 0;
      const rTs = Date.parse(remoteMap.updatedAt || remoteMap.createdAt || '') || 0;
      if (lTs > rTs) maps[id] = localMap;
    }
  }

  // Merge custom decks by id (newer updatedAt wins)
  const customDecks = { ...(remoteState.customDecks || {}) };
  for (const [id, localDeck] of Object.entries(localState.customDecks || {})) {
    const remoteDeck = customDecks[id];
    if (!remoteDeck) {
      customDecks[id] = localDeck;
    } else {
      const lTs = Date.parse(localDeck.updatedAt || localDeck.createdAt || '') || 0;
      const rTs = Date.parse(remoteDeck.updatedAt || remoteDeck.createdAt || '') || 0;
      if (lTs > rTs) customDecks[id] = localDeck;
    }
  }

  // Merge missed questions deduplicated by question + sourceKey
  const missedMap = new Map();
  for (const item of [...(remoteState.missedBank || []), ...(localState.missedBank || [])]) {
    const k = `${item.sourceKey || ''}::${item.question || ''}`;
    if (!missedMap.has(k)) missedMap.set(k, item);
  }

  return {
    version: 2,
    activeMapId:
      remoteState.activeMapId && maps[remoteState.activeMapId]
        ? remoteState.activeMapId
        : localState.activeMapId && maps[localState.activeMapId]
          ? localState.activeMapId
          : Object.keys(maps)[0] || null,
    folders: [...folderMap.values()],
    maps,
    customDecks,
    missedBank: [...missedMap.values()].slice(0, 60),
    settings: {
      ...(localState.settings || {}),
      ...(remoteState.settings || {}),
    },
  };
}

export class GroveSyncManager {
  constructor({ store, onStatusChange, onToast }) {
    this.store = store;
    this.onStatusChange = onStatusChange;
    this.onToast = onToast;

    this.diskAvailable = false;
    this.serverGoogleClientId = '';
    this.googleAccessToken = '';
    this.googleTokenExpiresAt = 0;
    this.gisLoaded = false;
    this.justPairedViaLink = false;

    this.config = this.loadConfig();
    this.syncState = {
      busy: false,
      lastSyncedAt: null,
      lastProvider: 'local',
      error: null,
    };

    this.captureClientIdFromUrl();
  }

  loadConfig() {
    const defaults = {
      provider: 'local', // 'local' | 'google' | 'cloudflare'
      googleClientId: '',
      googleUser: null, // { name, email, picture }
      cfWorkerUrl: '',
      cfToken: '',
      cfUserKey: 'default',
      autoSync: true,
    };
    try {
      const raw = localStorage.getItem(SYNC_CFG_KEY);
      if (raw) return { ...defaults, ...JSON.parse(raw) };
    } catch {
      // Ignore
    }
    return defaults;
  }

  saveConfig(patch = {}) {
    this.config = { ...this.config, ...patch };
    try {
      localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(this.config));
    } catch {
      // Ignore
    }
    this.emitStatus();
  }

  captureClientIdFromUrl() {
    try {
      const url = new URL(window.location.href);
      let fromParam = url.searchParams.get('gclient') || url.searchParams.get('google_client_id') || '';
      let cameFromSearch = Boolean(fromParam);

      if (!fromParam && url.hash && url.hash.includes('gclient=')) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        fromParam = hashParams.get('gclient') || '';
      }

      const trimmed = (fromParam || '').trim();
      if (isValidGoogleClientId(trimmed)) {
        this.config = { ...this.config, googleClientId: trimmed, provider: 'google' };
        try {
          localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(this.config));
        } catch {
          // Ignore
        }
        this.justPairedViaLink = true;

        // Remove gclient from visible URL cleanly
        if (cameFromSearch) {
          url.searchParams.delete('gclient');
          url.searchParams.delete('google_client_id');
        } else {
          url.hash = '';
        }
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }

  getEffectiveGoogleClientId(override = '') {
    return (
      String(override || '').trim() ||
      String(this.config.googleClientId || '').trim() ||
      String(this.serverGoogleClientId || '').trim() ||
      DEFAULT_GOOGLE_CLIENT_ID
    );
  }

  hasGoogleClientId() {
    return Boolean(this.getEffectiveGoogleClientId());
  }

  isServerClientIdConfigured() {
    return Boolean(String(this.serverGoogleClientId || '').trim() || DEFAULT_GOOGLE_CLIENT_ID);
  }

  getShareableSignInLink() {
    const cid = this.getEffectiveGoogleClientId();
    if (!cid) return '';
    return `${window.location.origin}${window.location.pathname}?gclient=${encodeURIComponent(cid)}`;
  }

  emitStatus() {
    this.onStatusChange?.({
      config: this.config,
      syncState: this.syncState,
      isGoogleSignedIn: this.isGoogleSignedIn(),
      diskAvailable: this.diskAvailable,
      hasGoogleClientId: this.hasGoogleClientId(),
    });
  }

  isGoogleSignedIn() {
    return Boolean(
      this.config.googleUser &&
        this.googleAccessToken &&
        Date.now() < this.googleTokenExpiresAt,
    );
  }

  async init() {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const json = await res.json();
        this.diskAvailable = Boolean(json?.diskSync);
        if (typeof json?.googleClientId === 'string' && json.googleClientId.trim()) {
          this.serverGoogleClientId = json.googleClientId.trim();
        }
      }
    } catch {
      this.diskAvailable = false;
    }

    // If localStorage was empty and disk has a saved workspace, hydrate it cleanly
    if (this.diskAvailable) {
      try {
        const hasLocal = Boolean(localStorage.getItem('grove_study_workspace_v2'));
        if (!hasLocal) {
          const wRes = await fetch('/api/workspace');
          if (wRes.ok) {
            const diskData = await wRes.json();
            if (diskData && diskData.maps) {
              this.store.hydrateFromRemote(diskData);
              this.syncState.lastSyncedAt = new Date().toISOString();
              this.syncState.lastProvider = 'local-disk';
            }
          }
        }
      } catch {
        // Ignore
      }
    }
    this.emitStatus();
  }

  async pushAfterLocalSave(state) {
    // 1. Durable local disk backup via server.mjs
    if (this.diskAvailable) {
      try {
        await fetch('/api/workspace', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state),
        });
        this.syncState.lastSyncedAt = new Date().toISOString();
        this.syncState.lastProvider = 'local-disk';
      } catch {
        // Non-fatal
      }
    }

    if (!this.config.autoSync) {
      this.emitStatus();
      return;
    }

    // 2. Cloud sync (Google Drive AppData or Cloudflare KV)
    if (this.config.provider === 'google' && this.isGoogleSignedIn()) {
      await this.pushToGoogleDrive(state, { silent: true });
    } else if (this.config.provider === 'cloudflare' && this.config.cfWorkerUrl && this.config.cfToken) {
      await this.pushToCloudflare(state, { silent: true });
    } else {
      this.emitStatus();
    }
  }

  // ---------- Official Google Identity Services Sign-In & Drive AppData Sync ----------
  loadGisScript() {
    if (this.gisLoaded || window.google?.accounts?.oauth2) {
      this.gisLoaded = true;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        this.gisLoaded = true;
        resolve();
      };
      script.onerror = () => reject(new Error('Could not load Google Identity Services script.'));
      document.head.appendChild(script);
    });
  }

  async signInWithGoogle(clientIdInput = null) {
    const clientId = this.getEffectiveGoogleClientId(clientIdInput);
    if (!clientId) {
      throw new Error(
        'No Google Client ID configured on this device yet. Open the Sign-In Link from your PC, paste your existing Client ID, or set GOOGLE_CLIENT_ID in Vercel.',
      );
    }
    this.saveConfig({ googleClientId: clientId, provider: 'google' });
    await this.loadGisScript();

    const promptMode = this.config.googleUser ? '' : 'select_account';

    const requestToken = (promptValue) =>
      new Promise((resolve, reject) => {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
          hint: this.config.googleUser?.email || undefined,
          callback: (resp) => {
            if (resp?.error) {
              reject(new Error(`Google Sign-In error: ${resp.error_description || resp.error}`));
              return;
            }
            resolve(resp);
          },
          error_callback: (err) => {
            reject(new Error(err?.message || 'Google Sign-In popup closed or blocked.'));
          },
        });
        tokenClient.requestAccessToken({ prompt: promptValue });
      });

    let tokenResp;
    try {
      tokenResp = await requestToken(promptMode);
    } catch (err) {
      if (promptMode === '') {
        tokenResp = await requestToken('consent');
      } else {
        throw err;
      }
    }

    // Verify Google Drive AppData scope was actually granted (granular consent checkbox!)
    const grantedScopes = String(tokenResp?.scope || '');
    if (grantedScopes && !grantedScopes.includes('drive.appdata')) {
      tokenResp = await requestToken('consent');
      const rechecked = String(tokenResp?.scope || '');
      if (rechecked && !rechecked.includes('drive.appdata')) {
        throw new Error(
          'Google Drive permission was not checked on the sign-in screen. Please check the Google Drive box and try again.',
        );
      }
    }

    this.googleAccessToken = tokenResp.access_token;
    this.googleTokenExpiresAt = Date.now() + Number(tokenResp.expires_in || 3500) * 1000;

    // Fetch Google account profile
    const profRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${this.googleAccessToken}` },
    });
    if (!profRes.ok) throw new Error('Signed in, but could not load Google profile.');
    const profile = await profRes.json();

    this.saveConfig({
      provider: 'google',
      googleUser: {
        name: profile.name || profile.email,
        email: profile.email || '',
        picture: profile.picture || '',
      },
    });

    // CRITICAL: Check Google Drive FIRST so signing in on a second device pulls/merges instead of overwriting!
    await this.smartSyncAfterSignIn();
    return this.config.googleUser;
  }

  async smartSyncAfterSignIn() {
    this.syncState.busy = true;
    this.syncState.error = null;
    this.emitStatus();
    try {
      const existingId = await this.findDriveAppDataFileId();
      if (!existingId) {
        // First time syncing this Google account -> upload local workspace
        await this.pushToGoogleDrive(this.store.state, { silent: false });
        return;
      }

      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${existingId}?alt=media`, {
        headers: { Authorization: `Bearer ${this.googleAccessToken}` },
      });
      if (!res.ok) {
        await this.pushToGoogleDrive(this.store.state, { silent: false });
        return;
      }

      const remoteData = await res.json();
      if (!remoteData || !remoteData.maps) {
        await this.pushToGoogleDrive(this.store.state, { silent: false });
        return;
      }

      const localUntouched = isUntouchedStarterWorkspace(this.store.state);
      const localLatest = getLatestWorkspaceTimestamp(this.store.state);
      const remoteLatest = getLatestWorkspaceTimestamp(remoteData);

      if (localUntouched || remoteLatest >= localLatest) {
        // New device or Drive is newer: merge safely (preserving remote when local is untouched)
        const nextState = localUntouched ? remoteData : mergeWorkspaces(this.store.state, remoteData);
        this.store.hydrateFromRemote(nextState);
        this.syncState.lastSyncedAt = new Date().toISOString();
        this.syncState.lastProvider = 'google';
        if (!localUntouched) {
          await this.pushToGoogleDrive(this.store.state, { silent: true });
        }
        this.onToast?.('Loaded your synced study workspace from Google Drive!');
      } else {
        // Local has newer edits than Drive -> merge so nothing from Drive is lost, then upload
        const merged = mergeWorkspaces(this.store.state, remoteData);
        this.store.hydrateFromRemote(merged);
        await this.pushToGoogleDrive(this.store.state, { silent: false });
      }
    } finally {
      this.syncState.busy = false;
      this.emitStatus();
    }
  }

  signOutGoogle() {
    if (this.googleAccessToken && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(this.googleAccessToken);
      } catch {
        // Ignore
      }
    }
    this.googleAccessToken = '';
    this.googleTokenExpiresAt = 0;
    this.saveConfig({ googleUser: null, provider: 'local' });
  }

  async formatDriveError(res, actionLabel) {
    let detail = '';
    let reason = '';
    try {
      const json = await res.json();
      detail = json?.error?.message || '';
      reason = json?.error?.errors?.[0]?.reason || json?.error?.status || '';
    } catch {
      // Ignore parse error
    }
    if (res.status === 403) {
      if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(detail)) {
        return 'Google Drive API is disabled in your Google Cloud project. Enable "Google Drive API" in Google Cloud Console → APIs & Services → Library, wait 30s, then try again.';
      }
      if (reason === 'insufficientPermissions' || /insufficient.*scope|permission/i.test(detail)) {
        return 'Google Drive permission wasn’t granted. Click Sign Out, sign in again, and check the Google Drive AppData permission box.';
      }
    }
    return detail ? `${actionLabel} (${res.status}): ${detail}` : `${actionLabel} (${res.status})`;
  }

  async findDriveAppDataFileId() {
    const q = encodeURIComponent(`name='${DRIVE_FILENAME}' and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime)&q=${q}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.googleAccessToken}` },
    });
    if (!res.ok) throw new Error(await this.formatDriveError(res, 'Google Drive query failed'));
    const data = await res.json();
    return data?.files?.[0]?.id || null;
  }

  async pushToGoogleDrive(state = this.store.state, { silent = false } = {}) {
    if (!this.isGoogleSignedIn()) {
      throw new Error('Sign in with your Google Account first.');
    }
    this.syncState.busy = true;
    this.syncState.error = null;
    this.emitStatus();
    try {
      const existingId = await this.findDriveAppDataFileId();
      const boundary = 'grove_sync_boundary_9912';
      const metadata = existingId
        ? { name: DRIVE_FILENAME }
        : { name: DRIVE_FILENAME, parents: ['appDataFolder'] };
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
        `${JSON.stringify(state)}\r\n` +
        `--${boundary}--`;

      const uploadUrl = existingId
        ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

      const res = await fetch(uploadUrl, {
        method: existingId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${this.googleAccessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      });
      if (!res.ok) throw new Error(await this.formatDriveError(res, 'Google Drive sync failed'));

      this.syncState.lastSyncedAt = new Date().toISOString();
      this.syncState.lastProvider = 'google';
      if (!silent) this.onToast?.('Synced study workspace to Google Drive');
    } catch (err) {
      this.syncState.error = err.message;
      if (!silent) throw err;
    } finally {
      this.syncState.busy = false;
      this.emitStatus();
    }
  }

  async pullFromGoogleDrive() {
    if (!this.isGoogleSignedIn()) {
      throw new Error('Sign in with your Google Account first.');
    }
    this.syncState.busy = true;
    this.syncState.error = null;
    this.emitStatus();
    try {
      const fileId = await this.findDriveAppDataFileId();
      if (!fileId) {
        throw new Error('No saved Ultro Studium workspace found in your Google Drive yet. Click "Sync Now" to upload.');
      }
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${this.googleAccessToken}` },
      });
      if (!res.ok) throw new Error(await this.formatDriveError(res, 'Failed to download from Google Drive'));
      const data = await res.json();
      this.store.hydrateFromRemote(data);
      this.syncState.lastSyncedAt = new Date().toISOString();
      this.syncState.lastProvider = 'google';
      this.onToast?.('Pulled latest study data from Google Drive!');
    } finally {
      this.syncState.busy = false;
      this.emitStatus();
    }
  }

  // ---------- Cloudflare Workers + KV Sync ----------
  async pushToCloudflare(state = this.store.state, { silent = false } = {}) {
    const url = (this.config.cfWorkerUrl || '').trim().replace(/\/+$/, '');
    const token = (this.config.cfToken || '').trim();
    if (!url || !token) throw new Error('Enter your Cloudflare Worker URL and Sync Token first.');

    this.syncState.busy = true;
    this.syncState.error = null;
    this.emitStatus();
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Grove-User': this.config.googleUser?.email || this.config.cfUserKey || 'default',
        },
        body: JSON.stringify(state),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Cloudflare sync failed (${res.status})`);

      this.syncState.lastSyncedAt = new Date().toISOString();
      this.syncState.lastProvider = 'cloudflare';
      if (!silent) this.onToast?.('Synced study workspace to Cloudflare KV!');
    } catch (err) {
      this.syncState.error = err.message;
      if (!silent) throw err;
    } finally {
      this.syncState.busy = false;
      this.emitStatus();
    }
  }

  async pullFromCloudflare() {
    const url = (this.config.cfWorkerUrl || '').trim().replace(/\/+$/, '');
    const token = (this.config.cfToken || '').trim();
    if (!url || !token) throw new Error('Enter your Cloudflare Worker URL and Sync Token first.');

    this.syncState.busy = true;
    this.syncState.error = null;
    this.emitStatus();
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Grove-User': this.config.googleUser?.email || this.config.cfUserKey || 'default',
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Cloudflare pull failed (${res.status})`);
      if (!data || !data.maps) {
        throw new Error('No workspace saved on Cloudflare KV yet. Click "Sync Now" to upload first.');
      }
      this.store.hydrateFromRemote(data);
      this.syncState.lastSyncedAt = new Date().toISOString();
      this.syncState.lastProvider = 'cloudflare';
      this.onToast?.('Pulled latest study data from Cloudflare KV!');
    } finally {
      this.syncState.busy = false;
      this.emitStatus();
    }
  }
}
