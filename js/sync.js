// Sync Manager: Local Disk Auto-Sync + Official Google Account Sign-In (Google Drive AppData) + Cloudflare Worker KV Sync

const SYNC_CFG_KEY = 'grove_sync_config_v2';
const DRIVE_FILENAME = 'grove-study-workspace-v2.json';

export class GroveSyncManager {
  constructor({ store, onStatusChange, onToast }) {
    this.store = store;
    this.onStatusChange = onStatusChange;
    this.onToast = onToast;

    this.diskAvailable = false;
    this.googleAccessToken = '';
    this.googleTokenExpiresAt = 0;
    this.gisLoaded = false;

    this.config = this.loadConfig();
    this.syncState = {
      busy: false,
      lastSyncedAt: null,
      lastProvider: 'local',
      error: null,
    };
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

  emitStatus() {
    this.onStatusChange?.({
      config: this.config,
      syncState: this.syncState,
      isGoogleSignedIn: this.isGoogleSignedIn(),
      diskAvailable: this.diskAvailable,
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
    const clientId = (clientIdInput || this.config.googleClientId || '').trim();
    if (!clientId) {
      throw new Error('Enter your Google Cloud Web OAuth Client ID first (see quick setup steps below).');
    }
    this.saveConfig({ googleClientId: clientId, provider: 'google' });
    await this.loadGisScript();

    const tokenResp = await new Promise((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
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
      tokenClient.requestAccessToken({ prompt: 'consent' });
    });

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

    // Immediately pull or push so Google Drive AppData is synced
    await this.pushToGoogleDrive(this.store.state, { silent: false });
    return this.config.googleUser;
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

  async findDriveAppDataFileId() {
    const q = encodeURIComponent(`name='${DRIVE_FILENAME}' and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime)&q=${q}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.googleAccessToken}` },
    });
    if (!res.ok) throw new Error(`Google Drive query failed (${res.status})`);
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
      if (!res.ok) throw new Error(`Google Drive sync failed (${res.status})`);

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
        throw new Error('No saved Grove workspace found in your Google Drive yet. Click "Sync Now" to upload.');
      }
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${this.googleAccessToken}` },
      });
      if (!res.ok) throw new Error(`Failed to download from Google Drive (${res.status})`);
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
