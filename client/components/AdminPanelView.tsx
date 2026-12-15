import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Code,
  BarChart,
  Trash2,
  Edit,
  Plus,
  ArrowUp,
  ArrowDown,
  ShieldAlert,
  Users,
  Image as ImageIcon,
  Sliders,
  LogOut,
  RefreshCw,
  Server,
  Sparkles,
  CreditCard,
} from 'lucide-react';
import type { CentralAiAdminConfig, CentralModelSlot, ModelCapability } from '../../shared/types';
import {
  fetchAdminCentralAiConfig,
  testAdminCentralAiConfig,
  updateAdminCentralAiConfig,
} from '../services/api';
import { AdminPricingView } from './AdminPricingView';
import { MarcoLogo } from './MarcoLogo';

interface UserItem {
  id: string;
  name?: string;
  email: string;
  role: 'admin' | 'user';
  disabled?: boolean;
  joinedDate?: string;
  isOwnerAdmin?: boolean;
}

interface SuggestionChip {
  id: string;
  label: string;
  prompt: string;
  icon: string;
  enabled: boolean;
}

interface SiteSettings {
  siteName: string;
  tagline: string;
  heroTitle: string;
  greetings: {
    morning: string;
    afternoon: string;
    evening: string;
    night: string;
  };
}

interface AdminPanelViewProps {
  currentUser: UserItem;
  onClose: () => void;
  onLogout: () => void;
  showToast: (msg: string) => void;
  onCentralAiUpdated?: () => Promise<void>;
}

const DEFAULT_CHIPS: SuggestionChip[] = [
  {
    id: 'chip-1',
    label: 'Design a resilient system',
    prompt: 'Compare a modular monolith vs event-driven microservices for a 10-person engineering team. Include a Mermaid architecture diagram.',
    icon: 'Cpu',
    enabled: true,
  },
  {
    id: 'chip-2',
    label: 'Build a live code artifact',
    prompt: 'Create a sleek, self-contained HTML + CSS + JS Pomodoro focus timer widget with dark styling and sound-free visual progress.',
    icon: 'Code',
    enabled: true,
  },
  {
    id: 'chip-3',
    label: 'Analyze & visualize data',
    prompt: 'Generate a realistic quarterly SaaS metrics breakdown in a Markdown table plus a Chart.js JSON block showing MRR growth.',
    icon: 'BarChart',
    enabled: true,
  },
];

