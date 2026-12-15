import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  CreditCard,
  Download,
  History,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { formatInrFromPaise } from '../../shared/plans';
import type {
  BillingStatusResponse,
  CreditTransactionRecord,
  CreditWalletSummary,
  InvoiceRecord,
  PaymentHistoryRecord,
  UserPublic,
} from '../../shared/types';
import {
  cancelBillingSubscription,
  downloadInvoicePdfBlob,
  fetchBillingDashboard,
} from '../services/api';

interface BillingDashboardViewProps {
  currentUser: UserPublic | null;
  onClose: () => void;
  onOpenPricing: () => void;
  onOpenMobileMenu?: () => void;
  onBillingChanged?: () => void;
}

export const BillingDashboardView: React.FC<BillingDashboardViewProps> = ({
  currentUser,
  onClose,
  onOpenPricing,
  onBillingChanged,
}) => {
  const [loading, setLoading] = useState(true);
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [wallet, setWallet] = useState<CreditWalletSummary | null>(null);
  const [creditTxns, setCreditTxns] = useState<CreditTransactionRecord[]>([]);
  const [payments, setPayments] = useState<PaymentHistoryRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [modalNotice, setModalNotice] = useState<{ title: string; body: string; isError?: boolean } | null>(
    null
  );

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchBillingDashboard();
      setBilling(res.billing);
      setWallet(res.wallet);
      setCreditTxns(res.creditTransactions);
      setPayments(res.payments);
      setInvoices(res.invoices);
    } catch (err) {
      setModalNotice({
        title: 'Unable to Load Billing',
        body: err instanceof Error ? err.message : 'Failed to fetch billing details.',
        isError: true,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser) {
      loadDashboard();
    }
  }, [currentUser, loadDashboard]);

  const handleDownloadInvoice = async (invoiceId: string, invoiceNumber?: string | null) => {
    setDownloadingId(invoiceId);
    try {
      await downloadInvoicePdfBlob(invoiceId, invoiceNumber || undefined);
    } catch (err) {
      setModalNotice({
        title: 'Invoice Download Failed',
        body: err instanceof Error ? err.message : 'Unable to download PDF invoice.',
        isError: true,
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmCancel = async () => {
    setCanceling(true);
    try {
      const res = await cancelBillingSubscription(cancelImmediate);
      setBilling(res.billing);
      setCancelModalOpen(false);
      onBillingChanged?.();
      await loadDashboard();
      setModalNotice({
        title: 'Subscription Updated',
        body: cancelImmediate
          ? 'Your subscription has been canceled immediately and reverted to the Free tier.'
          : 'Your subscription will remain active until the end of the current billing period.',
      });
    } catch (err) {
      setModalNotice({
        title: 'Cancellation Failed',
        body: err instanceof Error ? err.message : 'Could not update subscription.',
        isError: true,
      });
    } finally {
      setCanceling(false);
    }
  };

  const invoiceByPaymentId = new Map<string, InvoiceRecord>();
  for (const inv of invoices) {
    invoiceByPaymentId.set(inv.paymentId, inv);
  }

  const totalCreditsPool =
    (wallet?.availableCredits ?? 0) + (wallet?.usedCredits ?? 0) + (wallet?.reservedCredits ?? 0);
  const usedPercent =
    totalCreditsPool > 0
      ? Math.min(100, Math.round(((wallet?.usedCredits ?? 0) / totalCreditsPool) * 100))
      : 0;

  return (
    <div className="flex-1 overflow-y-auto bg-[#050507] text-[#F5F6FA] flex flex-col">
      <header className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#050507]/85 backdrop-blur-xl px-4 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#D5DCEA] hover:border-[#E8805A]/60 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Workspace</span>
            </button>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-white">Billing &amp; AI Credits</h1>
              <p className="text-[11px] text-[#909BB3]">
                Manage your subscription, credit balance, payment history, and GST PDF invoices.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDashboard}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs text-[#D5DCEA] hover:border-[#E8805A]/50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onOpenPricing}
              className="inline-flex items-center gap-1.5 rounded-xl marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Change / Upgrade Plan</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-8">
        {/* TOP KPI GRID */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Subscription Summary Card */}
          <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-6 flex flex-col justify-between space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-[#909BB3]">
                  Active Subscription
                </div>
                <div className="mt-1 flex items-center gap-2.5">
                  <span className="text-2xl font-bold uppercase text-white">
                    {billing?.plan || 'free'}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                      billing?.status === 'active'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : billing?.status === 'past_due'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-white/[0.08] text-[#CBD4E6]'
                    }`}
                  >
                    {billing?.status || 'free'}
                  </span>
                </div>
                <p className="text-xs text-[#909BB3] mt-1">
                  Cycle: <span className="capitalize text-[#E4E8F2]">{billing?.billingCycle || 'monthly'}</span>
                  {billing?.currentPeriodEnd
                    ? ` · ${billing.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${new Date(
                        billing.currentPeriodEnd
                      ).toLocaleDateString('en-IN')}`
                    : ' · No active renewal'}
                </p>
              </div>
              <ShieldCheck className="w-6 h-6 text-[#E8805A] shrink-0" />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={onOpenPricing}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <span>Upgrade / Switch Plan</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#E8805A]" />
              </button>

              {billing && billing.plan !== 'free' && billing.status === 'active' && (
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 hover:bg-red-500/15 px-3.5 py-2 text-xs font-medium text-red-300 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Cancel Subscription</span>
                </button>
              )}
            </div>
          </div>

          {/* Credit Wallet Summary Card */}
          <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-[#909BB3]">
                  AI Credit Wallet
                </div>
                <div className="mt-1 text-3xl font-bold text-[#F4BE88] tabular-nums">
                  {(wallet?.availableCredits ?? 0).toLocaleString('en-IN')}{' '}
                  <span className="text-sm font-medium text-[#909BB3]">available</span>
                </div>
              </div>
              <Sparkles className="w-6 h-6 text-[#E8805A]" />
            </div>

            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#E8805A] transition-all duration-300"
                  style={{ width: `${usedPercent}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-[#909BB3] tabular-nums">
                <span>Used: {(wallet?.usedCredits ?? 0).toLocaleString('en-IN')}</span>
                <span>Reserved: {(wallet?.reservedCredits ?? 0).toLocaleString('en-IN')}</span>
                <span>Daily msgs: {billing?.usageToday ?? 0} / {billing?.dailyLimit ?? 50}</span>
              </div>
            </div>
          </div>
        </section>

        {/* PAYMENT HISTORY & GST INVOICES */}
        <section className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#E8805A]" />
              <h2 className="text-sm font-bold text-white">Payment History &amp; Invoices</h2>
            </div>
            <span className="text-xs text-[#909BB3] tabular-nums">{payments.length} records</span>
          </div>

          {payments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#909BB3]">
              No payments recorded yet. Upgrade to Basic, Pro, or Ultra to unlock monthly AI credits.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#07080D] text-[#909BB3]">
                    <th className="py-3 px-5">Order / Payment</th>
                    <th className="py-3 px-4">Plan</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-5 text-right">GST Invoice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {payments.map((p) => {
                    const inv = invoiceByPaymentId.get(p.id);
                    const invId = inv?.id || p.invoiceId;
                    const invNum = inv?.invoiceNumber || p.invoiceNumber;
                    return (
                      <tr key={p.id} className="hover:bg-white/[0.02]">
                        <td className="py-3.5 px-5 font-mono-code">
                          <div className="text-white font-medium">{p.orderId}</div>
                          {p.razorpayPaymentId && (
                            <div className="text-[11px] text-[#7E89A3]">{p.razorpayPaymentId}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 uppercase font-medium text-[#CBD4E6]">
                          {p.planId} ({p.billingCycle})
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-white tabular-nums">
                          {formatInrFromPaise(p.amountPaise)}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                              p.status === 'captured'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : p.status === 'refunded'
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {p.status}
                          </span>
                          {p.failureReason && (
                            <div className="text-[10px] text-red-400 mt-1 max-w-[180px] truncate">
                              {p.failureReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-[#909BB3] tabular-nums">
                          {new Date(p.createdAt).toLocaleDateString('en-IN')}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          {invId ? (
                            <button
                              type="button"
                              onClick={() => handleDownloadInvoice(invId, invNum)}
                              disabled={downloadingId === invId}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:border-[#E8805A] px-3 py-1.5 text-[11px] font-medium text-[#F4BE88] cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{invNum || 'PDF'}</span>
                            </button>
                          ) : (
                            <span className="text-[#6E7A94]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* CREDIT LEDGER */}
        <section className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#E8805A]" />
              <h2 className="text-sm font-bold text-white">Credit Usage History</h2>
            </div>
            <span className="text-xs text-[#909BB3] tabular-nums">Last {creditTxns.length} events</span>
          </div>

          {creditTxns.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#909BB3]">
              No credit activity yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#07080D] text-[#909BB3]">
                    <th className="py-3 px-5">Activity</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Credits</th>
                    <th className="py-3 px-4">Balance After</th>
                    <th className="py-3 px-5 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {creditTxns.map((tx) => (
                    <tr key={tx.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-5">
                        <div className="text-white">{tx.description}</div>
                        {tx.modelId && (
                          <div className="text-[11px] font-mono-code text-[#7E89A3]">{tx.modelId}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 uppercase text-[10px] font-semibold text-[#CBD4E6]">
                        {tx.kind}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono-code font-semibold tabular-nums ${
                          tx.amount >= 0 ? 'text-emerald-400' : 'text-[#F4BE88]'
                        }`}
                      >
                        {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                      </td>
                      <td className="py-3 px-4 font-mono-code text-[#CBD4E6] tabular-nums">
                        {tx.balanceAfter.toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-5 text-right text-[#909BB3] tabular-nums">
                        {new Date(tx.createdAt).toLocaleString('en-IN')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* CANCEL SUBSCRIPTION MODAL */}
      {cancelModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => !canceling && setCancelModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">Cancel Subscription</h3>
            <p className="text-xs text-[#9AA5BC] leading-relaxed">
              Choose whether to keep your current benefits until your billing period ends or revert immediately to the Free tier.
            </p>
            <label className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#07080D] p-3 text-xs text-[#CBD4E6] cursor-pointer">
              <input
                type="checkbox"
                checked={cancelImmediate}
                onChange={(e) => setCancelImmediate(e.target.checked)}
                className="mt-0.5 accent-[#E8805A]"
              />
              <span>Cancel immediately (switches back to Free right now)</span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={canceling}
                onClick={() => setCancelModalOpen(false)}
                className="rounded-xl border border-white/[0.12] px-4 py-2 text-xs font-medium text-[#CBD4E6] cursor-pointer"
              >
                Keep Plan
              </button>
              <button
                type="button"
                disabled={canceling}
                onClick={handleConfirmCancel}
                className="rounded-xl bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {canceling ? 'Updating...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP MODAL DIALOG */}
      {modalNotice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setModalNotice(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className={`text-sm font-bold ${modalNotice.isError ? 'text-red-400' : 'text-white'}`}>
              {modalNotice.title}
            </h3>
            <p className="text-xs text-[#9AA5BC] leading-relaxed">{modalNotice.body}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setModalNotice(null)}
                className="rounded-xl marco-cta-gradient px-5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
