// Klien API terpusat untuk backend Fastify wa-api.
//
// Sumber kredensial & host (berurutan):
//   1. Override VITE_WA_API_BASE bila diset saat build.
//   2. Konfigurasi runtime tersimpan di localStorage (`wa_blast_config`) — diisi
//      otomatis dari handshake launch token saat login.
//   3. Turunan dari hostname halaman (port backend 3100), dipakai bila belum ada
//      konfigurasi atau konfigurasi tersimpan menunjuk ke loopback.
//
// Semua modul halaman WAJIB memakai helper di sini, bukan fetch langsung,
// supaya penanganan header X-API-Key, error kuota (429), dan sesi kedaluwarsa
// konsisten di seluruh aplikasi.

// Catatan: jangan pernah mengambil host/API key dari dummyData. Nilai di file
// statis ikut ter-bundle ke JavaScript publik dan akan bocor ke semua pengunjung.

const STORAGE_USER = 'wa_blast_user';
const STORAGE_CONFIG = 'wa_blast_config';
// Token link peluncuran yang dipakai saat login. Dibandingkan dengan ?token=
// di URL untuk mengenali link milik akun lain, dan dipakai untuk kembali ke
// form PIN saat sesi berakhir.
const STORAGE_LAUNCH_TOKEN = 'wa_blast_launch_token';

/** Event window yang dikirim saat API key tidak berlaku lagi; didengar app.jsx. */
export const AUTH_EXPIRED_EVENT = 'wa-blast:auth-expired';

/** 403 yang berarti akun di-suspend (bukan sekadar akses ke satu sumber daya ditolak). */
function isSuspendMessage(message) {
  return /suspend/i.test(String(message || ''));
}

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
    this.isQuota = status === 429;
    // 403 biasa ("sesi bukan milik Anda", "butuh role admin") hanya menolak satu
    // permintaan. Sesi login dianggap berakhir hanya pada 401 (API key tidak
    // berlaku, mis. dirotasi dari panel) atau 403 karena akun di-suspend.
    this.isForbidden = status === 403;
    this.isUnauthorized = status === 401 || (status === 403 && isSuspendMessage(message));
  }
}

/**
 * Beri tahu app bahwa sesi berakhir. Dipanggil dari satu tempat (pembuat
 * error di bawah) supaya halaman mana pun yang menerima 401 mengembalikan
 * pengguna ke form PIN, bukan hanya halaman Dashboard.
 */
function notifyAuthExpired(err) {
  if (typeof window === 'undefined' || !err?.isUnauthorized) return;
  window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { message: err.message, status: err.status } }));
}

/** ApiError dari respons gagal; memicu logout bila sesi berakhir. */
function responseError(payload, status) {
  const err = new ApiError(extractErrorMessage(payload, status), status, payload);
  notifyAuthExpired(err);
  return err;
}

/** ApiError saat API key belum ada di browser (storage dihapus/rusak). */
function missingKeyError() {
  const err = new ApiError('API key belum tersinkron. Silakan masuk ulang melalui link peluncuran.', 401);
  notifyAuthExpired(err);
  return err;
}

/** Token link peluncuran yang terakhir dipakai login (atau null). */
export function getLaunchToken() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(STORAGE_LAUNCH_TOKEN) || null;
}

export function saveLaunchToken(token) {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(STORAGE_LAUNCH_TOKEN, token);
  else window.localStorage.removeItem(STORAGE_LAUNCH_TOKEN);
}

function readJson(storageKey) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

/** True bila host mengarah ke mesin browser sendiri (loopback). */
function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function isLoopbackBase(url) {
  try {
    return isLoopbackHost(new URL(String(url)).hostname);
  } catch {
    // URL relatif/tidak valid dianggap bukan loopback agar tidak salah buang.
    return false;
  }
}

