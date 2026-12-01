"use client";

import { useState, useEffect, useTransition, useSyncExternalStore } from "react";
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
  parseLastSubmitted,
  readLastSubmittedRaw,
  saveCheckoutDraft,
  subscribeCheckoutStorage,
} from "@/lib/payments/checkout-storage";

interface PaymentViewProps {
  payment: PaymentRequest;
  initialRegisteredPeople: PublicRegisteredPerson[];
  showSubmittedBanner?: boolean;
}

const QUICK_UNIT_OPTIONS = [0.5, 1, 1.5, 2, 3, 4] as const;

export function PaymentView({
  payment,
  initialRegisteredPeople,
  showSubmittedBanner = false,
}: PaymentViewProps) {
  const router = useRouter();
  const [fareUnits, setFareUnits] = useState<number>(1);
  const [otherInput, setOtherInput] = useState<string>("1");
  const [names, setNames] = useState<string[]>([""]);
  const [isPending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [timeLeft, setTimeLeft] = useState<string>("");
  const [isExpired, setIsExpired] = useState<boolean>(payment.status !== "ACTIVE");

  const hasCustomBankDetails = Boolean(payment.account_number && payment.account_name);
  const requiredNames = requiredPassengerNamesCount(fareUnits);
  const hasHalf = isHalfFareUnits(fareUnits);
  const totalAmount = calculateFareAmount(payment.amount_per_person, fareUnits);

  const lastSubmittedRaw = useSyncExternalStore(
    subscribeCheckoutStorage,
    () => (showSubmittedBanner ? readLastSubmittedRaw(payment.id) : null),
    () => null
  );
  const lastSubmitted = parseLastSubmitted(lastSubmittedRaw);

  const registeredPeople = initialRegisteredPeople;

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

    // Custom bank transfer checkout route
    if (hasCustomBankDetails) {
      saveCheckoutDraft({
        paymentId: payment.id,
        units: fareUnits,
        names: trimmed,
        email: email.trim(),
        copiedAt: null,
        createdAt: Date.now(),
      });
      router.push(`/pay/${payment.id}/checkout`);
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
              participant names below, and tap <strong>Pay Now</strong> to proceed to the transfer checkout
              page. Once you transfer and confirm payment, your registration is recorded as{" "}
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
      {(showSubmittedBanner || lastSubmitted) && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-start gap-3.5 text-amber-950 shadow-2xs">
          <Hourglass className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs md:text-sm">
            <p className="font-semibold">
              Payment Submitted — Awaiting Admin Verification (Pending)
            </p>
            <p className="text-amber-900/85 leading-relaxed">
              {lastSubmitted ? (
                <>
                  We have recorded <strong>{lastSubmitted.names.join(", ")}</strong> for{" "}
                  <strong>₦{lastSubmitted.totalAmount.toLocaleString()}</strong>
                  {lastSubmitted.reference ? (
                    <>
                      {" "}
                      (Ref: <span className="font-mono text-xs">{lastSubmitted.reference}</span>)
                    </>
                  ) : null}
                  . Once an admin verifies your transfer, your status below will change from{" "}
                  <strong>Pending</strong> to <strong>Confirmed</strong>.
                </>
              ) : (
                <>
                  Your registration has been recorded as <strong>Pending</strong>. Once an admin
                  verifies your transfer, your status below will change to{" "}
                  <strong>Confirmed</strong>.
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Registration Form */}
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