const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'MARCO AI',
  tagline: 'Multi-Model Studio',
  heroTitle: 'Every capable model, one focused workspace.',
  greetings: {
    morning: 'Good morning, {name}',
    afternoon: 'Good afternoon, {name}',
    evening: 'Good evening, {name}',
    night: 'Good night, {name}',
  },
};

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  currentUser,
  onClose,
  onLogout,
  showToast,
  onCentralAiUpdated,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'ai_gateway' | 'pricing' | 'logo' | 'chips' | 'settings' | 'users'
  >('ai_gateway');

  // Centralized AI Gateway state
  const [aiConfig, setAiConfig] = useState<CentralAiAdminConfig | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTestResults, setAiTestResults] = useState<
    Array<{
      slot: 1 | 2 | 3 | 4;
      modelId: string;
      label: string;
      enabled: boolean;
      ok: boolean;
      status: number;
      message: string;
    }> | null
  >(null);

  // Logo state
  const [logoPreview, setLogoPreview] = useState<string | null>(() => {
    try {
      return localStorage.getItem('marco_logo');
    } catch {
      return null;
    }
  });

  // Chips state
  const [chips, setChips] = useState<SuggestionChip[]>(() => {
    try {
      const saved = localStorage.getItem('marco_chips');
      return saved ? JSON.parse(saved) : DEFAULT_CHIPS;
    } catch {
      return DEFAULT_CHIPS;
    }
  });
  const [editingChipId, setEditingChipId] = useState<string | null>(null);
  const [chipLabel, setChipLabel] = useState('');
  const [chipPrompt, setChipPrompt] = useState('');
  const [chipIcon, setChipIcon] = useState('Cpu');

  // Site Settings state
  const [settings, setSettings] = useState<SiteSettings>(() => {
    try {
      const saved = localStorage.getItem('marco_site_settings');
      return saved ? JSON.parse(saved) : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  // Modal state for alerts & confirmations
  const [modalAlert, setModalAlert] = useState<string | null>(null);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState<string | null>(null);

  // Users state
  const [usersList, setUsersList] = useState<UserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);

  useEffect(() => {
    if (activeSubTab !== 'users') return;
    setUsersLoading(true);
    fetch('/api/admin/users', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data.users) {
          setUsersList(
            data.users.map((u: any) => ({
              id: u.id,
              name: u.name || u.email.split('@')[0],
              email: u.email,
              role: u.role,
              disabled: Boolean(u.disabled),
              joinedDate: (u.createdAt || '').slice(0, 10) || '2026-01-01',
              isOwnerAdmin: Boolean(u.isOwnerAdmin),
            }))
          );
        }
      })
      .catch(() => {})
      .finally(() => setUsersLoading(false));
  }, [activeSubTab]);

  const handleToggleUserStatus = async (userId: string, disabled: boolean) => {
    try {
      const res = await fetch(`/api/admin/users/${userId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled }),
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setModalAlert(data.error || 'Failed to update user status.');
        return;
      }
      setUsersList((prev) => prev.map((u) => (u.id === userId ? { ...u, disabled } : u)));
      showToast('User status updated.');
    } catch {
      setModalAlert('Network error updating user status.');
    }
  };

  // Save chips
  useEffect(() => {
    localStorage.setItem('marco_chips', JSON.stringify(chips));
  }, [chips]);

  // Save settings
  useEffect(() => {
    localStorage.setItem('marco_site_settings', JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    if (activeSubTab !== 'ai_gateway') return;
    let active = true;
    setAiLoading(true);
    setAiError(null);
    fetchAdminCentralAiConfig()
      .then((cfg) => {
        if (active) setAiConfig(cfg);
      })
      .catch((err) => {
        if (active) {
          setAiError(err instanceof Error ? err.message : 'Unable to load AI Gateway config.');
        }
      })
      .finally(() => {
        if (active) setAiLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSubTab]);

  const handleUpdateSlot = (slotNum: 1 | 2 | 3 | 4, patch: Partial<CentralModelSlot>) => {
    setAiConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        models: prev.models.map((m) => (m.slot === slotNum ? { ...m, ...patch } : m)),
      };
    });
  };

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiConfig) return;
    setAiSaving(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const updated = await updateAdminCentralAiConfig({
        defaultModelId: aiConfig.defaultModelId,
        models: aiConfig.models,
      });
      setAiConfig(updated);
      await onCentralAiUpdated?.();
      setAiNotice('Centralized 4-model gateway configuration saved.');
      showToast('AI Gateway settings updated!');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to save AI Gateway settings.');
    } finally {
      setAiSaving(false);
    }
  };

  const handleTestAiConfig = async () => {
    setAiTesting(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const res = await testAdminCentralAiConfig();
      setAiTestResults(res.results);
      if (res.ok) {
        setAiNotice('Gateway connectivity check completed.');
      } else if (!res.configured) {
        setAiError('OpenRouter is not connected. Add and verify your OpenRouter API key in Settings → Universal API Connection.');
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to test AI Gateway models.');
    } finally {
      setAiTesting(false);
    }
  };

  // Handle Logo Upload
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      setModalAlert('Logo file size must be under ~500KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result as string;
      if (result) {
        setLogoPreview(result);
        localStorage.setItem('marco_logo', result);
        window.dispatchEvent(new Event('marco-logo-updated'));
        showToast('Logo updated successfully!');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleResetLogo = () => {
    localStorage.removeItem('marco_logo');
    window.dispatchEvent(new Event('marco-logo-updated'));
    setLogoPreview(null);
    showToast('Reset to default logo.');
  };

  // Chips handlers
  const handleSaveChip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chipLabel.trim() || !chipPrompt.trim()) return;

    if (editingChipId) {
      setChips(
        chips.map((c) =>
          c.id === editingChipId
            ? { ...c, label: chipLabel, prompt: chipPrompt, icon: chipIcon }
            : c
        )
      );
      setEditingChipId(null);
      showToast('Chip updated!');
    } else {
      const newChip: SuggestionChip = {
        id: `chip-${Date.now()}`,
        label: chipLabel,
        prompt: chipPrompt,
        icon: chipIcon,
        enabled: true,
      };
      setChips([...chips, newChip]);
      showToast('New suggestion chip added!');
    }
    setChipLabel('');
    setChipPrompt('');
    setChipIcon('Cpu');
  };

  const handleEditChip = (c: SuggestionChip) => {
    setEditingChipId(c.id);
    setChipLabel(c.label);
    setChipPrompt(c.prompt);
    setChipIcon(c.icon || 'Cpu');
  };

  const handleDeleteChip = (id: string) => {
    setChips(chips.filter((c) => c.id !== id));
    showToast('Chip deleted.');
  };

  const handleToggleChip = (id: string) => {
    setChips(chips.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)));
    showToast('Chip status updated.');
  };

  const handleMoveChip = (index: number, direction: 'up' | 'down') => {
    const next = [...chips];
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    const temp = next[index];
    next[index] = next[targetIdx];
    next[targetIdx] = temp;
    setChips(next);
    showToast('Chip order updated.');
  };

  const handleResetChips = () => {
    setChips(DEFAULT_CHIPS);
    showToast('Reset to default chips.');
  };

  // Settings handler
  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('marco_site_settings', JSON.stringify(settings));
    showToast('Site settings saved!');
  };

  // User management handlers
  const handleDeleteUser = (email: string) => {
    if (email === 'sonisujal591@gmail.com') {
      setModalAlert('Cannot delete the main pre-seeded admin account!');
      return;
    }
    setConfirmDeleteEmail(email);
  };

  const confirmDeleteUser = () => {
    if (!confirmDeleteEmail) return;
    setUsersList(usersList.filter((u) => u.email !== confirmDeleteEmail));
    setConfirmDeleteEmail(null);
    showToast('User deleted.');
  };

  const handleToggleRole = (email: string) => {
    if (email === 'sonisujal591@gmail.com') {
      setModalAlert('Cannot change role of the main pre-seeded admin!');
      return;
    }
    setUsersList(
      usersList.map((u) =>
        u.email === email ? { ...u, role: u.role === 'admin' ? 'user' : 'admin' } : u
      )
    );
    showToast('User role updated.');
  };

  return (
    <div className="flex-1 flex flex-col h-screen overflow-hidden bg-[#F6F7FB] dark:bg-[#050507] text-[#11131C] dark:text-[#F5F6FA]">
      {/* Admin Top Header */}
      <header className="h-16 border-b border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-[#0B0D14]/85 backdrop-blur-xl px-4 sm:px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <MarcoLogo variant="compact" size={32} />
          <div>
            <h1 className="font-serif-display text-base font-medium">MARCO AI Admin Panel</h1>
            <p className="text-[10px] text-[#647087] dark:text-[#909BB3]">Signed in as Administrator ({currentUser.email})</p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white/70 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium hover:border-[#E8805A]/50 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to site</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/[0.08] px-3.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Admin Body Layout */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Admin Sidebar Tabs */}
        <aside className="w-full md:w-64 bg-white/70 dark:bg-[#08090E] border-b md:border-b-0 md:border-r border-black/[0.08] dark:border-white/[0.08] p-3 md:p-4 flex md:flex-col gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setActiveSubTab('ai_gateway')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'ai_gateway'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <Server className="w-4 h-4" />
            <span>AI Gateway &amp; 4 Models</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('pricing')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'pricing'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Pricing &amp; Payments</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('logo')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'logo'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Logo Management</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('chips')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'chips'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Suggestion Chips</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('settings')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'settings'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <Sliders className="w-4 h-4" />
            <span>Site Text Settings</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('users')}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeSubTab === 'users'
                ? 'bg-[#E8805A]/15 text-[#E8805A] font-semibold'
                : 'text-[#4B5565] dark:text-[#909BB3] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>User Management</span>
          </button>
        </aside>

        {/* Admin Content Pane */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {activeSubTab === 'pricing' && <AdminPricingView embedded />}
          {/* SECTION 0: CENTRALIZED AI GATEWAY & 4 MODELS */}
          {activeSubTab === 'ai_gateway' && (
            <div className="max-w-4xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="font-serif-display text-xl font-medium">
                    Centralized AI Gateway &amp; 4 Studio Models
                  </h2>
                  <p className="text-xs text-[#647087] dark:text-[#909BB3]">
                    Manage active studio model slots backed by the OpenRouter API key connected in Settings → Universal API Connection.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTestAiConfig}
                  disabled={aiTesting || aiLoading}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white/70 dark:bg-white/[0.04] px-4 py-2 text-xs font-medium hover:border-[#E8805A]/60 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${aiTesting ? 'animate-spin' : ''}`} />
                  <span>{aiTesting ? 'Testing 4 Models...' : 'Test All 4 Models'}</span>
                </button>
              </div>

              {aiLoading && (
                <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-6 text-xs text-[#647087] dark:text-[#909BB3]">
                  Loading gateway status...
                </div>
              )}

              {aiConfig && (
                <form onSubmit={handleSaveAiConfig} className="space-y-5">
                  <div className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs shadow-sm">
                    <div>
                      <div className="text-[11px] text-[#647087] dark:text-[#909BB3]">Server Key Status</div>
                      <div className="mt-1 flex items-center gap-2 font-semibold">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            aiConfig.configured ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span>
                          {aiConfig.configured
                            ? `Configured (${aiConfig.keyHint || 'env'})`
                            : 'Not Configured'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#647087] dark:text-[#909BB3]">Gateway Provider</div>
                      <div className="mt-1 font-semibold uppercase">{aiConfig.gateway}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#647087] dark:text-[#909BB3]">Default Active Model</div>
                      <select
                        value={aiConfig.defaultModelId}
                        onChange={(e) =>
                          setAiConfig({ ...aiConfig, defaultModelId: e.target.value })
                        }
                        className="mt-1 w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#E8805A]"
                      >
                        {aiConfig.models
                          .filter((m) => m.enabled)
                          .map((m) => (
                            <option key={m.slot} value={m.id}>
                              Slot {m.slot}: {m.label}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {aiConfig.models.map((slot) => (
                      <div
                        key={slot.slot}
                        className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-5 space-y-3 shadow-sm"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#E8805A]">
                            Model Slot {slot.slot}
                          </span>
                          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={slot.enabled}
                              onChange={(e) =>
                                handleUpdateSlot(slot.slot, { enabled: e.target.checked })
                              }
                              className="accent-[#E8805A]"
                            />
                            <span>{slot.enabled ? 'Enabled' : 'Disabled'}</span>
                          </label>
                        </div>

                        <div className="space-y-2.5 text-xs">
                          <div>
                            <label className="block text-[11px] text-[#647087] dark:text-[#909BB3] mb-1">
                              Gateway Model ID
                            </label>
                            <input
                              type="text"
                              value={slot.id}
                              onChange={(e) => handleUpdateSlot(slot.slot, { id: e.target.value })}
                              required
                              className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-1.5 font-mono-code text-xs focus:outline-none focus:border-[#E8805A]"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-[#647087] dark:text-[#909BB3] mb-1">
                                Display Label
                              </label>
                              <input
                                type="text"
                                value={slot.label}
                                onChange={(e) =>
                                  handleUpdateSlot(slot.slot, { label: e.target.value })
                                }
                                required
                                className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-1.5 text-xs focus:outline-none focus:border-[#E8805A]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#647087] dark:text-[#909BB3] mb-1">
                                Provider Tag
                              </label>
                              <input
                                type="text"
                                value={slot.providerTag}
                                onChange={(e) =>
                                  handleUpdateSlot(slot.slot, { providerTag: e.target.value })
                                }
                                required
                                className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-1.5 text-xs focus:outline-none focus:border-[#E8805A]"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-[#647087] dark:text-[#909BB3] mb-1">
                              Capability
                            </label>
                            <select
                              value={slot.capability}
                              onChange={(e) =>
                                handleUpdateSlot(slot.slot, {
                                  capability: e.target.value as ModelCapability,
                                })
                              }
                              className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-1.5 text-xs focus:outline-none focus:border-[#E8805A]"
                            >
                              <option value="chat">Chat</option>
                              <option value="vision">Vision</option>
                              <option value="reasoning">Reasoning</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {aiTestResults && (
                    <div className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-4 space-y-2 text-xs">
                      <div className="font-semibold">Live Model Connectivity Results</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {aiTestResults.map((r) => (
                          <div
                            key={r.slot}
                            className="rounded-xl border border-black/[0.06] dark:border-white/[0.06] p-2.5 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">
                                Slot {r.slot}: {r.label}
                              </div>
                              <div className="text-[11px] text-[#647087] dark:text-[#909BB3]">
                                {r.message}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                r.ok
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-red-500/15 text-red-500'
                              }`}
                            >
                              {r.ok ? 'PASS' : `ERR ${r.status}`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {aiError && <p className="text-xs text-red-500">{aiError}</p>}
                  {aiNotice && <p className="text-xs text-emerald-500">{aiNotice}</p>}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={aiSaving}
                      className="marco-cta-gradient rounded-full text-white px-5 py-2.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {aiSaving ? 'Saving...' : 'Save 4-Model Configuration'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* SECTION A: LOGO MANAGEMENT */}
          {activeSubTab === 'logo' && (
            <div className="max-w-2xl space-y-6">
              <div className="space-y-1">
                <h2 className="font-serif-display text-xl font-medium">Logo Management</h2>
                <p className="text-xs text-[#647087] dark:text-[#909BB3]">
                  Upload a custom brand logo (PNG, JPG, SVG, max ~500KB) to display across the site.
                </p>
              </div>

              <div className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-6 space-y-6 shadow-sm">
                <div className="flex items-center gap-6">
                  <div className="p-3 rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F7FB] dark:bg-[#050507]">
                    <MarcoLogo variant="full" className="w-32" />
                  </div>
                  <div className="space-y-2">
                    <div className="text-xs font-medium">Current Logo Preview</div>
                    <div className="text-[11px] text-[#647087] dark:text-[#909BB3]">
                      Applied instantly to header, sidebar, welcome screen, and footer.
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  <label className="block text-xs font-medium text-[#4B5565] dark:text-[#CBD3E3]">
                    Upload New Logo File
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="file"
                      accept="image/png, image/jpeg, image/svg+xml"
                      onChange={handleLogoUpload}
                      className="text-xs text-[#647087] dark:text-[#909BB3] file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-[#E8805A] file:text-white hover:file:opacity-90 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-black/[0.08] dark:border-white/[0.08] flex justify-between items-center">
                  <button
                    type="button"
                    onClick={handleResetLogo}
                    className="rounded-full border border-black/[0.1] dark:border-white/[0.14] px-4 py-2 text-xs font-medium hover:border-red-400 hover:text-red-500 transition-colors cursor-pointer"
                  >
                    Reset to Default Logo
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SECTION B: SUGGESTION CHIPS */}
          {activeSubTab === 'chips' && (
            <div className="max-w-3xl space-y-6">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="font-serif-display text-xl font-medium">Suggestion Chips Management</h2>
                  <p className="text-xs text-[#647087] dark:text-[#909BB3]">
                    Configure quick prompt chips shown on the empty chat home screen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetChips}
                  className="rounded-full border border-black/[0.1] dark:border-white/[0.14] px-3.5 py-2 text-xs font-medium hover:border-[#E8805A]/50 transition-colors cursor-pointer"
                >
                  Reset to Default Chips
                </button>
              </div>

              {/* Add / Edit Chip Form */}
              <form onSubmit={handleSaveChip} className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-5 space-y-4 shadow-sm">
                <h3 className="text-sm font-semibold">{editingChipId ? 'Edit Suggestion Chip' : 'Add New Suggestion Chip'}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Chip Label</label>
                    <input
                      type="text"
                      value={chipLabel}
                      onChange={(e) => setChipLabel(e.target.value)}
                      placeholder="e.g. Summarize research"
                      required
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Icon</label>
                    <select
                      value={chipIcon}
                      onChange={(e) => setChipIcon(e.target.value)}
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    >
                      <option value="Cpu">Cpu / System</option>
                      <option value="Code">Code / Developer</option>
                      <option value="BarChart">BarChart / Data</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Full Prompt Text</label>
                  <textarea
                    rows={2}
                    value={chipPrompt}
                    onChange={(e) => setChipPrompt(e.target.value)}
                    placeholder="Full prompt inserted when clicked..."
                    required
                    className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] p-3 text-xs focus:outline-none focus:border-[#E8805A]"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="marco-cta-gradient rounded-full text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {editingChipId ? 'Save Chip' : 'Add Chip'}
                  </button>
                  {editingChipId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChipId(null);
                        setChipLabel('');
                        setChipPrompt('');
                      }}
                      className="rounded-full border border-black/[0.1] dark:border-white/[0.14] px-4 py-2 text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {/* Chips List */}
              <div className="space-y-3">
                {chips.map((c, idx) => (
                  <div
                    key={c.id}
                    className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-4 flex items-center justify-between gap-4 shadow-sm"
                  >
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-xs">{c.label}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] uppercase font-semibold ${c.enabled ? 'bg-emerald-500/15 text-emerald-500' : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#647087] dark:text-[#909BB3]'}`}>
                          {c.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#647087] dark:text-[#909BB3] truncate">{c.prompt}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMoveChip(idx, 'up')}
                        disabled={idx === 0}
                        title="Move Up"
                        className="p-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveChip(idx, 'down')}
                        disabled={idx === chips.length - 1}
                        title="Move Down"
                        className="p-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleChip(c.id)}
                        className="px-2.5 py-1 rounded-lg border border-black/[0.08] dark:border-white/[0.1] text-xs cursor-pointer"
                      >
                        {c.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditChip(c)}
                        className="p-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] hover:border-[#E8805A] cursor-pointer"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteChip(c.id)}
                        className="p-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECTION C: SITE TEXT SETTINGS */}
          {activeSubTab === 'settings' && (
            <div className="max-w-2xl space-y-6">
              <div className="space-y-1">
                <h2 className="font-serif-display text-xl font-medium">Site Text Settings</h2>
                <p className="text-xs text-[#647087] dark:text-[#909BB3]">
                  Customize branding titles, tagline, hero heading, and greeting messages.
                </p>
              </div>

              <form onSubmit={handleSaveSettings} className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 p-6 space-y-4 shadow-sm">
                <div>
                  <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Site Name</label>
                  <input
                    type="text"
                    value={settings.siteName}
                    onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                    required
                    className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Tagline</label>
                  <input
                    type="text"
                    value={settings.tagline}
                    onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                    required
                    className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Hero Heading</label>
                  <input
                    type="text"
                    value={settings.heroTitle}
                    onChange={(e) => setSettings({ ...settings, heroTitle: e.target.value })}
                    required
                    className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                  />
                </div>

                <div className="pt-2 border-t border-black/[0.08] dark:border-white/[0.08] space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#647087] dark:text-[#909BB3]">Greeting Message Patterns</h3>
                  
                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Morning (05:00 - 11:59)</label>
                    <input
                      type="text"
                      value={settings.greetings.morning}
                      onChange={(e) => setSettings({ ...settings, greetings: { ...settings.greetings, morning: e.target.value } })}
                      required
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Afternoon (12:00 - 16:59)</label>
                    <input
                      type="text"
                      value={settings.greetings.afternoon}
                      onChange={(e) => setSettings({ ...settings, greetings: { ...settings.greetings, afternoon: e.target.value } })}
                      required
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Evening (17:00 - 20:59)</label>
                    <input
                      type="text"
                      value={settings.greetings.evening}
                      onChange={(e) => setSettings({ ...settings, greetings: { ...settings.greetings, evening: e.target.value } })}
                      required
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-[#4B5565] dark:text-[#CBD3E3]">Night (21:00 - 04:59)</label>
                    <input
                      type="text"
                      value={settings.greetings.night}
                      onChange={(e) => setSettings({ ...settings, greetings: { ...settings.greetings, night: e.target.value } })}
                      required
                      className="w-full rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F7FB] dark:bg-white/[0.04] px-3 py-2 text-xs focus:outline-none focus:border-[#E8805A]"
                    />
                  </div>
                </div>

                <div className="pt-3">
                  <button
                    type="submit"
                    className="marco-cta-gradient rounded-full text-white px-5 py-2.5 text-xs font-semibold cursor-pointer"
                  >
                    Save Site Settings
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SECTION D: USER MANAGEMENT */}
          {activeSubTab === 'users' && (
            <div className="max-w-4xl space-y-6">
              <div className="space-y-1">
                <h2 className="font-serif-display text-xl font-medium">User Accounts Management</h2>
                <p className="text-xs text-[#647087] dark:text-[#909BB3]">
                  View all registered users, toggle admin privileges, or remove accounts.
                </p>
              </div>

              <div className="rounded-[20px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/95 overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-black/[0.08] dark:border-white/[0.08] text-[#647087] dark:text-[#909BB3] font-medium">
                        <th className="py-3 px-4">Name</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4">Role</th>
                        <th className="py-3 px-4">Joined Date</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {usersLoading ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[#647087] dark:text-[#909BB3]">Loading users...</td>
                        </tr>
                      ) : usersList.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[#647087] dark:text-[#909BB3]">No registered users found.</td>
                        </tr>
                      ) : (
                        usersList.map((u) => {
                          const isOwner = Boolean(u.isOwnerAdmin);
                          return (
                            <tr key={u.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                              <td className="py-3 px-4 font-medium">{u.name}</td>
                              <td className="py-3 px-4 text-[#647087] dark:text-[#909BB3]">{u.email}</td>
                              <td className="py-3 px-4">
                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] uppercase font-semibold ${u.role === 'admin' ? 'bg-[#E8805A] text-white' : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#647087] dark:text-[#909BB3]'}`}>
                                  {u.role}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${u.disabled ? 'bg-red-500/10 text-red-500' : 'bg-emerald-500/10 text-emerald-500'}`}>
                                  {u.disabled ? 'Disabled' : 'Active'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right space-x-2">
                                {!isOwner ? (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleUserStatus(u.id, !u.disabled)}
                                    className={`px-2.5 py-1 rounded-full border text-xs cursor-pointer transition-colors ${u.disabled ? 'border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10' : 'border-red-500/40 text-red-500 hover:bg-red-500/10'}`}
                                  >
                                    {u.disabled ? 'Enable' : 'Disable'}
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-[#647087] dark:text-[#909BB3] italic">System Owner (Protected)</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modal Alert Dialog */}
      {modalAlert && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-[24px] border border-black/[0.08] dark:border-white/[0.12] bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-semibold">Notice</h3>
            <p className="text-xs text-[#647087] dark:text-[#909BB3]">{modalAlert}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setModalAlert(null)}
                className="marco-cta-gradient rounded-full px-5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Confirm Delete User */}
      {confirmDeleteEmail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-[24px] border border-black/[0.08] dark:border-white/[0.12] bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-semibold">Delete User</h3>
            <p className="text-xs text-[#647087] dark:text-[#909BB3]">
              Are you sure you want to delete user <span className="font-medium text-[#11131C] dark:text-[#F5F6FA]">{confirmDeleteEmail}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteEmail(null)}
                className="rounded-full border border-black/[0.1] dark:border-white/[0.12] px-4 py-2 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteUser}
                className="rounded-full bg-red-600 hover:bg-red-500 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