export function getApiConfig() {
  const envBase = import.meta?.env?.VITE_WA_API_BASE;
  const saved = readJson(STORAGE_CONFIG);
  const savedUrl = saved?.url || saved?.serverUrl;
  const user = readJson(STORAGE_USER);
  const apiKey = user?.apiKey || saved?.apiKey || '';

  // Base default selalu diturunkan dari host yang sedang dipakai browser, jadi
  // dashboard yang dibuka lewat IP LAN otomatis menghubungi IP LAN itu juga.
  const pageHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const runtimeBase = typeof window !== 'undefined'
    ? `${window.location.protocol}//${pageHost}:3100/api/v1`
    : '';

  let base = envBase || savedUrl || runtimeBase;

  // Konfigurasi tersimpan yang menunjuk ke loopback hanya valid bila halaman
  // juga dibuka dari loopback. Kalau dashboard diakses dari host lain
  // (IP LAN / domain), base loopback itu akan memaksa browser menghubungi
  // dirinya sendiri dan berujung "tidak bisa menghubungi backend".
  if (!envBase && savedUrl && isLoopbackBase(savedUrl) && !isLoopbackHost(pageHost)) {
    base = runtimeBase;
    // Tulis ulang konfigurasi agar pemulihan ini tidak perlu diulang tiap request.
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_CONFIG, JSON.stringify({ url: runtimeBase, apiKey }));
    }
  }

  return { base: normalizeBase(base), apiKey };
}

/** Simpan hasil handshake (URL backend + API key) setelah login sukses. */
export function saveApiConfig({ url, apiKey }) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_CONFIG, JSON.stringify({ url: normalizeBase(url), apiKey }));
}

export function clearApiConfig() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_CONFIG);
}

/** Normalisasi nomor ke format numerik 628xxx yang diminta skema wa-api. */
export function normalizePhone(value) {
  return String(value ?? '').replace(/\D/g, '');
}

/** Ambil pesan error yang ramah dari payload Fastify ({ error } / { message }). */
function extractErrorMessage(payload, status) {
  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string' && payload.error) return payload.error;
    if (typeof payload.message === 'string' && payload.message) return payload.message;
  }
  if (status === 429) return 'Kuota pengiriman periode ini sudah tercapai.';
  if (status === 401) return 'Sesi berakhir. Masukkan PIN lagi.';
  if (status === 403) return 'Akun Anda tidak punya akses ke sumber daya ini.';
  return `Permintaan gagal (HTTP ${status || 'tanpa respons'}).`;
}

/**
 * Panggil endpoint wa-api dengan header autentikasi otomatis.
 * @param {string} path contoh: '/sessions' atau 'sessions'
 */
export async function apiFetch(path, { method = 'GET', body, signal, raw = false } = {}) {
  const { base, apiKey } = getApiConfig();
  if (!base) {
    throw new ApiError('Alamat backend wa-api belum dikonfigurasi. Masuk ulang melalui link dari panel wa-api.', 0);
  }
  if (!apiKey) {
    throw missingKeyError();
  }

  const url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = { 'X-API-Key': apiKey };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const hint = (isLoopbackBase(base) && !isLoopbackHost(window?.location?.hostname))
      ? ` Alamat backend (${base}) menunjuk ke komputer Anda sendiri, padahal dashboard dibuka dari ${window.location.hostname}. Hubungi backend lewat IP/domain server.`
      : ' Periksa koneksi jaringan ke server wa-api.';
    throw new ApiError(`Tidak bisa menghubungi backend wa-api (${url}).${hint}`, 0);
  }

  if (raw) return response;

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw responseError(payload, response.status);
  }
  return payload;
}

// ---------------- Endpoint wrapper ----------------

export function fetchSessions({ signal } = {}) {
  return apiFetch('/sessions', { signal }).then((res) => res?.sessions ?? []);
}

// ---------------- Data CRM (disimpan di MySQL dashboard) ----------------
//
// Endpoint ini dilayani Laravel dashboard sendiri (/api/crm/*), bukan wa-api.
// Nomor telepon tetap disimpan ternormalisasi (628xxx) agar cocok dengan
// skema kirim wa-api. Kepemilikan baris ditentukan dari API key yang dikirim,
// jadi klien tidak pernah mengirim user_id.

export async function crmFetch(path, { method = 'GET', body, signal } = {}) {
  const { apiKey } = getApiConfig();
  if (!apiKey) {
    throw missingKeyError();
  }

  const url = `/api/crm${path.startsWith('/') ? path : `/${path}`}`;
  const headers = { 'X-API-Key': apiKey, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    if (signal?.aborted) throw new ApiError('Permintaan dibatalkan.', 0);
    throw new ApiError('Tidak bisa menghubungi server dashboard. Periksa koneksi jaringan.', 0);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw responseError(payload, response.status);
  }
  return payload;
}

export function fetchContacts({ signal } = {}) {
  return crmFetch('/contacts', { signal }).then((res) => res?.contacts ?? []);
}

