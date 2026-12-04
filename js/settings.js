import { THEMES } from './data.js';
import { AI_PROVIDERS } from './ai.js';
import { GRADING_STRICTNESS } from './grader.js';
import { SRS_INTERVALS, formatDueBadge } from './srs.js';

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class SettingsPageView {
  constructor({
    containerEl,
    store,
    aiClient,
    syncManager,
    onApplyTheme,
    onOpenMap,
    onOpenExportModal,
    onToast,
  }) {
    this.containerEl = containerEl;
    this.store = store;
    this.aiClient = aiClient;
    this.syncManager = syncManager;
    this.onApplyTheme = onApplyTheme;
    this.onOpenMap = onOpenMap;
    this.onOpenExportModal = onOpenExportModal;
    this.onToast = onToast;

    this.activeSection = 'themes'; // 'themes' | 'ai' | 'sync' | 'srs' | 'archive'
    this.selectedAiProvider = this.aiClient.config.provider || 'anthropic';
    this.aiTestMessage = '';
    this.aiTestOk = null;
    this.syncBusyMsg = '';
  }

  openSection(section = 'themes') {
    this.activeSection = section;
    this.selectedAiProvider = this.aiClient.config.provider || 'anthropic';
    this.render();
  }

  render() {
    const sections = [
      { id: 'themes', label: 'Appearance & Themes', icon: '🎨' },
      { id: 'ai', label: 'AI API (Claude & OpenAI)', icon: '✨' },
      { id: 'sync', label: 'Google Sign-In & Cloud Sync', icon: '☁️' },
      { id: 'srs', label: 'Spaced Retention & Reminders', icon: '🔁' },
      { id: 'archive', label: 'Archive, Retired & Mastered', icon: '📦' },
    ];

    let content = '';
    if (this.activeSection === 'themes') content = this.renderThemesSection();
    else if (this.activeSection === 'ai') content = this.renderAiSection();
    else if (this.activeSection === 'sync') content = this.renderSyncSection();
    else if (this.activeSection === 'srs') content = this.renderSrsSection();
    else content = this.renderArchiveSection();

    this.containerEl.innerHTML = `
      <div class="dedicated-page-layout">
        <aside class="page-rail">
          <div class="rail-head">
            <h4>Settings</h4>
          </div>
          <div class="rail-list">
            ${sections
              .map(
                (s) => `
                <button type="button" class="rail-item ${this.activeSection === s.id ? 'is-active' : ''}" data-set-nav="${s.id}">
                  <div class="rail-item-top">
                    <span class="rail-item-name">${s.icon} ${s.label}</span>
                  </div>
                </button>
              `,
              )
              .join('')}
          </div>
        </aside>

        <div class="page-main-pane">
          <div class="settings-content-wrap">
            ${content}
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  renderThemesSection() {
    const currentTheme = this.store.state.settings.theme || 'cream-orange';
    return `
      <div class="settings-card">
        <div class="settings-card-head">
          <h2>Appearance &amp; Themes</h2>
          <p>Switch instantly between 6 curated palettes with Manrope typography.</p>
        </div>

        <div class="theme-grid">
          ${THEMES.map((t) => {
            const active = t.id === currentTheme;
            return `
              <button type="button" class="theme-card ${active ? 'is-active' : ''}" data-set-theme="${t.id}">
                <div class="theme-preview-strip" style="background:${t.swatches[0]}">
                  <span class="tp-chip" style="background:${t.swatches[1]};border:1px solid rgba(128,128,128,0.22)"></span>
                  <span class="tp-chip is-accent" style="background:${t.swatches[2]}"></span>
                  <span class="tp-chip" style="background:${t.swatches[3]}"></span>
                </div>
                <div class="theme-card-info">
                  <strong>${escHtml(t.name)} ${active ? '✓' : ''}</strong>
                  <span>${escHtml(t.desc)}</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-head">
          <h3>Typography</h3>
          <p>Ultro Studium uses <strong>Manrope</strong> with tabular numerals for timers, intervals, and progress rings.</p>
        </div>
        <div class="typo-sample">
          <div class="typo-headline">Industrial capitalism — Active Recall &amp; Spaced Retention</div>
          <div class="typo-sub">1h · 3h · 1d · 3d · 7d · 30d · 2mo · 25:00 · 94% Recall</div>
        </div>
      </div>
    `;
  }

  renderAiSection() {
    const provId = this.selectedAiProvider || this.aiClient.config.provider || 'anthropic';
    const prov = AI_PROVIDERS[provId] || AI_PROVIDERS.anthropic;
    const isActiveProv = this.aiClient.config.provider === prov.id;
    const modelVal = isActiveProv ? this.aiClient.config.model : prov.defaultModel;
    const keyVal = this.aiClient.getApiKey(prov.id);
    const rememberKey = Boolean(this.aiClient.config.rememberKey);

    return `
      <div class="settings-card">
        <div class="settings-card-head">
          <h2>AI API Connections</h2>
          <p>Connect <strong>Claude (Anthropic)</strong> or <strong>OpenAI</strong> in seconds to explain concepts, generate mind maps from PDFs, create exam quizzes, and grade Free Response answers.</p>
        </div>

        <div class="provider-pill-grid">
          ${Object.values(AI_PROVIDERS)
            .map((p) => {
              const selected = p.id === prov.id;
              const connected = this.aiClient.isConfigured(p.id);
              return `
                <button type="button" class="provider-card ${selected ? 'is-selected' : ''}" data-set-prov="${p.id}">
                  <div class="prov-top">
                    <strong>${escHtml(p.name)}</strong>
                    <span class="prov-status ${connected ? 'is-on' : ''}">${connected ? '● Ready' : 'Not set'}</span>
                  </div>
                  <span>${escHtml(p.badge)}</span>
                </button>
              `;
            })
            .join('')}
        </div>

        <form id="settingsAiForm" class="settings-form mt-10">
          <div class="policy-notice">
            <strong>Official API Key Only:</strong> ${escHtml(prov.helpText)}
            <a href="${prov.consoleUrl}" target="_blank" rel="noopener noreferrer" class="ext-link">Open API Keys Console ↗</a>
          </div>

          ${
            prov.id === 'local'
              ? `
                <div class="form-field">
                  <label for="setAiBaseUrl">OpenAI-Compatible Base URL</label>
                  <input id="setAiBaseUrl" type="url" class="form-control" value="${escHtml(this.aiClient.config.baseUrl || 'http://localhost:11434/v1')}" placeholder="http://localhost:11434/v1" />
                </div>
              `
              : ''
          }

          <div class="form-row-2">
            <div class="form-field">
              <label for="setAiModel">Model</label>
              <input id="setAiModel" list="setAiModelsList" type="text" class="form-control" value="${escHtml(modelVal)}" />
              <datalist id="setAiModelsList">
                ${prov.models.map((m) => `<option value="${escHtml(m)}"></option>`).join('')}
              </datalist>
            </div>

            <div class="form-field">
              <label for="setAiKey">${escHtml(prov.short)} API Key ${prov.requiresKey ? '(Required)' : '(Optional)'}</label>
              <input id="setAiKey" type="password" class="form-control" value="${escHtml(keyVal)}" placeholder="${escHtml(prov.placeholder)}" autocomplete="off" />
            </div>
          </div>

          <label class="checkbox-row">
            <input id="setAiRemember" type="checkbox" ${rememberKey ? 'checked' : ''} />
            <span>Remember API key in this browser’s localStorage (unchecked = session RAM only for privacy)</span>
          </label>

          ${
            this.aiTestMessage
              ? `<div class="inline-status ${this.aiTestOk ? 'is-ok' : 'is-err'}">${escHtml(this.aiTestMessage)}</div>`
              : ''
          }

          <div class="settings-form-actions">
            <button type="button" class="btn-soft" id="setAiClearBtn">Clear Key</button>
            <button type="button" class="btn-soft" id="setAiTestBtn">Test Connection</button>
            <button type="submit" class="btn-primary">Save &amp; Use ${escHtml(prov.short)}</button>
          </div>
        </form>
      </div>

      <div class="settings-card">
        <div class="settings-card-head">
          <h3>Free-Response Grading Rubric</h3>
          <p>Controls how strictly both the AI rubric grader and offline conceptual grader score written Quiz answers. Valid paraphrases always earn full credit.</p>
        </div>
        <div class="seg-row">
          ${Object.values(GRADING_STRICTNESS)
            .map((p) => {
              const active = (this.store.state.settings.gradingStrictness || 'balanced') === p.id;
              return `
                <button type="button" class="pill-tab ${active ? 'is-active' : ''}" data-set-strictness="${p.id}">
                  ${escHtml(p.label)} (${p.passPct}%+ passes)
                </button>
              `;
            })
            .join('')}
        </div>
        <p class="form-help mt-8">${escHtml((GRADING_STRICTNESS[this.store.state.settings.gradingStrictness || 'balanced'] || GRADING_STRICTNESS.balanced).shortDesc)}</p>
      </div>
    `;
  }

  renderSyncSection() {
    const cfg = this.syncManager.config;
    const st = this.syncManager.syncState;
    const signedIn = this.syncManager.isGoogleSignedIn();
    const user = cfg.googleUser;
    const currentOrigin = window.location.origin;
    const effectiveClientId = this.syncManager.getEffectiveGoogleClientId();
    const hasClientId = Boolean(effectiveClientId);
    const fromServer = this.syncManager.isServerClientIdConfigured();

    return `
      <div class="settings-card">
        <div class="settings-card-head">
          <h2>Google Account Sign-In &amp; Drive Sync</h2>
          <p>Sign in with your Google Account to sync all Mind Maps, Flashcards, and Spaced Retention progress across every device via your private Google Drive AppData folder.</p>
        </div>

        ${
          signedIn && user
            ? `
              <div class="google-profile-card">
                <div class="gp-left">
                  ${user.picture ? `<img src="${escHtml(user.picture)}" alt="" class="gp-avatar" />` : `<div class="gp-avatar-fallback">${escHtml((user.name || 'G')[0])}</div>`}
                  <div>
                    <strong>${escHtml(user.name)}</strong>
                    <span>${escHtml(user.email)} · Connected to Google Drive AppData</span>
                  </div>
                </div>
                <div class="gp-actions">
                  <button type="button" class="btn-primary btn-xs" id="syncGooglePushBtn">Sync Now</button>
                  <button type="button" class="btn-soft btn-xs" id="syncGooglePullBtn">Pull Latest</button>
                  <button type="button" class="btn-soft btn-xs" id="syncGoogleSignOutBtn">Sign Out</button>
                </div>
              </div>

              <div class="policy-notice mt-10">
                <strong>Use on Phone, Tablet &amp; Other PCs (No New Client ID Needed!):</strong>
                ${
                  fromServer
                    ? 'Your app already has <code>GOOGLE_CLIENT_ID</code> configured server-wide — just open this site on any other device and click <strong>Sign in with Google</strong>!'
                    : 'You never need to create a second Client ID. Copy your 1-click sign-in link below and open it on your other devices, or add <code>GOOGLE_CLIENT_ID</code> once in Vercel → Settings → Environment Variables so every device signs in automatically.'
                }
                <div class="settings-form-actions mt-8" style="justify-content:flex-start">
                  <button type="button" class="btn-soft btn-xs" id="copyDeviceSignInLinkBtn">📱 Copy 1-Click Sign-In Link for Other Devices</button>
                  <button type="button" class="btn-soft btn-xs" id="copyClientIdBtn">Copy Client ID</button>
                </div>
              </div>
            `
            : hasClientId
              ? `
                <div class="settings-form">
                  <div class="policy-notice">
                    <strong>✓ Google Sign-In Ready on This Device</strong>
                    ${
                      fromServer
                        ? 'Configured app-wide via server environment (<code>GOOGLE_CLIENT_ID</code>). Click below to sign in and automatically load your synced workspace.'
                        : 'Your existing Google Client ID is already saved here. Click below to sign in and automatically load or merge your Google Drive workspace.'
                    }
                  </div>

                  <div class="settings-form-actions" style="justify-content:flex-start">
                    <button type="button" class="btn-google-signin" id="googleSignInBtn">
                      <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.9-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.4 0 11.9-2.1 15.8-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.2C6.5 42.6 14.6 48 24 48z"/></svg>
                      <span>${user ? `Continue as ${escHtml(user.email || user.name)}` : 'Sign in with Google'}</span>
                    </button>
                    <button type="button" class="btn-soft" id="copyDeviceSignInLinkBtn">📱 Copy Link for Other Devices</button>
                  </div>

                  <details class="cf-deploy-details">
                    <summary>Advanced: View or change Google OAuth Client ID</summary>
                    <div class="form-field mt-8">
                      <label for="googleClientIdInput">Google Cloud Web OAuth Client ID (same ID works on all devices)</label>
                      <input id="googleClientIdInput" type="text" class="form-control" value="${escHtml(effectiveClientId)}" placeholder="1234567890-abc...apps.googleusercontent.com" />
                      <span class="form-help">
                        Tip: To skip pasting on any new device forever, add <code>GOOGLE_CLIENT_ID</code> = this exact ID in Vercel → Project Settings → Environment Variables and redeploy.
                      </span>
                    </div>
                  </details>
                </div>
              `
              : `
                <div class="settings-form">
                  <div class="policy-notice">
                    <strong>Already set up Google Sign-In on your PC?</strong> Do <strong>not</strong> create a second Client ID!
                    Either open the <strong>1-Click Sign-In Link</strong> copied from your PC, paste that exact same Client ID below once, or add <code>GOOGLE_CLIENT_ID</code> in Vercel Environment Variables so every device works automatically.
                  </div>

                  <div class="form-field">
                    <label for="googleClientIdInput">Google Cloud Web OAuth Client ID</label>
                    <input id="googleClientIdInput" type="text" class="form-control" value="${escHtml(cfg.googleClientId || '')}" placeholder="1234567890-abc...apps.googleusercontent.com" />
                    <span class="form-help">
                      First time only: in Google Cloud Console → Credentials → OAuth 2.0 Client ID (Web App), enable <strong>Google Drive API</strong> and add <code>${escHtml(currentOrigin)}</code> under Authorized JavaScript Origins. One Client ID works on every PC, phone, and tablet.
                    </span>
                  </div>

                  <div class="settings-form-actions" style="justify-content:flex-start">
                    <button type="button" class="btn-google-signin" id="googleSignInBtn">
                      <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.9-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.4 0 11.9-2.1 15.8-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.2C6.5 42.6 14.6 48 24 48z"/></svg>
                      <span>Sign in with Google</span>
                    </button>
                    <button type="button" class="btn-soft" id="copyOriginBtn">Copy Origin (${escHtml(currentOrigin)})</button>
                  </div>
                </div>
              `
        }
      </div>

      <div class="settings-card">
        <div class="settings-card-head">
          <h2>Cloudflare Workers + KV Cloud Sync</h2>
          <p>Prefer Cloudflare over Google Drive? Deploy the included <code>cloudflare/worker.js</code> to your Cloudflare account and paste your Worker URL + Sync Secret below.</p>
        </div>

        <form id="cfSyncForm" class="settings-form">
          <div class="form-row-2">
            <div class="form-field">
              <label for="cfUrlInput">Cloudflare Worker URL</label>
              <input id="cfUrlInput" type="url" class="form-control" value="${escHtml(cfg.cfWorkerUrl || '')}" placeholder="https://grove-study-sync.yourname.workers.dev" />
            </div>
            <div class="form-field">
              <label for="cfTokenInput">Sync Secret Token</label>
              <input id="cfTokenInput" type="password" class="form-control" value="${escHtml(cfg.cfToken || '')}" placeholder="Your SYNC_SECRET passphrase" />
            </div>
          </div>

          <div class="settings-form-actions">
            <button type="button" class="btn-soft" id="cfPullBtn">Pull from Cloudflare</button>
            <button type="button" class="btn-soft" id="cfPushBtn">Sync Now</button>
            <button type="submit" class="btn-primary">Save Cloudflare Config</button>
          </div>
        </form>

        <details class="cf-deploy-details mt-10">
          <summary>How to deploy your included Cloudflare Worker in 60 seconds</summary>
          <pre class="code-snippet">cd /Users/joelh/.gemini/antigravity/scratch/grove-study/cloudflare
npx wrangler kv namespace create GROVE_KV
# Paste the namespace id into wrangler.toml
npx wrangler secret put SYNC_SECRET
npx wrangler deploy</pre>
        </details>
      </div>

      <div class="settings-card">
        <div class="settings-card-head">
          <h3>Local Auto-Sync &amp; Manual Backup</h3>
          <p>
            ${
              this.syncManager.diskAvailable
                ? '✓ Local server disk persistence active — automatically saving to <code>data/workspace.json</code> alongside browser storage.'
                : 'Browser storage active. Run via <code>npm start</code> to enable local disk auto-backup.'
            }
            ${st.lastSyncedAt ? ` Last synced: <strong>${new Date(st.lastSyncedAt).toLocaleTimeString()}</strong> (${escHtml(st.lastProvider)}).` : ''}
          </p>
        </div>
        ${this.syncBusyMsg ? `<div class="inline-status is-ok">${escHtml(this.syncBusyMsg)}</div>` : ''}
        <div class="settings-form-actions" style="justify-content:flex-start">
          <button type="button" class="btn-soft" id="openExportFromSettingsBtn">Export / Restore JSON &amp; Mind Maps</button>
        </div>
      </div>
    `;
  }

  renderSrsSection() {
    const remindersOn = this.store.state.settings.remindersEnabled !== false;
    const maps = Object.values(this.store.state.maps);

    return `
      <div class="settings-card">
        <div class="settings-card-head">
          <h2>Spaced Retention Schedule &amp; Reminders</h2>
          <p>Strengthen long-term memory across the 7-stage retention ladder. Turn Spaced Retention on or off per mind map and study due reminders via Flashcards or Quiz Mode.</p>
        </div>

        <div class="srs-ladder-visual">
          ${SRS_INTERVALS.map(
            (iv, i) => `
              <div class="ladder-step">
                <span class="ladder-num">${i + 1}</span>
                <strong>${iv.label}</strong>
                <span>${iv.longLabel}</span>
              </div>
            `,
          ).join('')}
        </div>

        <label class="checkbox-row mt-10">
          <input type="checkbox" id="globalRemindersChk" ${remindersOn ? 'checked' : ''} />
          <span>Show in-app Spaced Review reminder bell &amp; due review notifications</span>
        </label>
      </div>

      <div class="settings-card">
        <div class="settings-card-head">
          <h3>Per-Mind-Map Spaced Retention</h3>
          <p>Toggle Spaced Retention ON or OFF individually for each mind map.</p>
        </div>

        <div class="srs-map-table">
          ${maps
            .map((m) => {
              const due = formatDueBadge(m.srs);
              const enabled = Boolean(m.srs?.enabled);
              return `
                <div class="srs-map-row">
                  <div>
                    <strong>${escHtml(m.title)}</strong>
                    <span class="srs-map-meta">${escHtml(m.status)} · ${escHtml(due.text)} · ${m.srs?.passedSessions || 0} passed review${m.srs?.passedSessions === 1 ? '' : 's'}</span>
                  </div>
                  <label class="switch-pill">
                    <input type="checkbox" data-set-map-srs="${m.id}" ${enabled ? 'checked' : ''} />
                    <span>${enabled ? 'ON' : 'OFF'}</span>
                  </label>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  renderArchiveSection() {
    const allMaps = Object.values(this.store.state.maps);
    const archived = allMaps.filter((m) => m.status === 'retired' || m.status === 'mastered');

    return `
      <div class="settings-card">
        <div class="settings-card-head">
          <h2>Archive — Mastered &amp; Retired Mind Maps</h2>
          <p>Mind maps you have truly mastered or retired when no longer needed are preserved safely here. You can inspect or restore any map back to your active folders anytime.</p>
        </div>

        ${
          archived.length
            ? `
              <div class="archive-list">
                ${archived
                  .map((m) => {
                    const folder = this.store.getFolder(m.folderId);
                    return `
                      <div class="archive-item-card">
                        <div class="arch-left">
                          <div class="arch-title-row">
                            <span class="status-pill is-${m.status}">${m.status === 'mastered' ? '★ Mastered' : '📦 Retired'}</span>
                            <strong>${escHtml(m.title)}</strong>
                          </div>
                          <span class="arch-sub">
                            ${escHtml(folder?.name || 'General')} · ${Object.keys(m.nodes).length} concepts ·
                            ${m.srs?.passedSessions || 0} spaced reviews passed
                            ${m.reflection ? ` · “${escHtml(m.reflection)}”` : ''}
                          </span>
                        </div>
                        <div class="arch-actions">
                          <button type="button" class="btn-soft btn-xs" data-arch-open="${m.id}">Open</button>
                          <button type="button" class="btn-primary btn-xs" data-arch-restore="${m.id}">Restore Active</button>
                          <button type="button" class="btn-danger-ghost btn-xs" data-arch-delete="${m.id}">Delete</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
            : `<div class="study-empty-card"><p style="margin:0">No mastered or retired mind maps in your archive yet. Use the Status pill in any mind map header to Retire or mark Mastered.</p></div>`
        }
      </div>
    `;
  }

  bindEvents() {
    this.containerEl.querySelectorAll('[data-set-nav]').forEach((b) => {
      b.addEventListener('click', () => {
        this.activeSection = b.dataset.setNav;
        this.render();
      });
    });

    // Themes
    this.containerEl.querySelectorAll('[data-set-theme]').forEach((b) => {
      b.addEventListener('click', () => {
        const themeId = b.dataset.setTheme;
        this.store.updateSettings({ theme: themeId });
        this.onApplyTheme?.(themeId);
        this.render();
        this.onToast?.(`Switched theme to ${THEMES.find((t) => t.id === themeId)?.name || themeId}`);
      });
    });

    // AI API section
    this.containerEl.querySelectorAll('[data-set-strictness]').forEach((b) => {
      b.addEventListener('click', () => {
        const level = b.dataset.setStrictness;
        this.store.updateSettings({ gradingStrictness: level });
        this.onToast?.(`Grading rubric set to ${GRADING_STRICTNESS[level]?.label || level}`);
        this.render();
      });
    });

    this.containerEl.querySelectorAll('[data-set-prov]').forEach((b) => {
      b.addEventListener('click', () => {
        this.selectedAiProvider = b.dataset.setProv;
        this.aiTestMessage = '';
        this.render();
      });
    });

    const aiForm = this.containerEl.querySelector('#settingsAiForm');
    if (aiForm) {
      const readAiForm = () => ({
        provider: this.selectedAiProvider,
        model: this.containerEl.querySelector('#setAiModel')?.value || '',
        baseUrl: this.containerEl.querySelector('#setAiBaseUrl')?.value || this.aiClient.config.baseUrl,
        apiKey: this.containerEl.querySelector('#setAiKey')?.value || '',
        rememberKey: Boolean(this.containerEl.querySelector('#setAiRemember')?.checked),
      });

      this.containerEl.querySelector('#setAiClearBtn')?.addEventListener('click', () => {
        this.aiClient.clearSavedKey(this.selectedAiProvider);
        this.aiTestMessage = 'Cleared API key.';
        this.aiTestOk = true;
        this.render();
      });

      this.containerEl.querySelector('#setAiTestBtn')?.addEventListener('click', async () => {
        this.aiClient.saveConfig(readAiForm());
        this.aiTestMessage = 'Testing connection…';
        this.aiTestOk = true;
        this.render();
        try {
          const reply = await this.aiClient.testConnection();
          this.aiTestMessage = `✓ Connected! Reply: "${reply.slice(0, 60)}"`;
          this.aiTestOk = true;
          this.onToast?.(`Connected to ${this.aiClient.getActiveProviderName()}!`);
        } catch (err) {
          this.aiTestMessage = `✕ ${err.message}`;
          this.aiTestOk = false;
        }
        this.render();
      });

      aiForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.aiClient.saveConfig(readAiForm());
        this.aiTestMessage = `Saved ${this.aiClient.getActiveProviderName()} settings (${readAiForm().rememberKey ? 'remembered locally' : 'session memory only'}).`;
        this.aiTestOk = true;
        this.onToast?.(`Active AI set to ${this.aiClient.getActiveProviderName()}`);
        this.render();
      });
    }

    // Sync section
    this.containerEl.querySelector('#copyOriginBtn')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(window.location.origin);
      this.onToast?.(`Copied ${window.location.origin}`);
    });

    this.containerEl.querySelector('#copyDeviceSignInLinkBtn')?.addEventListener('click', () => {
      const link = this.syncManager.getShareableSignInLink();
      if (!link) {
        this.onToast?.('Enter your Google Client ID first.', { type: 'warn' });
        return;
      }
      navigator.clipboard?.writeText(link);
      this.onToast?.('Copied 1-click Sign-In link! Open it on your phone, tablet, or other PC.');
    });

    this.containerEl.querySelector('#copyClientIdBtn')?.addEventListener('click', () => {
      const cid = this.syncManager.getEffectiveGoogleClientId();
      if (!cid) return;
      navigator.clipboard?.writeText(cid);
      this.onToast?.('Copied Google OAuth Client ID (for Vercel GOOGLE_CLIENT_ID env var)');
    });

    this.containerEl.querySelector('#googleSignInBtn')?.addEventListener('click', async () => {
      const cid = this.containerEl.querySelector('#googleClientIdInput')?.value || '';
      try {
        const user = await this.syncManager.signInWithGoogle(cid);
        this.onToast?.(`Signed in as ${user.email}!`);
        this.render();
      } catch (err) {
        this.onToast?.(err.message || 'Google Sign-In failed', { type: 'error' });
      }
    });

    this.containerEl.querySelector('#syncGooglePushBtn')?.addEventListener('click', async () => {
      try {
        await this.syncManager.pushToGoogleDrive();
        this.render();
      } catch (err) {
        this.onToast?.(err.message, { type: 'error' });
      }
    });

    this.containerEl.querySelector('#syncGooglePullBtn')?.addEventListener('click', async () => {
      try {
        await this.syncManager.pullFromGoogleDrive();
        this.render();
      } catch (err) {
        this.onToast?.(err.message, { type: 'error' });
      }
    });

    this.containerEl.querySelector('#syncGoogleSignOutBtn')?.addEventListener('click', () => {
      this.syncManager.signOutGoogle();
      this.onToast?.('Signed out of Google Account');
      this.render();
    });

    const cfForm = this.containerEl.querySelector('#cfSyncForm');
    if (cfForm) {
      const saveCf = () => {
        this.syncManager.saveConfig({
          provider: 'cloudflare',
          cfWorkerUrl: this.containerEl.querySelector('#cfUrlInput')?.value.trim() || '',
          cfToken: this.containerEl.querySelector('#cfTokenInput')?.value.trim() || '',
        });
      };
      cfForm.addEventListener('submit', (e) => {
        e.preventDefault();
        saveCf();
        this.onToast?.('Saved Cloudflare Workers sync settings');
        this.render();
      });
      this.containerEl.querySelector('#cfPushBtn')?.addEventListener('click', async () => {
        saveCf();
        try {
          await this.syncManager.pushToCloudflare();
          this.render();
        } catch (err) {
          this.onToast?.(err.message, { type: 'error' });
        }
      });
      this.containerEl.querySelector('#cfPullBtn')?.addEventListener('click', async () => {
        saveCf();
        try {
          await this.syncManager.pullFromCloudflare();
          this.render();
        } catch (err) {
          this.onToast?.(err.message, { type: 'error' });
        }
      });
    }

    this.containerEl.querySelector('#openExportFromSettingsBtn')?.addEventListener('click', () => {
      this.onOpenExportModal?.();
    });

    // SRS section
    this.containerEl.querySelector('#globalRemindersChk')?.addEventListener('change', (e) => {
      this.store.updateSettings({ remindersEnabled: e.target.checked });
      this.onToast?.(`In-app review reminders turned ${e.target.checked ? 'ON' : 'OFF'}`);
    });

    this.containerEl.querySelectorAll('[data-set-map-srs]').forEach((chk) => {
      chk.addEventListener('change', () => {
        this.store.setMapSrsEnabled(chk.dataset.setMapSrs, chk.checked);
        this.render();
      });
    });

    // Archive section
    this.containerEl.querySelectorAll('[data-arch-open]').forEach((b) => {
      b.addEventListener('click', () => this.onOpenMap?.(b.dataset.archOpen));
    });
    this.containerEl.querySelectorAll('[data-arch-restore]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.archRestore;
        this.store.setMapStatus(id, 'active');
        this.onToast?.('Restored mind map to active folders', { undo: true });
        this.render();
      });
    });
    this.containerEl.querySelectorAll('[data-arch-delete]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.archDelete;
        this.store.deleteMap(id);
        this.onToast?.('Deleted mind map', { undo: true });
        this.render();
      });
    });
  }
}
