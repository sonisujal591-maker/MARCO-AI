import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  LogIn,
  UserPlus,
  LogOut,
  LayoutDashboard,
  Globe,
  MessageSquare,
  ShieldAlert,
  Search,
  Plus,
  Trash2,
  Edit,
  RefreshCw,
  Download,
  Upload,
  ExternalLink,
  Lock,
  User,
  Clock,
  Sparkles,
  Sun,
  Moon,
  CheckCircle,
  AlertCircle,
  X,
  Settings,
} from 'lucide-react';

interface UserAccount {
  name: string;
  email: string;
  password: string;
  role: 'admin' | 'user';
}

interface WebsiteEntry {
  id: string;
  name: string;
  url: string;
  logoUrl: string;
  category: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

const DEFAULT_SEED_WEBSITES: WebsiteEntry[] = [
  {
    id: 'web-1',
    name: 'GitHub',
    url: 'https://github.com',
    logoUrl: 'https://github.githubassets.com/favicons/favicon.svg',
    category: 'Development',
  },
  {
    id: 'web-2',
    name: 'Google',
    url: 'https://google.com',
    logoUrl: 'https://www.google.com/favicon.ico',
    category: 'Search',
  },
  {
    id: 'web-3',
    name: 'Wikipedia',
    url: 'https://www.wikipedia.org',
    logoUrl: 'https://en.wikipedia.org/static/favicon/wikipedia.ico',
    category: 'Reference',
  },
  {
    id: 'web-4',
    name: 'Stack Overflow',
    url: 'https://stackoverflow.com',
    logoUrl: 'https://cdn.sstatic.net/Sites/stackoverflow/Img/favicon.ico',
    category: 'Development',
  },
  {
    id: 'web-5',
    name: 'YouTube',
    url: 'https://youtube.com',
    logoUrl: 'https://www.youtube.com/s/desktop/2862e3d9/img/favicon.ico',
    category: 'Media',
  },
  {
    id: 'web-6',
    name: 'MDN Web Docs',
    url: 'https://developer.mozilla.org',
    logoUrl: 'https://developer.mozilla.org/favicon-48x48.png',
    category: 'Documentation',
  },
];

const ADMIN_EMAIL = 'sonisujal591@gmail.com';
const ADMIN_DEFAULT_PASS = '21453151';

export default function App() {
  // Auth state
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => {
    try {
      const saved = localStorage.getItem('marco_current_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Theme state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('marco_theme') === 'dark';
  });

  // Navigation state: 'dashboard' | 'websites' | 'chat' | 'admin'
  const [activeTab, setActiveTab] = useState<'dashboard' | 'websites' | 'chat' | 'admin'>('dashboard');

  // Users database in localStorage
  const [users, setUsers] = useState<UserAccount[]>(() => {
    try {
      const saved = localStorage.getItem('marco_users_db');
      if (saved) {
        const parsed: UserAccount[] = JSON.parse(saved);
        // Ensure pre-seeded admin exists with correct credentials
        const adminIndex = parsed.findIndex((u) => u.email === ADMIN_EMAIL);
        if (adminIndex >= 0) {
          parsed[adminIndex].role = 'admin';
          parsed[adminIndex].name = 'Sujal';
        } else {
          parsed.unshift({
            name: 'Sujal',
            email: ADMIN_EMAIL,
            password: ADMIN_DEFAULT_PASS,
            role: 'admin',
          });
        }
        return parsed;
      }
    } catch {}
    return [
      {
        name: 'Sujal',
        email: ADMIN_EMAIL,
        password: ADMIN_DEFAULT_PASS,
        role: 'admin',
      },
    ];
  });

  // Websites database
  const [websites, setWebsites] = useState<WebsiteEntry[]>(() => {
    try {
      const saved = localStorage.getItem('marco_websites_db');
      return saved ? JSON.parse(saved) : DEFAULT_SEED_WEBSITES;
    } catch {
      return DEFAULT_SEED_WEBSITES;
    }
  });

  // Last updated timestamp for websites
  const [lastUpdated, setLastUpdated] = useState<string>(() => {
    return localStorage.getItem('marco_websites_last_updated') || new Date().toLocaleString();
  });

  // Daily limit configuration
  const [dailyLimit, setDailyLimit] = useState<number>(() => {
    const saved = localStorage.getItem('marco_daily_limit');
    return saved ? Number(saved) : 10;
  });

  // Usage tracking per user per day: { [email]: { date: 'YYYY-MM-DD', count: number } }
  const [usageData, setUsageData] = useState<Record<string, { date: string; count: number }>>(() => {
    try {
      const saved = localStorage.getItem('marco_usage_data');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Greeting time state
  const [timeGreeting, setTimeGreeting] = useState<string>('');
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');

  // Login / Signup form state
  const [isLoginMode, setIsLoginMode] = useState<boolean>(true);
  const [authEmail, setAuthEmail] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [authName, setAuthName] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Websites filter & search
  const [websiteSearch, setWebsiteSearch] = useState<string>('');
  const [websiteCategory, setWebsiteCategory] = useState<string>('All');

  // Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem('marco_chat_history');
      return saved ? JSON.parse(saved) : [
        {
          id: 'msg-1',
          role: 'assistant',
          content: 'Hello! I am your AI assistant powered by Gemini. How can I help you today?',
          timestamp: new Date().toLocaleTimeString(),
        },
      ];
    } catch {
      return [];
    }
  });
  const [chatInput, setChatInput] = useState<string>('');
  const [isChatting, setIsChatting] = useState<boolean>(false);

  // Admin website modal / form state
  const [editingWebsite, setEditingWebsite] = useState<WebsiteEntry | null>(null);
  const [newWebName, setNewWebName] = useState('');
  const [newWebUrl, setNewWebUrl] = useState('');
  const [newWebLogo, setNewWebLogo] = useState('');
  const [newWebCategory, setNewWebCategory] = useState('');
  const [updateJsonInput, setUpdateJsonInput] = useState('');
  const [updateJsonUrl, setUpdateJsonUrl] = useState('');
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [adminNotice, setAdminNotice] = useState<string | null>(null);

  // Save users to localStorage
  useEffect(() => {
    localStorage.setItem('marco_users_db', JSON.stringify(users));
  }, [users]);

  // Save websites to localStorage
  useEffect(() => {
    localStorage.setItem('marco_websites_db', JSON.stringify(websites));
  }, [websites]);

  // Save session
  useEffect(() => {
    if (currentUser) {
      localStorage.setItem('marco_current_session', JSON.stringify(currentUser));
    } else {
      localStorage.removeItem('marco_current_session');
    }
  }, [currentUser]);

  // Save theme
  useEffect(() => {
    localStorage.setItem('marco_theme', darkMode ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Save daily limit
  useEffect(() => {
    localStorage.setItem('marco_daily_limit', String(dailyLimit));
  }, [dailyLimit]);

  // Save usage data
  useEffect(() => {
    localStorage.setItem('marco_usage_data', JSON.stringify(usageData));
  }, [usageData]);

  // Save chat history
  useEffect(() => {
    localStorage.setItem('marco_chat_history', JSON.stringify(chatMessages));
  }, [chatMessages]);

  // Update greeting every minute based on local time
  useEffect(() => {
    const updateGreetingAndTime = () => {
      const now = new Date();
      const hours = now.getHours();
      const minutes = now.getMinutes();
      setCurrentTimeStr(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

      const name = currentUser?.name || 'User';

      // 05:00 to 11:59 → "Good morning, {name}"
      // 12:00 to 16:59 → "Good afternoon, {name}"
      // 17:00 to 20:59 → "Good evening, {name}"
      // 21:00 to 04:59 → "Good night, {name}"
      let greet = '';
      const totalMins = hours * 60 + minutes;
      if (totalMins >= 300 && totalMins < 720) {
        greet = `Good morning, ${name}`;
      } else if (totalMins >= 720 && totalMins < 1020) {
        greet = `Good afternoon, ${name}`;
      } else if (totalMins >= 1020 && totalMins < 1260) {
        greet = `Good evening, ${name}`;
      } else {
        greet = `Good night, ${name}`;
      }
      setTimeGreeting(greet);
    };

    updateGreetingAndTime();
    const timer = setInterval(updateGreetingAndTime, 60000);
    return () => clearInterval(timer);
  }, [currentUser]);

  // Today's date string YYYY-MM-DD
  const todayStr = useMemo(() => {
    const d = new Date();
    return d.toISOString().split('T')[0];
  }, []);

  // Current user's usage info
  const currentUserUsage = useMemo(() => {
    if (!currentUser) return { count: 0, remaining: dailyLimit, isOver: false };
    if (currentUser.role === 'admin') return { count: 0, remaining: Infinity, isOver: false };

    const record = usageData[currentUser.email];
    const count = record && record.date === todayStr ? record.count : 0;
    const remaining = Math.max(0, dailyLimit - count);
    return { count, remaining, isOver: remaining <= 0 };
  }, [currentUser, usageData, dailyLimit, todayStr]);

  const recordUsageAction = () => {
    if (!currentUser || currentUser.role === 'admin') return true;
    const record = usageData[currentUser.email];
    const currentCount = record && record.date === todayStr ? record.count : 0;
    if (currentCount >= dailyLimit) return false;

    setUsageData({
      ...usageData,
      [currentUser.email]: { date: todayStr, count: currentCount + 1 },
    });
    return true;
  };

  // Handle Login
  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const emailTrim = authEmail.trim().toLowerCase();
    const found = users.find((u) => u.email.toLowerCase() === emailTrim);
    if (!found || found.password !== authPassword) {
      setAuthError('Invalid email or password.');
      return;
    }
    setCurrentUser(found);
  };

  // Handle Signup
  const handleSignup = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const emailTrim = authEmail.trim().toLowerCase();
    if (!authName.trim() || !emailTrim || !authPassword) {
      setAuthError('All fields are required.');
      return;
    }
    if (users.some((u) => u.email.toLowerCase() === emailTrim)) {
      setAuthError('An account with this email already exists.');
      return;
    }
    const newUser: UserAccount = {
      name: authName.trim(),
      email: emailTrim,
      password: authPassword,
      role: emailTrim === ADMIN_EMAIL ? 'admin' : 'user',
    };
    setUsers([...users, newUser]);
    setCurrentUser(newUser);
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setActiveTab('dashboard');
  };

  // Categories list
  const categories = useMemo(() => {
    const set = new Set(websites.map((w) => w.category || 'General'));
    return ['All', ...Array.from(set)];
  }, [websites]);

  // Filtered websites
  const filteredWebsites = useMemo(() => {
    return websites.filter((w) => {
      const matchCat = websiteCategory === 'All' || w.category === websiteCategory;
      const matchSearch =
        w.name.toLowerCase().includes(websiteSearch.toLowerCase()) ||
        w.url.toLowerCase().includes(websiteSearch.toLowerCase());
      return matchCat && matchSearch;
    });
  }, [websites, websiteCategory, websiteSearch]);

  // Chat submit
  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || isChatting) return;

    if (currentUserUsage.isOver) {
      alert('Your daily usage limit is over!');
      return;
    }

    const ok = recordUsageAction();
    if (!ok) {
      alert('Daily limit reached!');
      return;
    }

    const userPrompt = chatInput.trim();
    setChatInput('');
    const newMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: userPrompt,
      timestamp: new Date().toLocaleTimeString(),
    };
    setChatMessages((prev) => [...prev, newMsg]);
    setIsChatting(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
        body: JSON.stringify({ prompt: userPrompt }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'AI generation failed');
      }
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: json.reply,
        timestamp: new Date().toLocaleTimeString(),
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errorMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: `Error: ${err instanceof Error ? err.message : 'Could not reach AI assistant.'}`,
        timestamp: new Date().toLocaleTimeString(),
      };
      setChatMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsChatting(false);
    }
  };

  // Admin website management
  const handleSaveWebsite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWebName || !newWebUrl) return;

    if (editingWebsite) {
      setWebsites(
        websites.map((w) =>
          w.id === editingWebsite.id
            ? {
                ...w,
                name: newWebName,
                url: newWebUrl,
                logoUrl: newWebLogo || w.logoUrl,
                category: newWebCategory || 'General',
              }
            : w
        )
      );
      setEditingWebsite(null);
    } else {
      const newItem: WebsiteEntry = {
        id: `web-${Date.now()}`,
        name: newWebName,
        url: newWebUrl,
        logoUrl: newWebLogo || 'https://www.google.com/favicon.ico',
        category: newWebCategory || 'General',
      };
      setWebsites([...websites, newItem]);
    }
    setNewWebName('');
    setNewWebUrl('');
    setNewWebLogo('');
    setNewWebCategory('');
    const nowStr = new Date().toLocaleString();
    setLastUpdated(nowStr);
    localStorage.setItem('marco_websites_last_updated', nowStr);
  };

  const handleEditWebsiteItem = (w: WebsiteEntry) => {
    setEditingWebsite(w);
    setNewWebName(w.name);
    setNewWebUrl(w.url);
    setNewWebLogo(w.logoUrl);
    setNewWebCategory(w.category);
  };

  const handleDeleteWebsiteItem = (id: string) => {
    if (confirm('Are you sure you want to delete this website?')) {
      setWebsites(websites.filter((w) => w.id !== id));
      const nowStr = new Date().toLocaleString();
      setLastUpdated(nowStr);
      localStorage.setItem('marco_websites_last_updated', nowStr);
    }
  };

  // Update Data from JSON (Admin only)
  const handleUpdateDataJson = () => {
    try {
      const parsed = JSON.parse(updateJsonInput);
      if (!Array.isArray(parsed)) {
        alert('Invalid JSON: Must be an array of website objects.');
        return;
      }
      // Merge with existing items without deleting saved data (by matching URL or ID)
      const existingMap = new Map(websites.map((w) => [w.url, w]));
      let addedCount = 0;
      parsed.forEach((item: any) => {
        if (item.name && item.url) {
          if (!existingMap.has(item.url)) {
            existingMap.set(item.url, {
              id: item.id || `web-${Date.now()}-${Math.random()}`,
              name: item.name,
              url: item.url,
              logoUrl: item.logoUrl || 'https://www.google.com/favicon.ico',
              category: item.category || 'General',
            });
            addedCount++;
          }
        }
      });
      const merged = Array.from(existingMap.values());
      setWebsites(merged);
      setUpdateJsonInput('');
      const nowStr = new Date().toLocaleString();
      setLastUpdated(nowStr);
      localStorage.setItem('marco_websites_last_updated', nowStr);
      alert(`Successfully merged data! Added ${addedCount} new websites.`);
    } catch (err) {
      alert(`Error parsing JSON: ${err instanceof Error ? err.message : 'Invalid format'}`);
    }
  };

  // Export / Import Backup
  const handleExportBackup = () => {
    const backup = {
      users,
      websites,
      usageData,
      dailyLimit,
      lastUpdated,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marco_ai_backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        if (data.websites && Array.isArray(data.websites)) {
          setWebsites(data.websites);
        }
        if (data.users && Array.isArray(data.users)) {
          setUsers(data.users);
        }
        if (data.usageData) {
          setUsageData(data.usageData);
        }
        if (data.dailyLimit) {
          setDailyLimit(data.dailyLimit);
        }
        if (data.lastUpdated) {
          setLastUpdated(data.lastUpdated);
          localStorage.setItem('marco_websites_last_updated', data.lastUpdated);
        }
        alert('Backup restored successfully!');
      } catch (err) {
        alert('Failed to parse backup JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Admin reset password for admin account
  const handleAdminPasswordReset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminNewPassword || adminNewPassword.length < 4) {
      setAdminNotice('Password must be at least 4 characters.');
      return;
    }
    const updatedUsers = users.map((u) =>
      u.email === ADMIN_EMAIL ? { ...u, password: adminNewPassword } : u
    );
    setUsers(updatedUsers);
    if (currentUser?.email === ADMIN_EMAIL) {
      setCurrentUser({ ...currentUser, password: adminNewPassword });
    }
    setAdminNewPassword('');
    setAdminNotice('Admin password successfully updated!');
    setTimeout(() => setAdminNotice(null), 3000);
  };

  // If not logged in, show Login / Signup screen
  if (!currentUser) {
    return (
      <div className={`min-h-screen flex items-center justify-center p-4 bg-stone-100 dark:bg-[#11100E] text-stone-900 dark:text-[#F5EFE6]`}>
        <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-8 shadow-xl space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#E07A5F]/15 text-[#E07A5F] mb-1 font-serif-display font-bold text-xl">
              M
            </div>
            <h1 className="font-serif-display text-2xl font-medium tracking-tight">MARCO AI</h1>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              {isLoginMode ? 'Sign in to your account' : 'Create a new user account'}
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={isLoginMode ? handleLogin : handleSignup} className="space-y-4">
            {!isLoginMode && (
              <div>
                <label className="block text-xs font-medium mb-1 text-stone-600 dark:text-stone-300">
                  Full Name
                </label>
                <input
                  type="text"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Sujal Soni"
                  required={!isLoginMode}
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3.5 py-2.5 text-xs focus:outline-none focus:border-[#E07A5F]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium mb-1 text-stone-600 dark:text-stone-300">
                Email Address
              </label>
              <input
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="sonisujal591@gmail.com"
                required
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3.5 py-2.5 text-xs focus:outline-none focus:border-[#E07A5F]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1 text-stone-600 dark:text-stone-300">
                Password
              </label>
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3.5 py-2.5 text-xs focus:outline-none focus:border-[#E07A5F]"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white font-medium py-2.5 text-xs shadow-sm transition-colors cursor-pointer"
            >
              {isLoginMode ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="text-center pt-2">
            <button
              type="button"
              onClick={() => {
                setIsLoginMode(!isLoginMode);
                setAuthError(null);
              }}
              className="text-xs text-[#E07A5F] hover:underline font-medium cursor-pointer"
            >
              {isLoginMode ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
            </button>
          </div>

          <div className="border-t border-stone-200 dark:border-stone-800 pt-4 text-[11px] text-stone-500 text-center space-y-1">
            <p>Pre-seeded Admin: <code className="text-[#E07A5F]">sonisujal591@gmail.com</code></p>
            <p>Password: <code className="text-[#E07A5F]">21453151</code></p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen flex bg-[#F9F6F2] dark:bg-[#11100E] text-stone-900 dark:text-[#F5EFE6]`}>
      {/* Sidebar Navigation */}
      <aside className="w-64 bg-[#F3EFE9] dark:bg-[#161411] border-r border-stone-200 dark:border-stone-800 flex flex-col justify-between p-4 shrink-0">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2 py-1">
            <div className="w-8 h-8 rounded-xl bg-[#E07A5F] text-white flex items-center justify-center font-serif-display font-bold text-sm shadow-sm">
              M
            </div>
            <div>
              <div className="font-serif-display font-medium text-sm">MARCO AI</div>
              <div className="text-[10px] text-stone-500 dark:text-stone-400">Workspace Dashboard</div>
            </div>
          </div>

          <nav className="space-y-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-[#E07A5F]/15 text-[#E07A5F] font-semibold'
                  : 'text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('websites')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                activeTab === 'websites'
                  ? 'bg-[#E07A5F]/15 text-[#E07A5F] font-semibold'
                  : 'text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>Websites</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                activeTab === 'chat'
                  ? 'bg-[#E07A5F]/15 text-[#E07A5F] font-semibold'
                  : 'text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>AI Chat</span>
            </button>

            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                  activeTab === 'admin'
                    ? 'bg-[#E07A5F]/15 text-[#E07A5F] font-semibold'
                    : 'text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
                <span>Admin Panel</span>
              </button>
            )}
          </nav>
        </div>

        {/* User Info & Footer Actions */}
        <div className="space-y-3 pt-4 border-t border-stone-200 dark:border-stone-800 text-xs">
          <div className="px-2">
            <div className="font-medium truncate">{currentUser.name}</div>
            <div className="text-[10px] text-stone-500 dark:text-stone-400 truncate">{currentUser.email}</div>
            <div className="mt-1">
              <span className={`inline-block px-2 py-0.5 rounded text-[10px] uppercase font-semibold ${currentUser.role === 'admin' ? 'bg-[#E07A5F] text-white' : 'bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-300'}`}>
                {currentUser.role}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 py-2 hover:border-[#E07A5F] cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Log out"
              className="p-2 rounded-xl border border-stone-300 dark:border-stone-700 hover:text-red-500 hover:border-red-400 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Top Header */}
        <header className="h-16 border-b border-stone-200 dark:border-stone-800 bg-white/70 dark:bg-[#151310]/80 backdrop-blur-md px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <h1 className="font-serif-display text-lg font-medium capitalize">
              {activeTab === 'dashboard' && 'Dashboard Overview'}
              {activeTab === 'websites' && 'Website Directory'}
              {activeTab === 'chat' && 'AI Assistant Chat'}
              {activeTab === 'admin' && 'Admin Control Panel'}
            </h1>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div className="hidden sm:flex items-center gap-1.5 text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 px-3 py-1.5 rounded-xl">
              <Clock className="w-3.5 h-3.5 text-[#E07A5F]" />
              <span>{currentTimeStr}</span>
            </div>

            {currentUser.role === 'user' && (
              <div className={`px-3 py-1.5 rounded-xl border text-xs font-medium ${currentUserUsage.isOver ? 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'}`}>
                Daily Actions: {currentUserUsage.count} / {dailyLimit} ({currentUserUsage.remaining} left)
              </div>
            )}
          </div>
        </header>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6 max-w-6xl mx-auto">
              {/* Greeting Card */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-6 shadow-sm space-y-2">
                <div className="text-xs uppercase tracking-widest text-[#E07A5F] font-semibold">Welcome Back</div>
                <h2 className="font-serif-display text-3xl font-medium">{timeGreeting}</h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Quick access to your curated websites, directory shortcuts, and AI assistant.
                </p>
                {currentUserUsage.isOver && (
                  <div className="mt-3 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
                    ⚠️ Your daily action limit ({dailyLimit}) has been reached. AI chat actions are temporarily disabled until tomorrow.
                  </div>
                )}
              </div>

              {/* Websites Grid Preview */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif-display text-lg font-medium">Quick Websites ({websites.length})</h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('websites')}
                    className="text-xs text-[#E07A5F] hover:underline font-medium cursor-pointer"
                  >
                    View All →
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  {websites.slice(0, 6).map((web) => (
                    <a
                      key={web.id}
                      href={web.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-4 hover:border-[#E07A5F] transition-all shadow-sm flex items-center justify-between cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={web.logoUrl}
                          alt={web.name}
                          className="w-8 h-8 rounded-lg object-contain bg-stone-100 dark:bg-stone-800 p-1 shrink-0"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = 'https://www.google.com/favicon.ico';
                          }}
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-xs truncate group-hover:text-[#E07A5F] transition-colors">
                            {web.name}
                          </div>
                          <div className="text-[10px] text-stone-500 dark:text-stone-400 truncate">
                            {web.category}
                          </div>
                        </div>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-stone-400 group-hover:text-[#E07A5F] shrink-0 ml-2" />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: WEBSITES DIRECTORY */}
          {activeTab === 'websites' && (
            <div className="space-y-6 max-w-6xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-serif-display text-xl font-medium">Website Directory</h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Browse and search saved links. Last updated: {lastUpdated}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-2 text-xs font-medium hover:border-[#E07A5F] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#E07A5F]" />
                    <span>Export Data</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-2 text-xs font-medium hover:border-[#E07A5F] cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#E07A5F]" />
                    <span>Import Data</span>
                    <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
                  </label>
                </div>
              </div>

              {/* Search & Category Filter */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[240px]">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={websiteSearch}
                    onChange={(e) => setWebsiteSearch(e.target.value)}
                    placeholder="Search websites by name or URL..."
                    className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setWebsiteCategory(cat)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                        websiteCategory === cat
                          ? 'bg-[#E07A5F] text-white'
                          : 'bg-stone-200/70 dark:bg-stone-800 text-stone-600 dark:text-stone-300 hover:bg-stone-300'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Websites Table / Grid */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500 font-medium">
                        <th className="py-3 px-4">Website</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">URL</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800/60">
                      {filteredWebsites.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-stone-400">
                            No websites found matching your search.
                          </td>
                        </tr>
                      ) : (
                        filteredWebsites.map((web) => (
                          <tr key={web.id} className="hover:bg-stone-50 dark:hover:bg-stone-900/40">
                            <td className="py-3 px-4 font-medium flex items-center gap-2.5">
                              <img
                                src={web.logoUrl}
                                alt={web.name}
                                className="w-6 h-6 rounded object-contain bg-stone-100 dark:bg-stone-800 p-0.5"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).src = 'https://www.google.com/favicon.ico';
                                }}
                              />
                              <span>{web.name}</span>
                            </td>
                            <td className="py-3 px-4">
                              <span className="px-2 py-0.5 rounded bg-stone-100 dark:bg-stone-800 text-[11px]">
                                {web.category}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-stone-500 font-mono-code truncate max-w-xs">
                              {web.url}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <a
                                href={web.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#E07A5F] text-white px-2.5 py-1 font-medium hover:bg-[#cf6a4f]"
                              >
                                <span>Visit</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: CHAT */}
          {activeTab === 'chat' && (
            <div className="space-y-4 max-w-4xl mx-auto h-[calc(100vh-10rem)] flex flex-col">
              <div>
                <h2 className="font-serif-display text-xl font-medium">AI Assistant Chat</h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Ask questions and get intelligent answers powered by Gemini API.
                </p>
              </div>

              {currentUserUsage.isOver && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400 shrink-0">
                  ⚠️ Daily limit reached. You cannot send more messages today.
                </div>
              )}

              <div className="flex-1 overflow-y-auto rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-4 space-y-4 shadow-sm">
                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[80%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[#E07A5F] text-white'
                          : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-[#F5EFE6]'
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                      <div
                        className={`text-[9px] mt-1 opacity-70 ${
                          msg.role === 'user' ? 'text-right' : 'text-left'
                        }`}
                      >
                        {msg.timestamp}
                      </div>
                    </div>
                  </div>
                ))}
                {isChatting && (
                  <div className="flex items-center gap-2 text-xs text-[#E07A5F] font-mono-code">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Gemini is thinking...</span>
                  </div>
                )}
              </div>

              <form onSubmit={handleSendChat} className="flex gap-2 shrink-0">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={
                    currentUserUsage.isOver
                      ? 'Daily limit reached...'
                      : 'Type your message to AI assistant...'
                  }
                  disabled={isChatting || currentUserUsage.isOver}
                  className="flex-1 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-4 py-3 text-xs focus:outline-none focus:border-[#E07A5F] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={isChatting || currentUserUsage.isOver || !chatInput.trim()}
                  className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-50 px-5 py-3 text-xs font-semibold text-white shadow-sm cursor-pointer"
                >
                  Send
                </button>
              </form>
            </div>
          )}

          {/* TAB 4: ADMIN PANEL */}
          {activeTab === 'admin' && currentUser.role === 'admin' && (
            <div className="space-y-6 max-w-5xl mx-auto pb-12">
              <div>
                <h2 className="font-serif-display text-xl font-medium">Admin Control Panel</h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Manage websites, system limits, user usage counters, and admin security settings.
                </p>
              </div>

              {adminNotice && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400">
                  {adminNotice}
                </div>
              )}

              {/* Admin Grid: Reset Pass & Daily Limit */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Reset Admin Password */}
                <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#E07A5F]" />
                    <h3 className="text-sm font-semibold">Reset Admin Password</h3>
                  </div>
                  <form onSubmit={handleAdminPasswordReset} className="space-y-3">
                    <input
                      type="password"
                      value={adminNewPassword}
                      onChange={(e) => setAdminNewPassword(e.target.value)}
                      placeholder="New admin password..."
                      required
                      className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-4 py-2 text-xs font-medium cursor-pointer"
                    >
                      Update Admin Password
                    </button>
                  </form>
                </div>

                {/* Daily Limit Config */}
                <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2">
                    <Settings className="w-4 h-4 text-[#E07A5F]" />
                    <h3 className="text-sm font-semibold">Configure Daily Limit</h3>
                  </div>
                  <div className="space-y-3">
                    <label className="block text-xs text-stone-500">
                      Max daily actions allowed per normal user:
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={dailyLimit}
                        onChange={(e) => setDailyLimit(Number(e.target.value) || 10)}
                        className="w-32 rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                      />
                      <span className="text-xs font-semibold text-[#E07A5F]">actions / day</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* User Usage Overview */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                <h3 className="text-sm font-semibold">Registered Users & Usage Count Today</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500 font-medium">
                        <th className="py-2.5 px-3">Name</th>
                        <th className="py-2.5 px-3">Email</th>
                        <th className="py-2.5 px-3">Role</th>
                        <th className="py-2.5 px-3">Today's Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800/60">
                      {users.map((u) => {
                        const rec = usageData[u.email];
                        const countToday = rec && rec.date === todayStr ? rec.count : 0;
                        return (
                          <tr key={u.email}>
                            <td className="py-2.5 px-3 font-medium">{u.name}</td>
                            <td className="py-2.5 px-3 text-stone-500">{u.email}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold ${u.role === 'admin' ? 'bg-[#E07A5F] text-white' : 'bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-300'}`}>
                                {u.role}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono-code font-semibold">
                              {u.role === 'admin' ? 'Unlimited' : `${countToday} / ${dailyLimit}`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Add / Edit Website Form */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                <h3 className="text-sm font-semibold">
                  {editingWebsite ? `Edit Website: ${editingWebsite.name}` : 'Add New Website'}
                </h3>
                <form onSubmit={handleSaveWebsite} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newWebName}
                    onChange={(e) => setNewWebName(e.target.value)}
                    placeholder="Website Name (e.g. GitHub)"
                    required
                    className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                  />
                  <input
                    type="url"
                    value={newWebUrl}
                    onChange={(e) => setNewWebUrl(e.target.value)}
                    placeholder="URL (e.g. https://github.com)"
                    required
                    className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                  />
                  <input
                    type="url"
                    value={newWebLogo}
                    onChange={(e) => setNewWebLogo(e.target.value)}
                    placeholder="Logo URL / Favicon URL"
                    className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                  />
                  <input
                    type="text"
                    value={newWebCategory}
                    onChange={(e) => setNewWebCategory(e.target.value)}
                    placeholder="Category (e.g. Development)"
                    className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] px-3 py-2 text-xs focus:outline-none focus:border-[#E07A5F]"
                  />
                  <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-4 py-2 text-xs font-medium cursor-pointer"
                    >
                      {editingWebsite ? 'Save Changes' : 'Add Website'}
                    </button>
                    {editingWebsite && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWebsite(null);
                          setNewWebName('');
                          setNewWebUrl('');
                          setNewWebLogo('');
                          setNewWebCategory('');
                        }}
                        className="rounded-xl border border-stone-300 px-4 py-2 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </div>

              {/* Update Data from JSON */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Update Data (JSON Merge)</h3>
                  <span className="text-[11px] text-stone-500">Last updated: {lastUpdated}</span>
                </div>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Paste JSON array of website objects to merge new items without deleting existing ones.
                </p>
                <textarea
                  rows={4}
                  value={updateJsonInput}
                  onChange={(e) => setUpdateJsonInput(e.target.value)}
                  placeholder={`[\n  {\n    "name": "Example",\n    "url": "https://example.com",\n    "logoUrl": "https://example.com/favicon.ico",\n    "category": "Tools"\n  }\n]`}
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#12100E] p-3 text-xs font-mono-code focus:outline-none focus:border-[#E07A5F]"
                />
                <button
                  type="button"
                  onClick={handleUpdateDataJson}
                  className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Merge & Update Websites
                </button>
              </div>

              {/* Manage Existing Websites Table */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4 shadow-sm">
                <h3 className="text-sm font-semibold">Manage Website Entries ({websites.length})</h3>
                <div className="overflow-x-auto max-h-96">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500 font-medium">
                        <th className="py-2.5 px-3">Name</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3">URL</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800/60">
                      {websites.map((web) => (
                        <tr key={web.id}>
                          <td className="py-2 px-3 font-medium flex items-center gap-2">
                            <img
                              src={web.logoUrl}
                              alt={web.name}
                              className="w-5 h-5 rounded object-contain bg-stone-100 dark:bg-stone-800 p-0.5"
                              onError={(e) => {
                                (e.target as HTMLImageElement).src = 'https://www.google.com/favicon.ico';
                              }}
                            />
                            <span>{web.name}</span>
                          </td>
                          <td className="py-2 px-3">{web.category}</td>
                          <td className="py-2 px-3 text-stone-500 font-mono-code truncate max-w-xs">{web.url}</td>
                          <td className="py-2 px-3 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() => handleEditWebsiteItem(web)}
                              className="px-2.5 py-1 rounded-lg border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteWebsiteItem(web.id)}
                              className="px-2.5 py-1 rounded-lg border border-red-500/40 text-red-600 hover:bg-red-500/10 cursor-pointer"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