export function createContact(contact) {
  return crmFetch('/contacts', { method: 'POST', body: contact }).then((res) => res?.contact);
}

export function importContactsBatch(contactsList) {
  return crmFetch('/contacts/batch', { method: 'POST', body: { contacts: contactsList } });
}

export function updateContact(id, contact) {
  return crmFetch(`/contacts/${encodeURIComponent(id)}`, { method: 'PATCH', body: contact }).then((res) => res?.contact);
}

export function deleteContact(id) {
  return crmFetch(`/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function bulkUpdateContacts({ contactIds, group, groupMode, tagMode, tags, custom, customMode }) {
  return crmFetch('/contacts/bulk-update', {
    method: 'POST',
    body: { contactIds, group, groupMode, tagMode, tags, custom, customMode },
  });
}

export function bulkDeleteContacts(contactIds) {
  return crmFetch('/contacts/bulk-delete', {
    method: 'POST',
    body: { contactIds },
  });
}

export function fetchGroups({ signal } = {}) {
  return crmFetch('/groups', { signal }).then((res) => res?.groups ?? []);
}

export function createGroup(group) {
  return crmFetch('/groups', { method: 'POST', body: group }).then((res) => res?.group);
}

export function deleteGroup(id) {
  return crmFetch(`/groups/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchGroupContacts(id, { signal } = {}) {
  return crmFetch(`/groups/${encodeURIComponent(id)}/contacts`, { signal }).then((res) => res?.contacts ?? []);
}

export function fetchTemplates({ signal } = {}) {
  return crmFetch('/templates', { signal }).then((res) => res?.templates ?? []);
}

export function createTemplate(template) {
  return crmFetch('/templates', { method: 'POST', body: template }).then((res) => res?.template);
}

/**
 * Ubah template. `chatbot` berisi hasil sinkron ke aturan chatbot wa-api yang
 * memakai template ini: `{ updated }` bila berhasil, `{ error }` bila wa-api
 * tidak terjangkau (template tetap tersimpan).
 */
export function updateTemplate(id, template) {
  return crmFetch(`/templates/${encodeURIComponent(id)}`, { method: 'PATCH', body: template })
    .then((res) => ({ template: res?.template, chatbot: res?.chatbot ?? null }));
}

/** Hapus template. `chatbot` berisi `{ disabled, total }` atau `{ error }`. */
export function deleteTemplate(id) {
  return crmFetch(`/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------- Chatbot (aturan balas otomatis di wa-api) ----------------

export function fetchChatbotFlows({ signal } = {}) {
  return apiFetch('/chatbot/flows', { signal }).then((res) => res?.flows ?? []);
}

export function createChatbotFlow(flow) {
  return apiFetch('/chatbot/flows', { method: 'POST', body: flow }).then((res) => res?.flow);
}

export function updateChatbotFlow(id, patch) {
  return apiFetch(`/chatbot/flows/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
}

export function deleteChatbotFlow(id) {
  return apiFetch(`/chatbot/flows/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Simulasi: aturan mana yang menjawab teks ini. Tidak mengirim apa pun. */
export function testChatbot({ sessionId, text }) {
  return apiFetch('/chatbot/test', { method: 'POST', body: { sessionId, text } });
}

export function fetchCampaigns({ signal } = {}) {
  return crmFetch('/campaigns', { signal }).then((res) => res?.campaigns ?? []);
}

export function createCampaign(campaign) {
  return crmFetch('/campaigns', { method: 'POST', body: campaign }).then((res) => res?.campaign);
}

export function updateCampaign(id, patchBody) {
  return crmFetch(`/campaigns/${encodeURIComponent(id)}`, { method: 'PATCH', body: patchBody }).then((res) => res?.campaign);
}

export function deleteCampaign(id) {
  return crmFetch(`/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchUsage({ signal } = {}) {
  return apiFetch('/usage', { signal });
}

/**
 * Daftar pesan. `lite: true` meminta `fields=lite` (field tabel antrean saja,
 * teks dipotong 200 karakter). wa-api tidak pernah mengirim `mediaBase64` di
 * daftar; penggantinya `hasMedia`.
 */
export function fetchMessages(sessionId = 'all', { signal, batchId, limit, offset, status, phones, lite } = {}) {
  const params = new URLSearchParams();
  if (lite) params.set('fields', 'lite');
  if (batchId) params.set('batchId', batchId);
  if (limit != null) params.set('limit', String(limit));
  if (offset != null) params.set('offset', String(offset));
  if (status) params.set('status', Array.isArray(status) ? status.join(',') : status);
  if (phones && phones.length > 0) params.set('phones', phones.join(','));
  const qs = params.toString();
  return apiFetch(`/messages/${encodeURIComponent(sessionId)}${qs ? `?${qs}` : ''}`, { signal })
    .then((res) => {
      const list = Array.isArray(res?.messages) ? res.messages : [];
      return Object.assign(list, {
        messages: list,
        total: typeof res?.total === 'number' ? res.total : list.length,
        // Jam server saat respons dibuat: dasar hitung mundur pacing supaya
        // tidak terpengaruh selisih jam browser.
        serverNow: typeof res?.serverNow === 'number' ? res.serverNow : null,
      });
    });
}

export function fetchAutoRotateSettings({ signal } = {}) {
  return apiFetch('/autorotate/settings', { signal }).then((res) => res?.settings ?? null);
}

export function updateAutoRotateSettings(settings) {
  return apiFetch('/autorotate/settings', { method: 'PATCH', body: settings });
}

export function sendText({ sessionId, to, text, priority = 'normal', batchId }) {
  const body = { sessionId: sessionId || 'auto', to: normalizePhone(to), text, priority };
  if (batchId) body.batchId = batchId;
  return apiFetch('/messages/send', {
    method: 'POST',
    body,
  });
}

export function sendMedia({ sessionId, to, mediaType, mediaUrl, mediaBase64, mediaMimeType, fileName, caption, priority = 'normal', batchId }) {
  const body = {
    sessionId: sessionId || 'auto',
    to: normalizePhone(to),
    mediaType,
    caption,
    fileName,
    priority,
  };
  if (batchId) body.batchId = batchId;
  if (mediaUrl) body.mediaUrl = mediaUrl;
  if (mediaBase64) {
    body.mediaBase64 = mediaBase64;
    body.mediaMimeType = mediaMimeType;
  }
  return apiFetch('/messages/send-media', { method: 'POST', body });
}

/**
 * Kirim ulang pesan yang gagal atau dibatalkan.
 *
 * wa-api menolak (400) pesan yang masih antre atau sudah terkirim, supaya satu
 * nomor tidak menerima pesan yang sama dua kali.
 */
export function retryMessage(messageId) {
  return apiFetch(`/messages/${encodeURIComponent(messageId)}/retry`, {
    method: 'POST',
  });
}

/**
 * Start satuan: kirim satu pesan yang masih antre (`queued`/`pending`) sekarang,
 * walau sesi atau batch-nya dijeda. Pesan lain tetap tertahan; guard anti-ban
 * dan jeda aman (pacing) tetap berlaku.
 *
 * Balasan: `{ success, message, antreanDijeda }`.
 */
export function startMessage(messageId) {
  return apiFetch(`/messages/${encodeURIComponent(messageId)}/start`, {
    method: 'POST',
  });
}

/**
 * Stop satuan: batalkan satu pesan yang belum keluar ke WhatsApp
 * (`queued`/`pending`/`pacing`). Pesan yang dibatalkan bisa di-Retry.
 */
export function cancelMessage(messageId, reason) {
  return apiFetch(`/messages/${encodeURIComponent(messageId)}/cancel`, {
    method: 'POST',
    body: reason ? { reason } : {},
  });
}

export function sendLocation({ sessionId, to, latitude, longitude, name, address, batchId, priority }) {
  const body = {
    sessionId: sessionId || 'auto',
    to: normalizePhone(to),
    latitude: Number(latitude),
    longitude: Number(longitude),
    name,
    address,
  };
  if (batchId) body.batchId = batchId;
  if (priority) body.priority = priority;
  return apiFetch('/messages/send-location', {
    method: 'POST',
    body,
  });
}

export function sendBulk({ sessionId, recipients, text, priority = 'normal' }) {
  return apiFetch('/messages/send-bulk', {
    method: 'POST',
    body: {
      sessionId: sessionId || 'auto',
      recipients: (recipients || []).map(normalizePhone).filter(Boolean),
      text,
      priority,
    },
  });
}

/**
 * Bulk v2: kirim banyak pesan dengan payload PER PENERIMA dalam satu request.
 *
 * Berbeda dari `sendBulk` (satu teks seragam), bentuk ini menjaga personalisasi
 * (variabel kustom, spintax) dan mendukung pesan media/lokasi. `batchId` dipasok
 * klien supaya kontrol broadcast (pause/resume/clear) punya sasaran yang stabil.
 */
export function sendBulkMessages({ sessionId, batchId, optIn = false, messages }) {
  // wa-api selalu memasukkan send-bulk ke antrean normal (priority diabaikan).
  // `optIn` = "penerima sudah mengenal nomor ini". Penerima yang belum dikenal
  // wa-api lalu diperlakukan sesuai setelan sesi `kontakDitandai`: kuota kontak
  // baru ×3 (`longgar`) atau tanpa kuota kontak baru (`batasUmum`).
  const body = {
    sessionId: sessionId || 'auto',
    optIn: optIn === true,
    messages: (messages || [])
      .map((m) => ({ ...m, to: normalizePhone(m.to) }))
      .filter((m) => m.to),
  };
  if (batchId) body.batchId = batchId;
  return apiFetch('/messages/send-bulk', { method: 'POST', body });
}

export function fetchQueueStatus(sessionId, { signal } = {}) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/queue/status`, { signal });
}

/**
 * Sambungkan ulang sesi WhatsApp (pemilik sesi). Dipakai saat antrean
 * tertahan karena sesi terputus; antrean lanjut sendiri setelah tersambung.
 */
export function reconnectSession(sessionId) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/reconnect`, { method: 'POST', body: {} });
}

/**
 * Tindakan darurat: pindahkan pesan broadcast yang menunggu di sesi yang
 * putus ke sesi lain sekarang. `targetSessionId: 'auto'` = disebar lewat
 * aturan Auto-Rotate wa-api. `batchId` membatasi ke satu broadcast.
 */
export function moveQueue(sessionId, targetSessionId, batchId) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/queue/move`, {
    method: 'POST',
    body: batchId ? { targetSessionId, batchId } : { targetSessionId },
  });
}

export function pauseBatch(batchId, reason) {
  return apiFetch(`/batches/${encodeURIComponent(batchId)}/pause`, {
    method: 'POST',
    body: { reason },
  });
}

export function resumeBatch(batchId) {
  return apiFetch(`/batches/${encodeURIComponent(batchId)}/resume`, { method: 'POST' });
}

export function clearBatch(batchId, reason) {
  return apiFetch(`/batches/${encodeURIComponent(batchId)}/clear`, {
    method: 'POST',
    body: { reason },
  });
}

export function fetchBatchStatus(batchId, { signal } = {}) {
  return apiFetch(`/batches/${encodeURIComponent(batchId)}/status`, { signal });
}

/**
 * Ringkasan satu broadcast (batch): hitungan per status atas SELURUH pesan,
 * `pending`, `done`, `isPaused`, `pauseReason`, dan `recipients`
 * (`{ id, to, sessionId, status, errorDetail, createdAt, updatedAt }`, maks.
 * 5.000, `truncated` bila lebih).
 */
export function fetchBatchSummary(batchId, { signal } = {}) {
  return apiFetch(`/batches/${encodeURIComponent(batchId)}/summary`, { signal });
}

/**
 * Statistik pesan per rentang waktu (dihitung di SQL wa-api).
 * Balasan: `{ since, until, groupBy, total, byStatus, buckets: [{ at, total, sent, ... }],
 * batches: [{ batchId, total, byStatus, lastAt }] }`. Bucket memakai waktu masuk
 * antrean (UTC) dan status pesan saat ini.
 */
export function fetchMessageStats({ since, until, groupBy = 'hour', sessionId, scope, signal } = {}) {
  const params = new URLSearchParams();
  if (scope === 'all') params.set('scope', 'all');
  if (since) params.set('since', since);
  if (until) params.set('until', until);
  if (groupBy) params.set('groupBy', groupBy);
  if (sessionId) params.set('sessionId', sessionId);
  return apiFetch(`/messages/stats?${params.toString()}`, { signal });
}

export function fetchAntiBanStatus(sessionId, { signal } = {}) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/antiban`, { signal });
}

/**
 * Setelan anti-ban ringkas (wa-api >= 566e1ad): preset + angka tiap preset,
 * jam kirim (termasuk bypass dan jendela khusus sesi), batas kirim + pemakaian,
 * kuota kontak baru, warm-up, dan `izin` (apa yang boleh diubah pemanggil).
 */
export function fetchAntiBanSettings(sessionId, { signal } = {}) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/antiban/settings`, { signal });
}

/**
 * Ubah sebagian setelan anti-ban: `{ preset?, jamKirim?, kontakDitandai? }`.
 * `jamKirim` berisi `bypass`, `jendela` ({ mulai, selesai } atau null = ikut
 * preset), `pesanSatuanIkut`, `batasPesanSatuanPerJam`. `kontakDitandai`:
 * 'longgar' | 'batasUmum' (perlakuan broadcast bertanda "penerima sudah
 * mengenal"). Preset `custom`/`config` khusus admin.
 */
export function updateAntiBanSettings(sessionId, patch) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/antiban/settings`, {
    method: 'PATCH',
    body: patch,
  });
}

