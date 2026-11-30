"use client";

import { useState, useEffect, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Check,
  Clock,
  AlertCircle,
  Users,
  ShieldCheck,
  Building2,
  Calendar,
  Copy,
  Landmark,
  CheckCircle2,
  Hourglass,
} from "lucide-react";
import { toast } from "sonner";
import { PaymentRequest, PublicRegisteredPerson } from "@/data/payments";
import {
  calculateFareAmount,
  formatFareUnits,
  isHalfFareUnits,
  normalizeFareUnits,
  requiredPassengerNamesCount,
} from "@/lib/payments/fare";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface PaymentViewProps {
  payment: PaymentRequest;
  initialRegisteredPeople: PublicRegisteredPerson[];
}

const QUICK_UNIT_OPTIONS = [0.5, 1, 1.5, 2, 3, 4] as const;
const CONFIRM_COUNTDOWN_SECONDS = 10;

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function PaymentView({ payment, initialRegisteredPeople }: PaymentViewProps) {
  const router = useRouter();
  const [fareUnits, setFareUnits] = useState<number>(1);
  const [otherInput, setOtherInput] = useState<string>("1");
  const [names, setNames] = useState<string[]>([""]);
  const [submittedPeople, setSubmittedPeople] = useState<PublicRegisteredPerson[]>([]);
  const [isPending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [timeLeft, setTimeLeft] = useState<string>("");
  const [isExpired, setIsExpired] = useState<boolean>(payment.status !== "ACTIVE");

  // Custom checkout modal state
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [validatedNames, setValidatedNames] = useState<string[]>([]);
  const [hasCopiedAccount, setHasCopiedAccount] = useState(false);
  const [copiedAccountRecently, setCopiedAccountRecently] = useState(false);
  const [copiedAmountRecently, setCopiedAmountRecently] = useState(false);
  const [countdown, setCountdown] = useState<number>(CONFIRM_COUNTDOWN_SECONDS);
  const [lastSubmitted, setLastSubmitted] = useState<{
    reference: string;
    totalAmount: number;
    names: string[];
  } | null>(null);

  const hasCustomBankDetails = Boolean(payment.account_number && payment.account_name);
  const requiredNames = requiredPassengerNamesCount(fareUnits);
  const hasHalf = isHalfFareUnits(fareUnits);
  const totalAmount = calculateFareAmount(payment.amount_per_person, fareUnits);

  const existingKeys = new Set(
    initialRegisteredPeople.map((p) => `${p.name.toLowerCase()}::${p.created_at}`)
  );
  const registeredPeople = [
    ...submittedPeople.filter((p) => !existingKeys.has(`${p.name.toLowerCase()}::${p.created_at}`)),
    ...initialRegisteredPeople,
  ];

  // Request 24h expiration countdown
  useEffect(() => {
    function updateCountdown() {
      const now = Date.now();
      const expiry = new Date(payment.expires_at).getTime();
      const diff = expiry - now;

      if (diff <= 0 || payment.status !== "ACTIVE") {
        setTimeLeft("00h 00m 00s");
        setIsExpired(true);
        return;
      }

      const hours = Math.floor(diff / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft(
        `${hours.toString().padStart(2, "0")}h ${minutes
          .toString()
          .padStart(2, "0")}m ${seconds.toString().padStart(2, "0")}s`
      );
    }

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [payment.expires_at, payment.status]);

  // 10-second confirmation unlock countdown after copying account number
  useEffect(() => {
    if (!checkoutOpen || !hasCopiedAccount || countdown <= 0) return;

    const timer = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [checkoutOpen, hasCopiedAccount, countdown]);

  const applyFareUnits = (nextUnits: number, syncInput = true) => {
    const normalized = normalizeFareUnits(nextUnits);
    const nextNamesCount = requiredPassengerNamesCount(normalized);
    setFareUnits(normalized);
    if (syncInput) {
      setOtherInput(String(normalized));
    }
    setNames((prev) => {
      const next = [...prev];
      while (next.length < nextNamesCount) {
        next.push("");
      }
      return next.slice(0, nextNamesCount);
    });
  };

  const handleToggleHalf = () => {
    if (hasHalf) {
      // If currently 0.5, toggling off half defaults to 1; otherwise drop the .5
      const next = fareUnits === 0.5 ? 1 : Math.floor(fareUnits);
      applyFareUnits(next);
    } else {
      applyFareUnits(Math.min(20, fareUnits + 0.5));
    }
  };

  const handleOtherInputChange = (raw: string) => {
    setOtherInput(raw);
    const parsed = parseFloat(raw);
    if (!Number.isNaN(parsed) && parsed >= 0.5 && parsed <= 20) {
      // Snap to nearest 0.5 increment when valid
      applyFareUnits(parsed, false);
    }
  };

  const handleOtherInputBlur = () => {
    const parsed = parseFloat(otherInput);
    if (Number.isNaN(parsed)) {
      setOtherInput(String(fareUnits));
      return;
    }
    applyFareUnits(parsed, true);
  };

  const handleNameChange = (index: number, value: string) => {
    setNames((prev) => {
      const updated = [...prev];
      updated[index] = value;
      return updated;
    });
  };

  const openCustomCheckout = (trimmedNames: string[]) => {
    setValidatedNames(trimmedNames);
    setHasCopiedAccount(false);
    setCopiedAccountRecently(false);
    setCopiedAmountRecently(false);
    setCountdown(CONFIRM_COUNTDOWN_SECONDS);
    setCheckoutOpen(true);
  };

  const handleTriggerCopyAccount = async () => {
    if (!payment.account_number) return;
    const copied = await copyTextToClipboard(payment.account_number);
    if (!copied) {
      toast.error("Could not copy automatically. Please copy the account number manually.");
      return;
    }

    setCopiedAccountRecently(true);
    setTimeout(() => setCopiedAccountRecently(false), 2500);

    if (!hasCopiedAccount) {
      setHasCopiedAccount(true);
      setCountdown(CONFIRM_COUNTDOWN_SECONDS);
      toast.success("Account number copied! Please make your transfer; confirmation unlocks in 10s.");
    } else {
      toast.success("Account number copied!");
    }
  };

  const handleNativeCopyAccount = () => {
    if (!hasCopiedAccount) {
      setHasCopiedAccount(true);
      setCountdown(CONFIRM_COUNTDOWN_SECONDS);
      toast.success("Account number copied! Confirmation unlocks in 10s.");
    }
  };

  const handleCopyAmount = async () => {
    const copied = await copyTextToClipboard(String(totalAmount));
    if (copied) {
      setCopiedAmountRecently(true);
      setTimeout(() => setCopiedAmountRecently(false), 2000);
      toast.success("Amount copied!");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (isExpired) {
      toast.error("This payment request is no longer active.");
      return;
    }

    const trimmed = names.map((n) => n.trim()).filter((n) => n.length > 0);
    if (trimmed.length !== requiredNames) {
      toast.error(
        `Please provide full names for all ${requiredNames} passenger${requiredNames > 1 ? "s" : ""}.`
      );
      return;
    }

    if (trimmed.some((n) => n.length < 2)) {
      toast.error("Each participant name must be at least 2 characters.");
      return;
    }

    const lowercased = trimmed.map((n) => n.toLowerCase());
    if (new Set(lowercased).size !== trimmed.length) {
      toast.error("Please enter unique names. Duplicate names in the same submission are not allowed.");
      return;
    }

    // Custom bank transfer checkout flow
    if (hasCustomBankDetails) {
      openCustomCheckout(trimmed);
      return;
    }

    // Legacy Squad fallback for older payment requests without bank account details
    if (!email.trim()) {
      toast.error("Please enter your email address to continue to Squad payment.");
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch("/api/payments/squad/initiate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payment_request_id: payment.id,
            names: trimmed,
            email: email.trim(),
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.checkoutUrl) {
          toast.error(data.error || "Could not start the payment. Please try again.");
          return;
        }

        try {
          sessionStorage.setItem("tacsfon_squad_ref", data.reference);
        } catch {
          /* storage unavailable */
        }
        window.location.href = data.checkoutUrl;
      } catch {
        toast.error("Network error. Please check your connection and try again.");
      }
    });
  };

  const handleConfirmManualPayment = () => {
    if (!hasCopiedAccount || countdown > 0 || isPending) return;

    startTransition(async () => {
      try {
        const res = await fetch("/api/payments/manual/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payment_request_id: payment.id,
            units: fareUnits,
            names: validatedNames,
            email: email.trim(),
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || "Could not record your payment. Please try again.");
          return;
        }

        const newPeople: PublicRegisteredPerson[] =
          Array.isArray(data.registeredNames) && data.registeredNames.length > 0
            ? data.registeredNames
            : validatedNames.map((name) => ({
                name,
                status: "PENDING" as const,
                created_at: new Date().toISOString(),
              }));

        setSubmittedPeople((prev) => [...newPeople, ...prev]);
        setLastSubmitted({
          reference: data.reference || "",
          totalAmount: data.totalAmount ?? totalAmount,
          names: validatedNames,
        });
        setCheckoutOpen(false);
        setNames(Array.from({ length: requiredNames }, () => ""));
        toast.success("Payment submitted! Your registration is pending admin verification.");
        router.refresh();
      } catch {
        toast.error("Network error. Please check your connection and try again.");
      }
    });
  };

  const confirmedCount = registeredPeople.filter((p) => p.status === "APPROVED").length;
  const pendingCount = registeredPeople.filter((p) => p.status === "PENDING").length;

  return (
    <div className="w-full max-w-2xl mx-auto space-y-6">
      {/* Header & Status Card */}
      <div className="bg-white rounded-2xl border border-stone-200/80 p-6 md:p-8 shadow-sm overflow-hidden relative">
        <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-emerald-800 via-emerald-600 to-amber-500" />

        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-emerald-50 text-emerald-900 border border-emerald-200/60">
            <Building2 className="w-3.5 h-3.5" />
            TACSFON OAUSTECH
          </span>

          {/* Expiration Timer Badge */}
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
              isExpired
                ? "bg-stone-100 text-stone-600 border-stone-300"
                : "bg-amber-50 text-amber-900 border-amber-200"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {isExpired ? "Request Closed / Expired" : `Valid for: ${timeLeft}`}
          </div>
        </div>

        <h1 className="text-2xl md:text-3xl font-serif font-bold text-stone-900 tracking-tight">
          {payment.programme_name}
        </h1>

        <div className="flex items-center gap-2 mt-2 text-stone-600 text-sm">
          <Calendar className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{payment.programme_date}</span>
        </div>

        {payment.description && (
          <p className="mt-4 text-stone-600 leading-relaxed text-sm md:text-base border-t border-stone-100 pt-4">
            {payment.description}
          </p>
        )}

        {payment.image_url && (
          <div className="mt-5 rounded-xl overflow-hidden border border-stone-200 aspect-[16/9] relative bg-stone-100">
            <Image
              src={payment.image_url}
              alt={payment.programme_name}
              fill
              className="object-cover"
              sizes="(max-width: 768px) 100vw, 672px"
            />
          </div>
        )}
      </div>

      {/* Closed / Expired Notice */}
      {isExpired && (
        <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl p-5 flex items-start gap-3.5 text-amber-900">
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-sm">This payment request is no longer active</h3>
            <p className="text-xs md:text-sm text-amber-800/90 mt-1 leading-relaxed">
              The 24-hour registration window has elapsed or the organizer has closed submissions. New
              payments can no longer be accepted. Registered participants are displayed below.
            </p>
          </div>
        </div>
      )}

      {/* Payment Info Card */}
      <div className="bg-emerald-950 text-emerald-50 rounded-2xl p-6 md:p-8 shadow-md border border-emerald-900/60 relative overflow-hidden">
        <div className="absolute -right-12 -bottom-12 w-48 h-48 bg-emerald-800/20 rounded-full blur-2xl pointer-events-none" />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
            <h2 className="font-serif font-semibold text-lg text-white">Bank Transfer Payment</h2>
          </div>
          <span className="text-xs bg-emerald-900/80 text-amber-300 font-medium px-2.5 py-1 rounded-md border border-amber-500/20 whitespace-nowrap">
            ₦{payment.amount_per_person.toLocaleString()} / person
          </span>
        </div>
        <p className="mt-4 text-xs md:text-sm text-emerald-200/90 leading-relaxed">
          {hasCustomBankDetails ? (
            <>
              Select the number of seats (including <strong>½</strong> half-fare if applicable), enter
              participant names below, and tap <strong>Pay Now</strong> to view the transfer account details.
              Once you transfer and confirm payment, your registration is recorded as{" "}
              <strong>Pending</strong> until verified by an admin.
            </>
          ) : (
            <>
              Enter the passenger names below and tap <strong>Pay Now</strong>. You will get a one-time
              account number to transfer to, and your registration is confirmed once payment arrives.
            </>
          )}
        </p>
        {payment.payment_instructions && (
          <p className="mt-4 text-xs text-emerald-200/90 leading-relaxed bg-emerald-900/30 p-3 rounded-lg border border-emerald-800/40">
            <strong>Note:</strong> {payment.payment_instructions}
          </p>
        )}
      </div>

      {/* Just-Submitted Pending Confirmation Banner */}
      {lastSubmitted && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-start gap-3.5 text-amber-950 shadow-2xs">
          <Hourglass className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs md:text-sm">
            <p className="font-semibold">
              Payment Submitted — Awaiting Admin Verification (Pending)
            </p>
            <p className="text-amber-900/85 leading-relaxed">
              We have recorded{" "}
              <strong>{lastSubmitted.names.join(", ")}</strong> for{" "}
              <strong>₦{lastSubmitted.totalAmount.toLocaleString()}</strong>
              {lastSubmitted.reference ? (
                <>
                  {" "}
                  (Ref: <span className="font-mono text-xs">{lastSubmitted.reference}</span>)
                </>
              ) : null}
              . Once an admin verifies your transfer, your status below will change from{" "}
              <strong>Pending</strong> to <strong>Confirmed</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Registration & Checkout Form */}
      {!isExpired && (
        <div className="bg-white rounded-2xl border border-stone-200/80 p-6 md:p-8 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <h3 className="text-lg font-serif font-bold text-stone-900">Delegate Registration</h3>
              <p className="text-stone-500 text-xs md:text-sm mt-1">
                You can pay for half (½), full, or multiple participants (including 1½, 2½, etc.) in a single transfer.
              </p>
            </div>

            {/* Number of Passengers Selector with Half Support */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-stone-700 uppercase tracking-wider">
                Number of People
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {QUICK_UNIT_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => applyFareUnits(option)}
                    className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                      fareUnits === option
                        ? "bg-emerald-900 text-white shadow-sm"
                        : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                    }`}
                  >
                    {formatFareUnits(option)}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={handleToggleHalf}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    hasHalf
                      ? "bg-amber-100 text-amber-900 border-amber-300"
                      : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                  }`}
                  title="Add or remove a half fare (½)"
                >
                  {hasHalf ? "✓ + ½ Included" : "+ ½ Half"}
                </button>

                <div className="flex items-center gap-1.5 ml-auto sm:ml-2">
                  <span className="text-xs text-stone-500">Other:</span>
                  <input
                    type="number"
                    min="0.5"
                    max="20"
                    step="0.5"
                    value={otherInput}
                    onChange={(e) => handleOtherInputChange(e.target.value)}
                    onBlur={handleOtherInputBlur}
                    aria-label="Custom number of people"
                    className="w-20 px-2.5 py-1.5 border border-stone-200 rounded-lg text-sm text-center font-medium focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              </div>

              <p className="text-[11px] text-stone-500">
                Selected: <strong className="text-stone-700">{formatFareUnits(fareUnits)}</strong>{" "}
                {fareUnits === 1 || fareUnits === 0.5 ? "person" : "people"} — requires{" "}
                <strong className="text-stone-700">{requiredNames}</strong> participant{" "}
                {requiredNames === 1 ? "name" : "names"}.
              </p>
            </div>

            {/* Dynamic Name Inputs */}
            <div className="space-y-3 pt-2">
              <label className="block text-xs font-semibold text-stone-700 uppercase tracking-wider">
                Participant Full Name{requiredNames > 1 ? "s" : ""}
              </label>
              {names.map((name, idx) => {
                const isHalfSlot = hasHalf && idx === names.length - 1;
                return (
                  <div key={idx} className="relative">
                    <input
                      type="text"
                      placeholder={
                        isHalfSlot
                          ? `Participant ${idx + 1} Full Name (Half Fare)`
                          : `Participant ${idx + 1} Full Name (e.g. John Doe)`
                      }
                      value={name}
                      onChange={(e) => handleNameChange(idx, e.target.value)}
                      required
                      className="w-full px-4 py-2.5 pr-24 rounded-xl border border-stone-200 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-800 transition"
                    />
                    <span className="absolute right-3 top-2.5 text-xs text-stone-400 font-mono flex items-center gap-1.5">
                      {isHalfSlot && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-sans font-semibold">
                          ½ Half
                        </span>
                      )}
                      #{idx + 1}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Payer email (required only for legacy Squad requests, optional for custom checkout) */}
            <div className="space-y-2">
              <label
                htmlFor="payer-email"
                className="block text-xs font-semibold text-stone-700 uppercase tracking-wider"
              >
                Your Email {hasCustomBankDetails ? "(Optional)" : "*"}
              </label>
              <input
                id="payer-email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required={!hasCustomBankDetails}
                className="w-full px-4 py-2.5 rounded-xl border border-stone-200 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-800 transition"
              />
            </div>

            {/* Calculated Total Amount Card */}
            <div className="bg-stone-50 rounded-xl p-4 border border-stone-200 flex items-center justify-between">
              <div>
                <span className="text-xs text-stone-500 uppercase tracking-wider font-medium">
                  Total Amount
                </span>
                <div className="text-xs text-stone-400 mt-0.5">
                  {formatFareUnits(fareUnits)} × ₦{payment.amount_per_person.toLocaleString()}
                </div>
              </div>
              <div className="text-xl font-serif font-bold text-emerald-900">
                ₦{totalAmount.toLocaleString()}
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isPending}
              className="w-full py-3.5 px-6 rounded-xl bg-emerald-900 hover:bg-emerald-800 active:bg-emerald-950 text-white font-medium text-sm md:text-base flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-60 cursor-pointer"
            >
              {isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Pay Now · ₦{totalAmount.toLocaleString()}</span>
                </>
              )}
            </button>
          </form>
        </div>
      )}

      {/* Custom Bank Transfer Checkout Modal */}
      <Dialog
        open={checkoutOpen}
        onOpenChange={(open) => {
          if (!isPending) setCheckoutOpen(open);
        }}
      >
        <DialogContent
          className="sm:max-w-md border-stone-200 p-0 overflow-hidden"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <div className="bg-emerald-950 text-white px-6 py-5">
            <DialogHeader className="text-left">
              <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider mb-1">
                <Landmark className="w-3.5 h-3.5" />
                Custom Checkout
              </div>
              <DialogTitle className="text-white font-serif text-xl">
                Complete Bank Transfer
              </DialogTitle>
              <DialogDescription className="text-emerald-200/85 text-xs">
                {payment.programme_name} · {formatFareUnits(fareUnits)}{" "}
                {fareUnits === 1 || fareUnits === 0.5 ? "seat" : "seats"} ({validatedNames.length}{" "}
                {validatedNames.length === 1 ? "name" : "names"})
              </DialogDescription>
            </DialogHeader>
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
                onClick={handleCopyAmount}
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
                Passenger{validatedNames.length > 1 ? "s" : ""} to record upon confirmation:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {validatedNames.map((n, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-full bg-stone-100 border border-stone-200 text-stone-800 font-medium"
                  >
                    {n}
                    {hasHalf && i === validatedNames.length - 1 ? " (½)" : ""}
                  </span>
                ))}
              </div>
            </div>

            {payment.payment_instructions && (
              <div className="text-xs text-amber-900 bg-amber-50/80 border border-amber-200/80 rounded-xl p-3 leading-relaxed">
                <strong>Note:</strong> {payment.payment_instructions}
              </div>
            )}

            {/* 10s Countdown & Confirmation Button */}
            <div className="space-y-2.5 pt-1">
              {!hasCopiedAccount ? (
                <p className="text-xs text-stone-500 text-center">
                  Tap <strong>Copy Number</strong> above, transfer{" "}
                  <strong>₦{totalAmount.toLocaleString()}</strong>, then wait 10 seconds to unlock
                  payment confirmation.
                </p>
              ) : countdown > 0 ? (
                <div className="space-y-1.5">
                  <div className="w-full h-1.5 bg-stone-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-700 transition-all duration-1000 ease-linear"
                      style={{
                        width: `${((CONFIRM_COUNTDOWN_SECONDS - countdown) / CONFIRM_COUNTDOWN_SECONDS) * 100}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-amber-800 text-center font-medium">
                    Please complete your transfer... button enables in {countdown}s
                  </p>
                </div>
              ) : (
                <p className="text-xs text-emerald-700 text-center font-medium">
                  Ready! Only click below after completing your bank transfer.
                </p>
              )}

              <button
                type="button"
                disabled={!hasCopiedAccount || countdown > 0 || isPending}
                onClick={handleConfirmManualPayment}
                className="w-full py-3.5 px-5 rounded-xl bg-emerald-900 hover:bg-emerald-800 disabled:bg-stone-200 disabled:text-stone-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
              >
                {isPending ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Recording your registration...</span>
                  </>
                ) : !hasCopiedAccount ? (
                  <span>I Have Made Payment (Copy account number first)</span>
                ) : countdown > 0 ? (
                  <span>I Have Made Payment ({countdown}s)</span>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>I Have Made Payment</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Public Registered Participants List */}
      <div className="bg-white rounded-2xl border border-stone-200/80 p-6 md:p-8 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-4 mb-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-800" />
            <h3 className="font-serif font-bold text-stone-900 text-lg">Registered Participants</h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/50">
              {confirmedCount} Confirmed
            </span>
            {pendingCount > 0 && (
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/70">
                {pendingCount} Pending
              </span>
            )}
          </div>
        </div>

        {registeredPeople.length === 0 ? (
          <div className="text-center py-8 text-stone-400 text-sm">
            <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
            No registrations recorded yet.
          </div>
        ) : (
          <ul className="divide-y divide-stone-100 max-h-72 overflow-y-auto pr-1">
            {registeredPeople.map((person, index) => (
              <li key={`${person.name}-${index}`} className="py-2.5 flex items-center justify-between text-sm">
                <span className="font-medium text-stone-800 flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-900 text-xs flex items-center justify-center font-mono">
                    {index + 1}
                  </span>
                  {person.name}
                </span>
                {person.status === "PENDING" ? (
                  <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200/70 px-2.5 py-0.5 rounded-full">
                    Pending
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                    Confirmed
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
