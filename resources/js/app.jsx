import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './lib/theme';
import { Layout } from './components/Layout';
import { DashboardPage } from './Pages/Dashboard';
import { ContactsPage } from './Pages/Contacts';
import { GroupsPage } from './Pages/Groups';
import { InboxPage } from './Pages/Inbox';
import { TemplatesPage } from './Pages/Templates';
import { ChatbotPage } from './Pages/Chatbot';
import { BroadcastPage } from './Pages/Broadcast';
import { PlaygroundPage } from './Pages/Playground';
import { SettingsPage } from './Pages/Settings';
import { LoginPage } from './Pages/Auth/Login';
import {
  AUTH_EXPIRED_EVENT,
  clearApiConfig,
  getLaunchToken,
  saveLaunchToken,
  createCampaign,
  crmFetch,
  deleteCampaign,
  fetchCampaigns,
  fetchGroups,
  fetchSessions,
  fetchTemplates,
  updateCampaign,
  STORAGE_USER,
} from './lib/api';

/**
 * Baca sesi login tersimpan saat app dimuat.
 *
 * Link milik akun lain: dashboard yang sudah login sebagai A lalu dibuka lewat
 * link B tidak boleh tetap sebagai A. Token `?token=` yang berbeda dari token
 * login tersimpan (atau login lama yang tokennya belum tercatat) = keluar dan
 * minta PIN untuk token baru. Token sama = tetap masuk tanpa PIN.
 */
function bacaSesiAwal() {
  if (typeof window === 'undefined') return { user: null, notice: null };
  // Hasilnya disimpan sekali per muat halaman. Fungsi ini menghapus storage
  // saat link milik akun lain; bila dipanggil lagi (modul entry dieksekusi dua
  // kali oleh HMR Vite di mode dev), panggilan kedua tidak boleh kehilangan
  // pesan "link berbeda" karena storage-nya sudah kosong.
  if (!window.__waBlastSesiAwal) window.__waBlastSesiAwal = hitungSesiAwal();
  return window.__waBlastSesiAwal;
}

function hitungSesiAwal() {
  const saved = localStorage.getItem(STORAGE_USER);
  let user = null;
  try {
    user = saved ? JSON.parse(saved) : null;
  } catch {
    /* abaikan data rusak */
  }
  if (!user) return { user: null, notice: null };

  const urlToken = new URLSearchParams(window.location.search).get('token');
  if (urlToken && urlToken !== getLaunchToken()) {
    localStorage.removeItem(STORAGE_USER);
    clearApiConfig();
    saveLaunchToken(null);
    return {
      user: null,
      notice: `Link ini berbeda dengan link yang dipakai masuk${user.name ? ` sebagai ${user.name}` : ''}. Masukkan PIN untuk link ini.`,
    };
  }
  return { user, notice: null };
}

/**
 * Akar aplikasi dashboard.
 *
 * Data CRM (grup, kontak, template, broadcast) dimuat sekali di sini lalu
 * diteruskan ke halaman yang memakainya, supaya berpindah tab tidak memicu
 * muat ulang dan tiap halaman melihat data yang sama.
 */