/**
 * Bypass darurat kuota kontak baru di wa-api, berbatas waktu (1-24 jam).
 * `batchId` membatasinya ke satu broadcast (disarankan); kosong = semua pesan
 * sesi. Lonjakan blokir, awal pemanasan, dan sanksi 463/475 tetap menahan.
 */
export function setKontakBaruBypass(sessionId, { enabled, jam, batchId, alasan } = {}) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/antiban/kontak-baru-bypass`, {
    method: 'PUT',
    body: enabled ? { enabled: true, jam, batchId: batchId || null, alasan: alasan || null } : { enabled: false },
  });
}

/**
 * Status "dikenal" sejumlah nomor bagi satu sesi (wa-api, maks 1000 per
 * panggilan): `sumber` 'inbox' (pernah mengirim pesan ke sesi ini),
 * 'tctoken' (punya token kontak tepercaya WhatsApp) atau null (kontak baru).
 * Status ini milik NOMOR PENGIRIM: kontak yang dikenal sesi A belum tentu
 * dikenal sesi B. Daftar panjang dipecah per 1000 dan hasilnya digabung.
 */
export async function checkKnownContacts(sessionId, phones, { signal } = {}) {
  const unik = [...new Set((phones || []).map((p) => normalizePhone(p)).filter(Boolean))];
  const hasil = [];
  let tokenDiperiksa = true;
  for (let i = 0; i < unik.length; i += 1000) {
    const res = await apiFetch(`/sessions/${encodeURIComponent(sessionId)}/kontak-dikenal`, {
      method: 'POST',
      body: { nomor: unik.slice(i, i + 1000) },
      signal,
    });
    hasil.push(...(res?.hasil || []));
    if (res && res.tokenDiperiksa === false) tokenDiperiksa = false;
  }
  const ringkasan = {
    total: hasil.length,
    dikenal: hasil.filter((h) => h.dikenal).length,
    inbox: hasil.filter((h) => h.sumber === 'inbox').length,
    tctoken: hasil.filter((h) => h.sumber === 'tctoken').length,
    baru: hasil.filter((h) => !h.dikenal).length,
  };
  return { tokenDiperiksa, ringkasan, hasil };
}

export function updateAntiBanPreset(sessionId, preset) {
  return updateAntiBanSettings(sessionId, { preset });
}

export function pauseQueue(sessionId, reason) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/queue/pause`, {
    method: 'POST',
    body: { reason },
  });
}

