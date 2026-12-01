"use client";

import { useState, useEffect, useTransition, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Landmark,
  AlertCircle,
} from "lucide-react";
import { toast } from "sonner";
import { PaymentRequest } from "@/data/payments";
import {
  calculateFareAmount,
  formatFareUnits,
  isHalfFareUnits,
} from "@/lib/payments/fare";
import {
  clearCheckoutDraft,
  copyTextToClipboard,
  markCheckoutAccountCopied,
  parseCheckoutDraft,
  readCheckoutDraftRaw,
  saveLastSubmitted,
  subscribeCheckoutStorage,
} from "@/lib/payments/checkout-storage";

interface CheckoutViewProps {
  payment: PaymentRequest;
}

const CONFIRM_DELAY_MS = 10_000;

export function CheckoutView({ payment }: CheckoutViewProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [copiedAccountRecently, setCopiedAccountRecently] = useState(false);
  const [copiedAmountRecently, setCopiedAmountRecently] = useState(false);
  const [readyForCopiedAt, setReadyForCopiedAt] = useState<number | null>(null);

  const draftRaw = useSyncExternalStore(
    subscribeCheckoutStorage,
    () => readCheckoutDraftRaw(payment.id),
    () => "__SERVER__"
  );

  const isHydrating = draftRaw === "__SERVER__";
  const draft = isHydrating ? null : parseCheckoutDraft(draftRaw);
  const copiedAt = draft?.copiedAt ?? null;
  const isPaymentReady = Boolean(copiedAt && readyForCopiedAt === copiedAt);

  // Silent 10-second background unlock after the account number has been copied.
  // Recomputes remaining time from persisted copiedAt if the browser reloads on return.
  useEffect(() => {
    if (!copiedAt) return;
    const remaining = Math.max(0, CONFIRM_DELAY_MS - (Date.now() - copiedAt));
    const timer = setTimeout(() => {
      setReadyForCopiedAt(copiedAt);
    }, remaining);
    return () => clearTimeout(timer);
  }, [copiedAt]);

  const handleTriggerCopyAccount = async () => {
    if (!payment.account_number) return;
    const copied = await copyTextToClipboard(payment.account_number);
    if (!copied) {
      toast.error("Could not copy automatically. Please copy the account number manually.");
      return;
    }

    setCopiedAccountRecently(true);
    setTimeout(() => setCopiedAccountRecently(false), 2500);
    markCheckoutAccountCopied(payment.id);
    toast.success("Account number copied!");
  };

  const handleNativeCopyAccount = () => {
    markCheckoutAccountCopied(payment.id);
    toast.success("Account number copied!");
  };

  const handleCopyAmount = async (totalAmount: number) => {
    const copied = await copyTextToClipboard(String(totalAmount));
    if (copied) {
      setCopiedAmountRecently(true);
      setTimeout(() => setCopiedAmountRecently(false), 2000);
      toast.success("Amount copied!");
    }
  };

  const handleConfirmManualPayment = () => {
    if (!draft || !isPaymentReady || isPending) return;

    const totalAmount = calculateFareAmount(payment.amount_per_person, draft.units);

    startTransition(async () => {
      try {
        const res = await fetch("/api/payments/manual/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payment_request_id: payment.id,
            units: draft.units,
            names: draft.names,
            email: draft.email,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || "Could not record your payment. Please try again.");
          return;
        }

        saveLastSubmitted(payment.id, {
          reference: data.reference || "",
          totalAmount: data.totalAmount ?? totalAmount,
          names: draft.names,
        });
        clearCheckoutDraft(payment.id);

        toast.success("Payment submitted! Your registration is pending admin verification.");
        router.push(`/pay/${payment.id}?submitted=1`);
        router.refresh();
      } catch {
        toast.error("Network error. Please check your connection and try again.");
      }
    });
  };

  if (isHydrating) {
    return (
      <div className="w-full max-w-lg mx-auto bg-white rounded-2xl border border-stone-200/80 p-8 shadow-sm">
        <div className="animate-pulse space-y-4">
          <div className="h-5 w-40 bg-stone-200 rounded" />
          <div className="h-20 bg-stone-100 rounded-xl" />
          <div className="h-36 bg-stone-100 rounded-xl" />
          <div className="h-12 bg-stone-200 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!draft || draft.names.length === 0) {
    return (
      <div className="w-full max-w-md mx-auto bg-white rounded-2xl border border-stone-200/80 p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-800 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h1 className="font-serif text-xl font-bold text-stone-900">
          No Active Registration Found
        </h1>
        <p className="text-sm text-stone-600 leading-relaxed">
          Please enter your passenger details first before proceeding to transfer checkout.
        </p>
        <Link
          href={`/pay/${payment.id}`}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-medium transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Go to Registration Form
        </Link>
      </div>
    );
  }

  const totalAmount = calculateFareAmount(payment.amount_per_person, draft.units);
  const hasHalf = isHalfFareUnits(draft.units);

  return (
    <div className="w-full max-w-lg mx-auto space-y-5">
      <div>
        <Link
          href={`/pay/${payment.id}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900/80 hover:text-emerald-950 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Registration Details
        </Link>
      </div>

      <div className="bg-white rounded-2xl border border-stone-200/90 shadow-sm overflow-hidden">
        {/* Checkout Header */}
        <div className="bg-emerald-950 text-white px-6 py-5">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider mb-1">
            <Landmark className="w-3.5 h-3.5" />
            Bank Transfer Checkout
          </div>
          <h1 className="font-serif text-xl md:text-2xl font-bold text-white">
            Complete Bank Transfer
          </h1>
          <p className="text-emerald-200/85 text-xs mt-1">
            {payment.programme_name} · {formatFareUnits(draft.units)}{" "}
            {draft.units === 1 || draft.units === 0.5 ? "seat" : "seats"} ({draft.names.length}{" "}
            {draft.names.length === 1 ? "name" : "names"})
          </p>
        </div>

        <div className="p-6 space-y-5">
          {/* Exact Amount Box */}
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-4 flex items-center justify-between gap-3">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-emerald-800 block">
                Amount to Transfer
              </span>
              <span className="text-2xl font-serif font-bold text-emerald-950">
                ₦{totalAmount.toLocaleString()}
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleCopyAmount(totalAmount)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/60 transition cursor-pointer"
            >
              {copiedAmountRecently ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Amount
                </>
              )}
            </button>
          </div>

          {/* Admin-Configured Receiving Bank Details */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/80 p-4 space-y-3">
            {payment.bank_name && (
              <div>
                <span className="text-[10px] uppercase tracking-wider font-semibold text-stone-400 block">
                  Bank Name
                </span>
                <span className="text-sm font-semibold text-stone-900">
                  {payment.bank_name}
                </span>
              </div>
            )}

            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-stone-400 block">
                Account Name
              </span>
              <span className="text-sm font-semibold text-stone-900">
                {payment.account_name}
              </span>
            </div>

            <div className="pt-2 border-t border-stone-200/80 flex items-center justify-between gap-3">
              <div>
                <span className="text-[10px] uppercase tracking-wider font-semibold text-stone-400 block">
                  Account Number
                </span>
                <span
                  onCopy={handleNativeCopyAccount}
                  className="text-xl font-mono font-bold tracking-wider text-emerald-950 select-all"
                >
                  {payment.account_number}
                </span>
              </div>

              <button
                type="button"
                onClick={handleTriggerCopyAccount}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer shrink-0 ${
                  copiedAccountRecently
                    ? "bg-emerald-700 text-white"
                    : "bg-emerald-900 hover:bg-emerald-800 text-white"
                }`}
              >
                {copiedAccountRecently ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Number
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Names Preview */}
          <div className="text-xs text-stone-600 space-y-1.5">
            <span className="font-semibold text-stone-700 block">
              Passenger{draft.names.length > 1 ? "s" : ""} for this transfer:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {draft.names.map((n, i) => (
                <span
                  key={i}
                  className="px-2.5 py-1 rounded-full bg-stone-100 border border-stone-200 text-stone-800 font-medium"
                >
                  {n}
                  {hasHalf && i === draft.names.length - 1 ? " (½)" : ""}
                </span>
              ))}
            </div>
          </div>

          {payment.payment_instructions && (
            <div className="text-xs text-amber-900 bg-amber-50/80 border border-amber-200/80 rounded-xl p-3 leading-relaxed">
              <strong>Note:</strong> {payment.payment_instructions}
            </div>
          )}

          {/* Confirmation Button (no visible timer, countdown, or unlock hint text) */}
          <button
            type="button"
            disabled={!isPaymentReady || isPending}
            onClick={handleConfirmManualPayment}
            className="w-full py-3.5 px-5 rounded-xl bg-emerald-900 hover:bg-emerald-800 disabled:bg-stone-200 disabled:text-stone-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
          >
            {isPending ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Recording your registration...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>I Have Made Payment</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