export function StandaloneApp() {
  const [currentTab, setCurrentTab] = useState('dashboard');
  const [blastLaunchGroup, setBlastLaunchGroup] = useState('');
  const [sesiAwal] = useState(bacaSesiAwal);
  const [user, setUser] = useState(sesiAwal.user);
  // Pesan di form PIN setelah keluar paksa (sesi berakhir / ganti akun).
  const [loginNotice, setLoginNotice] = useState(sesiAwal.notice);
  const [sessions, setSessions] = useState([]);
  const [groups, setGroups] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [contactCount, setContactCount] = useState(0);

  const handleLogin = (userData, launchToken) => {
    setUser(userData);
    setLoginNotice(null);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_USER, JSON.stringify(userData));
      saveLaunchToken(launchToken || null);
    }
  };

  /**
   * Keluar dan kembali ke form PIN.
   *
   * `expired`: keluar paksa karena API key tidak berlaku (401, mis. dirotasi
   * dari panel) atau akun di-suspend. Token link disimpan supaya form PIN
   * langsung siap untuk link yang sama. Keluar manual menghapus token juga,
   * sehingga masuk lagi butuh link dari panel.
   */
  const handleLogout = useCallback(({ expired = false, message = null } = {}) => {
    setUser(null);
    setSessions([]);
    setGroups([]);
    setTemplates([]);
    setCampaigns([]);
    setContacts([]);
    setContactCount(0);
    clearApiConfig();
    setLoginNotice(expired ? (message || 'Sesi berakhir, masukkan PIN lagi.') : null);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_USER);
      const token = expired ? getLaunchToken() : null;
      if (!expired) saveLaunchToken(null);
      const tujuan = token ? `/auth/launch?token=${encodeURIComponent(token)}` : '/auth/launch';
      window.history.replaceState({}, '', tujuan);
    }
  }, []);

  // 401 dari halaman mana pun (lib/api.js mengirim event ini) = sesi berakhir.
  useEffect(() => {
    const onExpired = (e) => {
      const st = e?.detail?.status;
      const msg = e?.detail?.message || '';
      handleLogout({
        expired: true,
        message: st === 403 && /suspend/i.test(msg)
          ? `${msg} Masuk lagi setelah akun diaktifkan.`
          : 'Sesi berakhir, masukkan PIN lagi.',
      });
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [handleLogout]);

  // Daftar sesi WhatsApp milik user (dipakai pemilih nomor di Playground & Blast Engine).
  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await fetchSessions());
    } catch {
      // Kegagalan sinkronisasi sesi tidak boleh memblokir UI; halaman terkait
      // menampilkan pesan errornya sendiri.
    }
  }, []);

  // Daftar grup dipakai lintas halaman: pemilih segmen di Kontak, target di
  // Blast Engine, dan ringkasan di halaman Grup.
  const refreshGroups = useCallback(async () => {
    try {
      setGroups(await fetchGroups());
    } catch {
      /* halaman terkait menampilkan errornya sendiri */
    }
  }, []);

  const refreshTemplates = useCallback(async () => {
    try {
      setTemplates(await fetchTemplates());
    } catch {
      /* halaman terkait menampilkan errornya sendiri */
    }
  }, []);

  const refreshCampaigns = useCallback(async () => {
    try {
      const daftar = await fetchCampaigns();
      setCampaigns(daftar);
      return daftar;
    } catch {
      /* halaman terkait menampilkan errornya sendiri */
      return null;
    }
  }, []);

  // Muat kontak dari CRM untuk lencana sidebar dan autocomplete pencarian.
  const refreshContacts = useCallback(async () => {
    try {
      const res = await crmFetch('/contacts');
      const list = Array.isArray(res?.contacts) ? res.contacts : [];
      setContacts(list);
      setContactCount(list.length);
    } catch {
      /* dibiarkan apa adanya bila gagal */
    }
  }, []);

  /**
   * Simpan broadcast baru ke MySQL lalu sisipkan hasilnya ke state.
   *
   * Mengembalikan objek broadcast (termasuk id dari server) supaya Broadcast
   * langsung bisa memilihnya dan membuka antreannya.
   */
  const handleCampaignCreate = useCallback(async (payload) => {
    const created = await createCampaign({
      name: payload.name,
      batchId: payload.batchId,
      groupName: payload.groupName,
      targetType: payload.targetType,
      targetTags: payload.targetTags,
      targetGroups: payload.targetGroups,
      optIn: payload.optIn,
      templateId: payload.templateId,
      templateTitle: payload.templateTitle,
      messageSource: payload.messageSource,
      messageContent: payload.messageContent,
      sessionUsed: payload.sessionUsed,
      totalRecipients: payload.totalRecipients,
      status: payload.status,
      queue: payload.queue,
    });
    if (created) setCampaigns((prev) => [created, ...prev]);
    return created;
  }, []);

  /**
   * Perbarui broadcast (status, statistik, atau antrean target).
   * Hasil dari server dipakai untuk menggantikan entri lama di state.
   */
  const handleCampaignUpdate = useCallback(async (id, patchBody) => {
    const updated = await updateCampaign(id, patchBody);
    if (updated) {
      setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, ...updated } : c)));
    }
    return updated;
  }, []);

  const handleCampaignDelete = useCallback(async (id) => {
    await deleteCampaign(id);
    setCampaigns((prev) => prev.filter((c) => c.id !== id));
  }, []);

  useEffect(() => {
    if (!user) return;
    void refreshSessions();
    void refreshGroups();
    void refreshTemplates();
    void refreshCampaigns();
    void refreshContacts();
    const timer = setInterval(() => void refreshSessions(), 30000);
    return () => clearInterval(timer);
  }, [user, refreshSessions, refreshGroups, refreshTemplates, refreshCampaigns, refreshContacts]);

  // SPA freshness: re-fetch kontak setiap pindah tab agar tag/segmen yang
  // diubah di satu halaman langsung terlihat konsisten di halaman lain
  // (Blast Engine, Segmen, Playground memakai data kontak global).
  useEffect(() => {
    if (!user) return;
    void refreshContacts();
  }, [currentTab, user, refreshContacts]);

  if (!user) {
    return (
      <ThemeProvider>
        <LoginPage onLogin={handleLogin} notice={loginNotice} />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <Layout
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        user={user}
        onLogout={handleLogout}
        metrics={{
          totalContacts: contactCount,
          totalGroups: groups.length,
          totalTemplates: templates.length,
        }}
      >
        {currentTab === 'dashboard' && (
          <DashboardPage onNavigate={setCurrentTab} campaigns={campaigns} />
        )}
        {currentTab === 'contacts' && (
          <ContactsPage
            groups={groups}
            onGroupsRefresh={refreshGroups}
            onContactsChange={() => {
              void refreshGroups();
              void refreshCampaigns();
            }}
            onContactsChanged={() => {
              void refreshContacts();
              void refreshCampaigns();
            }}
          />
        )}
        {currentTab === 'groups' && (
          <GroupsPage
            contacts={contacts}
            onNavigate={setCurrentTab}
            onGroupsChange={refreshGroups}
            onContactsChange={refreshContacts}
            onStartBroadcast={(groupName) => {
              setBlastLaunchGroup(groupName);
              setCurrentTab('broadcast');
            }}
          />
        )}
        {currentTab === 'inbox' && <InboxPage />}
        {currentTab === 'chatbot' && (
          <ChatbotPage templates={templates} sessions={sessions} onTemplatesRefresh={refreshTemplates} />
        )}
        {currentTab === 'templates' && (
          <TemplatesPage contacts={contacts} onTemplatesChange={refreshTemplates} />
        )}
        {currentTab === 'broadcast' && (
          <BroadcastPage
            groups={groups}
            templates={templates}
            sessions={sessions}
            campaigns={campaigns}
            onCampaignsRefresh={refreshCampaigns}
            contacts={contacts}
            launchGroup={blastLaunchGroup}
            onLaunchConsumed={() => setBlastLaunchGroup('')}
            onSessionsRefresh={refreshSessions}
            onCampaignCreate={handleCampaignCreate}
            onCampaignUpdate={handleCampaignUpdate}
            onCampaignDelete={handleCampaignDelete}
          />
        )}
        {currentTab === 'playground' && (
          <PlaygroundPage templates={templates} sessions={sessions} contacts={contacts} />
        )}
        {currentTab === 'settings' && (
          <SettingsPage user={user} sessions={sessions} />
        )}
      </Layout>
    </ThemeProvider>
  );
}

// Support both standard Inertia page rendering and Direct mount fallback
const el = document.getElementById('app');
if (el) {
  // Root dipakai ulang bila modul ini dieksekusi lagi (HMR Vite di mode dev
  // bisa memuat entry dua kali); createRoot kedua pada container yang sama
  // membuat dua pohon React berebut satu elemen.
  if (!el.__waBlastRoot) el.__waBlastRoot = createRoot(el);
  el.__waBlastRoot.render(<StandaloneApp />);
}