export function resumeQueue(sessionId) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/queue/resume`, { method: 'POST' });
}

export function clearQueue(sessionId, reason, batchId) {
  return apiFetch(`/sessions/${encodeURIComponent(sessionId)}/queue/clear`, {
    method: 'POST',
    body: { reason, batchId },
  });
}

/**
 * Unggah media TEMPLATE ke storage dashboard (permanen).
 *
 * Template disimpan berhari-hari, jadi berkasnya tidak boleh dititipkan ke
 * `/media/upload` wa-api yang menghapusnya setelah 6 jam. Server dashboard
 * menyimpan berkas di disk `public` dan mengembalikan URL absolut
 * (`APP_URL/storage/...`) yang diunduh wa-api saat pesan dikirim.
 *
 * Balasan: `{ id, url, fileName, mimeType, size, mediaType }`.
 */
export async function uploadTemplateMedia(file) {
  const { apiKey } = getApiConfig();
  if (!apiKey) {
    throw missingKeyError();
  }

  const form = new FormData();
  form.append('file', file);

  let response;
  try {
    // Content-Type sengaja tidak diisi: browser menambahkan boundary multipart.
    response = await fetch('/api/crm/media', {
      method: 'POST',
      headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
      body: form,
    });
  } catch {
    throw new ApiError('Gagal mengunggah berkas: server dashboard tidak bisa dihubungi.', 0);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.status === 413) {
    throw new ApiError('Berkas terlalu besar untuk diterima server dashboard.', 413, payload);
  }
  if (!response.ok || !payload?.url) {
    throw responseError(payload, response.status);
  }
  return payload;
}

/**
 * Unggah media SEKALI KIRIM ke wa-api (`/media/upload`, dihapus otomatis
 * setelah 6 jam). Cocok untuk Playground; jangan dipakai untuk template.
 */
export async function uploadMediaFile(file) {
  const { base, apiKey } = getApiConfig();
  if (!apiKey) {
    throw missingKeyError();
  }

  // Backend wa-api punya dua jalur unggah:
  //   1. body biner mentah dengan Content-Type asli berkas (jalur utama), atau
  //   2. JSON base64 (cadangan bila tipe berkas tidak dikenali parser Fastify).
  const isKnownBinaryType = /^(image|video|audio)\//i.test(file.type)
    || ['application/pdf', 'application/octet-stream'].includes(file.type);

  let response;
  try {
    if (isKnownBinaryType) {
      response = await fetch(`${base}/media/upload`, {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name || ''),
        },
        body: file,
      });
    } else {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''));
        reader.onerror = () => reject(new Error('Berkas tidak bisa dibaca di browser.'));
        reader.readAsDataURL(file);
      });
      response = await fetch(`${base}/media/upload`, {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: base64, mimeType: file.type, fileName: file.name }),
      });
    }
  } catch {
    throw new ApiError('Gagal mengunggah berkas: backend wa-api tidak bisa dihubungi.', 0);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload?.url) {
    throw responseError(payload, response.status);
  }
  return payload;
}

/** Format angka dengan pemisah ribuan tanpa memaksa locale tertentu. */
export function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('id-ID');
}

export { STORAGE_USER, STORAGE_CONFIG, STORAGE_LAUNCH_TOKEN };

// ---------- Inbox (riwayat dua arah: masuk dari arsip /inbound, keluar dari /messages wa-api) ----------

/**
 * Daftar percakapan inbox.
 *
 * Mengembalikan `{ conversations, sessions, sessionsKnown, outboundAvailable,
 * outboundEnabled }`. `sessions` berisi `{ id, name, phone, status }` untuk
 * pemilih sesi — hanya sesi yang masih terdaftar di wa-api, karena riwayat
 * sesi yang sudah dihapus tidak ikut terhapus dan tidak boleh muncul lagi.
 *
 * `sessionsKnown` false berarti daftar sesi tidak dapat diambil (gateway mati);
 * pemanggil sebaiknya menampilkan id apa adanya, bukan mengosongkan pilihan.
 * `outboundAvailable` false berarti riwayat terkirim tidak tersedia.
 */
export function fetchInbox({ signal, limit = 50, sessionId = '', direction = '' } = {}) {
  const q = new URLSearchParams({ limit: String(limit) });
  if (sessionId) q.set('sessionId', sessionId);
  if (direction) q.set('direction', direction);
  return crmFetch(`/inbox?${q.toString()}`, { signal }).then((res) => ({
    conversations: res?.conversations ?? [],
    sessions: (res?.sessions ?? []).map((s) =>
      typeof s === 'string'
        ? { id: s, name: null, phone: null, status: null }
        : { id: s.id, name: s.name ?? null, phone: s.phone ?? null, status: s.status ?? null },
    ),
    sessionsKnown: res?.sessionsKnown !== false,
    outboundAvailable: res?.outboundAvailable !== false,
    outboundEnabled: res?.outboundEnabled !== false,
  }));
}

/**
 * Riwayat satu percakapan, dua arah.
 *
 * `degraded` berarti pesan masuk berhasil dibaca tetapi riwayat terkirim tidak
 * dapat diambil dari wa-api. `truncated` berarti percakapan lebih panjang dari
 * batas yang dikirim server.
 */
export function fetchConversation({ sessionId, phone, limit, signal }) {
  const q = new URLSearchParams({ sessionId, phone });
  if (limit) q.set('limit', String(limit));
  return crmFetch(`/inbox/conversation?${q.toString()}`, { signal }).then((res) => ({
    messages: res?.messages ?? [],
    degraded: Boolean(res?.degraded),
    truncated: Boolean(res?.truncated),
    outboundEnabled: res?.outboundEnabled !== false,
  }));
}
