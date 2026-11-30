"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Copy,
  Check,
  Download,
  ExternalLink,
  Users,
  Ban,
  Trash2,
  FileSpreadsheet,
  QrCode,
  ShieldCheck,
  Calendar,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { PaymentRequest, PaymentSubmission, SubmissionApprovalStatus } from "@/data/payments";
import type { AdminParticipantRecord } from "@/lib/supabase/payments";
import { formatFareUnits } from "@/lib/payments/fare";
import { Button } from "@/components/ui/button";

interface PaymentDetailProps {
  payment: PaymentRequest;
  qrDataUrl: string;
  submissions: PaymentSubmission[];
  participants: AdminParticipantRecord[];
}

export function PaymentDetail({
  payment,
  qrDataUrl,
  submissions: initialSubmissions,
  participants: initialParticipants,
}: PaymentDetailProps) {
  const router = useRouter();
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [status, setStatus] = useState(payment.status);
  const [isProcessing, setIsProcessing] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<PaymentSubmission[]>(initialSubmissions);
  const [participants, setParticipants] = useState<AdminParticipantRecord[]>(initialParticipants);
  const [activeTab, setActiveTab] = useState<SubmissionApprovalStatus | "ALL">(() =>
    initialSubmissions.some((s) => s.status === "PENDING") ? "PENDING" : "ALL"
  );

  const hasBankDetails = Boolean(payment.account_number || payment.account_name || payment.bank_name);

  const publicUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/pay/${payment.id}`
      : `/pay/${payment.id}`;

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(publicUrl);
    setCopiedUrl(true);
    toast.success("Public payment link copied to clipboard!");
    setTimeout(() => setCopiedUrl(false), 2500);
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = `QR-${payment.programme_name.replace(/[^a-zA-Z0-9]/g, "-")}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("QR Code downloaded successfully!");
  };

  const handleExportCsv = () => {
    if (participants.length === 0) {
      toast.info("No confirmed participants to export yet.");
      return;
    }

    const headers = [
      "Name",
      "Programme",
      "Programme Date",
      "Fare Units",
      "Amount Per Person",
      "Total Submission Amount",
      "Submission Time",
    ];
    const rows = participants.map((p) => [
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.programme.replace(/"/g, '""')}"`,
      `"${p.programme_date}"`,
      `"${formatFareUnits(p.fare_units)}"`,
      p.amount_per_person,
      p.total_submission_amount,
      `"${new Date(p.submission_time).toLocaleString()}"`,
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `Registrations-${payment.programme_name.replace(/[^a-zA-Z0-9]/g, "-")}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("CSV export downloaded successfully!");
  };

  const rebuildApprovedParticipants = (nextSubmissions: PaymentSubmission[]): AdminParticipantRecord[] => {
    const nextPeople: AdminParticipantRecord[] = [];
    for (const sub of nextSubmissions) {
      if ((sub.status ?? "APPROVED") !== "APPROVED") continue;
      for (const name of sub.names || []) {
        nextPeople.push({
          name,
          programme: payment.programme_name,
          programme_date: payment.programme_date,
          fare_units: sub.total_people,
          amount_per_person: sub.amount_per_person_snapshot,
          total_submission_amount: sub.total_amount,
          submission_time: sub.created_at,
        });
      }
    }
    return nextPeople;
  };

  const handleReviewSubmission = async (
    submissionId: string,
    decision: "APPROVED" | "DECLINED"
  ) => {
    if (
      decision === "DECLINED" &&
      !confirm("Decline this payment submission? The submitted names will be removed from the public list.")
    ) {
      return;
    }

    setReviewingId(submissionId);
    try {
      const res = await fetch(`/api/admin/payments/${payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: decision === "APPROVED" ? "approve_submission" : "decline_submission",
          submissionId,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || "Failed to update payment status");
        return;
      }

      const nextSubmissions = submissions.map((s) =>
        s.id === submissionId
          ? { ...s, status: decision, reviewed_at: new Date().toISOString() }
          : s
      );
      setSubmissions(nextSubmissions);
      setParticipants(rebuildApprovedParticipants(nextSubmissions));
      toast.success(
        decision === "APPROVED" ? "Payment approved & confirmed!" : "Payment submission declined."
      );
      router.refresh();
    } catch {
      toast.error("Network error updating payment status");
    } finally {
      setReviewingId(null);
    }
  };

  const handleClose = async () => {
    if (!confirm("Are you sure you want to close this payment request? No new registrations will be accepted.")) {
      return;
    }

    setIsProcessing(true);
    try {
      const res = await fetch(`/api/admin/payments/${payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close" }),
      });

      if (!res.ok) {
        toast.error("Failed to close payment request");
        return;
      }

      toast.success("Payment request closed");
      setStatus("CLOSED");
    } catch {
      toast.error("Error closing request");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDelete = async () => {
    if (
      !confirm(
        "WARNING: Are you sure you want to permanently delete this payment request? All participant records will be deleted. This cannot be undone."
      )
    ) {
      return;
    }

    setIsProcessing(true);
    try {
      const res = await fetch(`/api/admin/payments/${payment.id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        toast.error("Failed to delete request");
        return;
      }

      toast.success("Payment request deleted");
      router.push("/admin/payments");
      router.refresh();
    } catch {
      toast.error("Error deleting request");
    } finally {
      setIsProcessing(false);
    }
  };

  const pendingSubmissions = submissions.filter((s) => s.status === "PENDING");
  const approvedSubmissions = submissions.filter((s) => (s.status ?? "APPROVED") === "APPROVED");
  const declinedSubmissions = submissions.filter((s) => s.status === "DECLINED");

  const filteredSubmissions =
    activeTab === "ALL"
      ? submissions
      : submissions.filter((s) => (s.status ?? "APPROVED") === activeTab);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Top Breadcrumb */}
      <div>
        <Link
          href="/admin/payments"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-forest-800 hover:text-forest-950 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Payments Overview
        </Link>
      </div>

      {/* Main Detail Header Card */}
      <div className="bg-white rounded-2xl border border-stone-200/90 p-6 md:p-8 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                  status === "ACTIVE"
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : status === "CLOSED"
                    ? "bg-stone-100 text-stone-600 border border-stone-200"
                    : "bg-amber-50 text-amber-800 border border-amber-200"
                }`}
              >
                {status}
              </span>
              {pendingSubmissions.length > 0 && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                  {pendingSubmissions.length} Pending Review
                </span>
              )}
              <span className="text-xs text-stone-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-stone-400" />
                {payment.programme_date}
              </span>
            </div>

            <h1 className="text-2xl md:text-3xl font-serif font-bold text-stone-900">
              {payment.programme_name}
            </h1>

            {payment.description && (
              <p className="text-stone-600 text-sm max-w-xl leading-relaxed">
                {payment.description}
              </p>
            )}
          </div>

          {/* Rate Card */}
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 text-right shrink-0">
            <span className="text-stone-400 text-xs uppercase block">Amount Per Person</span>
            <span className="text-xl font-serif font-bold text-forest-950">
              ₦{payment.amount_per_person.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Public Sharing & Actions Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-stone-100">
          {/* Public Link Box */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
              Public Payment Link (UUID)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={publicUrl}
                className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono text-stone-700"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyUrl}
                className="shrink-0 text-xs border-forest-200 text-forest-900"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="ml-1">{copiedUrl ? "Copied" : "Copy"}</span>
              </Button>
              <Link href={`/pay/${payment.id}`} target="_blank">
                <Button size="sm" variant="outline" className="shrink-0 text-xs border-forest-200 text-forest-900">
                  <ExternalLink className="w-3.5 h-3.5" />
                </Button>
              </Link>
            </div>
          </div>

          {/* Timestamps */}
          <div className="flex items-center justify-between md:justify-end gap-6 text-xs text-stone-500 pt-3 md:pt-0">
            <div>
              <span className="block text-stone-400">Created:</span>
              <span className="font-medium text-stone-700">{new Date(payment.created_at).toLocaleString()}</span>
            </div>
            <div>
              <span className="block text-stone-400">Expires:</span>
              <span className="font-medium text-stone-700">{new Date(payment.expires_at).toLocaleString()}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Grid: QR Code & Bank Information */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* QR Code Section */}
        <div className="bg-white rounded-2xl border border-stone-200 p-6 text-center space-y-4 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-stone-700 uppercase tracking-wider mb-3">
              <QrCode className="w-4 h-4 text-forest-800" />
              Event Payment QR Code
            </div>

            {qrDataUrl ? (
              <div className="inline-block p-2 bg-stone-50 rounded-xl border border-stone-200 shadow-2xs">
                <Image
                  src={qrDataUrl}
                  alt={`QR code for ${payment.programme_name}`}
                  width={192}
                  height={192}
                  unoptimized
                  className="w-48 h-48 mx-auto"
                />
              </div>
            ) : (
              <div className="w-48 h-48 mx-auto bg-stone-100 rounded-xl flex items-center justify-center text-xs text-stone-400">
                Generating QR...
              </div>
            )}
            <p className="text-[11px] text-stone-500 mt-2">
              Visitors can scan this QR code with their mobile phone camera to open the payment page.
            </p>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadQr}
            className="w-full text-xs text-forest-900 border-forest-200 hover:bg-forest-50"
          >
            <Download className="w-3.5 h-3.5 mr-1" />
            Download QR (PNG)
          </Button>
        </div>

        {/* Bank Details & Controls Section */}
        <div className="md:col-span-2 bg-white rounded-2xl border border-stone-200 p-6 space-y-5 shadow-sm flex flex-col justify-between">
          <div className="space-y-4">
            <h3 className="font-serif font-bold text-stone-900 text-base flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-forest-800" />
              {hasBankDetails ? "Receiving Bank Account Details" : "Payment Method"}
            </h3>

            {hasBankDetails ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-stone-50 p-3 rounded-xl border border-stone-100">
                  <span className="text-stone-400 block text-[10px] uppercase">Bank</span>
                  <span className="font-semibold text-stone-800 text-sm mt-0.5 block">
                    {payment.bank_name || "—"}
                  </span>
                </div>
                <div className="bg-stone-50 p-3 rounded-xl border border-stone-100">
                  <span className="text-stone-400 block text-[10px] uppercase">Account Number</span>
                  <span className="font-mono font-bold text-forest-950 text-sm mt-0.5 block">
                    {payment.account_number || "—"}
                  </span>
                </div>
                <div className="bg-stone-50 p-3 rounded-xl border border-stone-100">
                  <span className="text-stone-400 block text-[10px] uppercase">Account Name</span>
                  <span className="font-medium text-stone-800 text-xs mt-0.5 block">
                    {payment.account_name || "—"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-stone-600 bg-stone-50 p-3.5 rounded-xl border border-stone-100 leading-relaxed">
                Legacy <strong className="text-stone-700">Squad</strong> payment request at{" "}
                <strong className="text-stone-700">₦{payment.amount_per_person.toLocaleString()}</strong> per
                passenger.
              </div>
            )}

            {payment.payment_instructions && (
              <div className="text-xs text-stone-600 bg-stone-50 p-3.5 rounded-xl border border-stone-100 leading-relaxed">
                <strong className="text-stone-700">Instructions:</strong> {payment.payment_instructions}
              </div>
            )}
          </div>

          {/* Admin Management Controls */}
          <div className="pt-4 border-t border-stone-100 flex items-center justify-between">
            {status === "ACTIVE" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isProcessing}
                onClick={handleClose}
                className="text-xs text-amber-800 border-amber-200 hover:bg-amber-50"
              >
                <Ban className="w-3.5 h-3.5 mr-1" />
                Close Registrations
              </Button>
            ) : (
              <span className="text-xs text-stone-500 italic">Submissions closed</span>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isProcessing}
              onClick={handleDelete}
              className="text-xs text-red-600 border-red-200 hover:bg-red-50"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1" />
              Delete Request
            </Button>
          </div>
        </div>
      </div>

      {/* Payment Verification Queue (Pending / Approved / Declined Submissions) */}
      <div className="bg-white rounded-2xl border border-stone-200 p-6 md:p-8 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-stone-100 pb-4">
          <div>
            <h2 className="font-serif font-bold text-stone-900 text-lg flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-600" />
              Payment Submissions & Verification
            </h2>
            <p className="text-stone-500 text-xs mt-0.5">
              Check bank transfers against expected amounts and approve or decline pending submissions.
            </p>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { key: "PENDING", label: `Pending (${pendingSubmissions.length})` },
                { key: "APPROVED", label: `Approved (${approvedSubmissions.length})` },
                { key: "DECLINED", label: `Declined (${declinedSubmissions.length})` },
                { key: "ALL", label: `All (${submissions.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-3 py-1.5 rounded-lg font-medium transition cursor-pointer ${
                  activeTab === tab.key
                    ? "bg-forest-900 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredSubmissions.length === 0 ? (
          <div className="text-center py-8 text-stone-400 text-sm">
            No {activeTab === "ALL" ? "" : activeTab.toLowerCase()} payment submissions found.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredSubmissions.map((sub) => {
              const subStatus = sub.status ?? "APPROVED";
              const isSubPending = subStatus === "PENDING";
              const isSubDeclined = subStatus === "DECLINED";
              const isBusy = reviewingId === sub.id;

              return (
                <div
                  key={sub.id}
                  className={`rounded-xl border p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${
                    isSubPending
                      ? "bg-amber-50/40 border-amber-200"
                      : isSubDeclined
                      ? "bg-red-50/30 border-red-200/70"
                      : "bg-stone-50/60 border-stone-200"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                          isSubPending
                            ? "bg-amber-100 text-amber-900 border border-amber-300"
                            : isSubDeclined
                            ? "bg-red-100 text-red-800 border border-red-200"
                            : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {subStatus}
                      </span>
                      <span className="font-serif font-bold text-base text-stone-900">
                        ₦{Number(sub.total_amount).toLocaleString()}
                      </span>
                      <span className="text-xs text-stone-500">
                        ({formatFareUnits(sub.total_people)}{" "}
                        {sub.total_people === 1 || sub.total_people === 0.5 ? "seat" : "seats"})
                      </span>
                      {sub.reference && (
                        <span className="text-[11px] font-mono text-stone-500 bg-white px-2 py-0.5 rounded border border-stone-200">
                          {sub.reference}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {(sub.names || []).map((name, idx) => (
                        <span
                          key={idx}
                          className="text-xs font-medium text-stone-800 bg-white px-2.5 py-0.5 rounded-md border border-stone-200"
                        >
                          {name}
                        </span>
                      ))}
                    </div>

                    <div className="text-[11px] text-stone-500 flex flex-wrap items-center gap-3">
                      <span>Submitted: {new Date(sub.created_at).toLocaleString()}</span>
                      {sub.payer_email && <span>Email: {sub.payer_email}</span>}
                      {sub.reviewed_at && (
                        <span>Reviewed: {new Date(sub.reviewed_at).toLocaleString()}</span>
                      )}
                    </div>
                  </div>

                  {/* Admin Approve / Decline Controls */}
                  <div className="flex items-center gap-2 shrink-0">
                    {isSubPending ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleReviewSubmission(sub.id, "APPROVED")}
                          className="bg-emerald-800 hover:bg-emerald-700 text-white text-xs cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                          {isBusy ? "Saving..." : "Approve"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleReviewSubmission(sub.id, "DECLINED")}
                          className="text-xs text-red-700 border-red-200 hover:bg-red-50 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5 mr-1" />
                          Decline
                        </Button>
                      </>
                    ) : isSubDeclined ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => handleReviewSubmission(sub.id, "APPROVED")}
                        className="text-xs text-emerald-800 border-emerald-200 hover:bg-emerald-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        Approve Instead
                      </Button>
                    ) : (
                      <span className="text-xs font-medium text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmed Registered Participants Table & CSV Export */}
      <div className="bg-white rounded-2xl border border-stone-200 p-6 md:p-8 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-stone-100 pb-4">
          <div>
            <h2 className="font-serif font-bold text-stone-900 text-lg flex items-center gap-2">
              <Users className="w-5 h-5 text-forest-800" />
              Confirmed Participants ({participants.length})
            </h2>
            <p className="text-stone-500 text-xs mt-0.5">
              Verified and approved names registered through this payment request.
            </p>
          </div>

          <Button
            type="button"
            onClick={handleExportCsv}
            disabled={participants.length === 0}
            className="bg-forest-900 hover:bg-forest-800 text-white text-xs gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Names to CSV
          </Button>
        </div>

        {participants.length === 0 ? (
          <div className="text-center py-12 text-stone-400 text-sm">
            <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
            No confirmed participants recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-stone-50 text-stone-500 uppercase tracking-wider border-b border-stone-200">
                <tr>
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Participant Name</th>
                  <th className="py-3 px-4">Submission Seats</th>
                  <th className="py-3 px-4">Rate Snapshot</th>
                  <th className="py-3 px-4">Submission Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {participants.map((person, idx) => (
                  <tr key={idx} className="hover:bg-stone-50/60 transition">
                    <td className="py-3 px-4 font-mono text-stone-400">{idx + 1}</td>
                    <td className="py-3 px-4 font-semibold text-stone-900">{person.name}</td>
                    <td className="py-3 px-4 text-stone-600">{formatFareUnits(person.fare_units)}</td>
                    <td className="py-3 px-4 text-stone-600">₦{person.amount_per_person.toLocaleString()}</td>
                    <td className="py-3 px-4 text-stone-500">
                      {new Date(person.submission_time).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
