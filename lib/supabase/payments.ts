import crypto from "crypto";
import { createClient } from "./server";
import { createPublicClient } from "./client";
import { createServiceClient, SERVICE_KEY_MISSING } from "./admin";
import {
  PaymentRequest,
  PaymentSubmission,
  PublicRegisteredPerson,
  SubmissionApprovalStatus,
  initialPaymentRequests,
  initialSubmissionPeople,
} from "@/data/payments";
import { PaymentRequestFormData } from "@/lib/validation/schemas";
import {
  calculateFareAmount,
  normalizeFareUnits,
  requiredPassengerNamesCount,
} from "@/lib/payments/fare";

export interface AdminParticipantRecord {
  name: string;
  programme: string;
  programme_date: string;
  fare_units: number;
  amount_per_person: number;
  total_submission_amount: number;
  submission_time: string;
}

// Helper to check 24-hour expiration rule
export function computeAuthoritativeStatus(request: {
  status: "ACTIVE" | "CLOSED" | "EXPIRED";
  expires_at: string;
}): "ACTIVE" | "CLOSED" | "EXPIRED" {
  if (request.status === "CLOSED") return "CLOSED";
  const now = new Date().getTime();
  const expiry = new Date(request.expires_at).getTime();
  if (now >= expiry) return "EXPIRED";
  return request.status;
}

export async function getPublicPaymentRequest(id: string): Promise<PaymentRequest | null> {
  try {
    const supabase = createPublicClient();
    if (!supabase) {
      const fallback = initialPaymentRequests.find((r) => r.id === id);
      if (!fallback) return null;
      return {
        ...fallback,
        status: computeAuthoritativeStatus(fallback),
      };
    }

    const { data, error } = await supabase
      .from("payment_requests")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !data) {
      const fallback = initialPaymentRequests.find((r) => r.id === id);
      if (!fallback) return null;
      return {
        ...fallback,
        status: computeAuthoritativeStatus(fallback),
      };
    }

    const request = data as PaymentRequest;
    return {
      ...request,
      amount_per_person: Number(request.amount_per_person) || 0,
      status: computeAuthoritativeStatus(request),
    };
  } catch (err) {
    console.error("Error fetching public payment request:", err);
    const fallback = initialPaymentRequests.find((r) => r.id === id);
    if (!fallback) return null;
    return {
      ...fallback,
      status: computeAuthoritativeStatus(fallback),
    };
  }
}

export async function getPublicRegisteredNames(
  paymentRequestId: string
): Promise<PublicRegisteredPerson[]> {
  try {
    // Use service client on the server so we can read payment_submissions.status
    // without exposing payer_email or submission internals through public anon RLS.
    const supabase = createServiceClient() ?? createPublicClient();
    if (!supabase) {
      return initialSubmissionPeople
        .filter((p) => p.payment_request_id === paymentRequestId && p.status !== "DECLINED")
        .map((p) => ({
          name: p.name,
          status: p.status === "PENDING" ? "PENDING" : "APPROVED",
          created_at: p.created_at,
        }));
    }

    const { data, error } = await supabase
      .from("payment_submission_people")
      .select(`
        name,
        created_at,
        payment_submissions (
          status
        )
      `)
      .eq("payment_request_id", paymentRequestId)
      .order("created_at", { ascending: false });

    if (error) {
      // Graceful fallback if migration-custom-payments.sql hasn't added `status` yet
      const legacy = await supabase
        .from("payment_submission_people")
        .select("name, created_at")
        .eq("payment_request_id", paymentRequestId)
        .order("created_at", { ascending: false });

      if (legacy.error || !legacy.data) {
        return initialSubmissionPeople
          .filter((p) => p.payment_request_id === paymentRequestId && p.status !== "DECLINED")
          .map((p) => ({
            name: p.name,
            status: p.status === "PENDING" ? "PENDING" : "APPROVED",
            created_at: p.created_at,
          }));
      }

      return legacy.data.map((p) => ({
        name: p.name,
        status: "APPROVED" as const,
        created_at: p.created_at,
      }));
    }

    if (!data) return [];

    interface PublicPersonRow {
      name: string;
      created_at: string;
      payment_submissions?: { status?: SubmissionApprovalStatus } | { status?: SubmissionApprovalStatus }[] | null;
    }

    const rows = data as unknown as PublicPersonRow[];
    const result: PublicRegisteredPerson[] = [];

    for (const row of rows) {
      const sub = Array.isArray(row.payment_submissions)
        ? row.payment_submissions[0]
        : row.payment_submissions;
      const status = sub?.status ?? "APPROVED";
      if (status === "DECLINED") continue;
      result.push({
        name: row.name,
        status: status === "PENDING" ? "PENDING" : "APPROVED",
        created_at: row.created_at,
      });
    }

    return result;
  } catch (err) {
    console.error("Error fetching registered names:", err);
    return initialSubmissionPeople
      .filter((p) => p.payment_request_id === paymentRequestId && p.status !== "DECLINED")
      .map((p) => ({
        name: p.name,
        status: p.status === "PENDING" ? "PENDING" : "APPROVED",
        created_at: p.created_at,
      }));
  }
}

function generateManualReference(): string {
  return `TACSFON-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

export async function submitManualPaymentRegistration(input: {
  paymentRequestId: string;
  units: number;
  names: string[];
  email?: string;
}): Promise<{
  success: boolean;
  error?: string;
  reference?: string;
  totalAmount?: number;
  registeredNames?: PublicRegisteredPerson[];
}> {
  const units = normalizeFareUnits(input.units);
  const names = input.names.map((n) => n.trim()).filter((n) => n.length > 0);
  const expectedCount = requiredPassengerNamesCount(units);

  if (names.length !== expectedCount) {
    return {
      success: false,
      error: `Please provide full names for all ${expectedCount} passenger${expectedCount > 1 ? "s" : ""}.`,
    };
  }

  const lowerNames = names.map((n) => n.toLowerCase());
  if (new Set(lowerNames).size !== names.length) {
    return { success: false, error: "Duplicate names within the same submission are not allowed." };
  }

  const request = await getPublicPaymentRequest(input.paymentRequestId);
  if (!request) {
    return { success: false, error: "Payment request not found." };
  }

  const authoritativeStatus = computeAuthoritativeStatus(request);
  if (authoritativeStatus !== "ACTIVE") {
    return {
      success: false,
      error: `This payment request is ${authoritativeStatus.toLowerCase()} and no longer accepts payments.`,
    };
  }

  if (!request.account_number || !request.account_name) {
    return {
      success: false,
      error: "Receiving bank account details are not configured for this payment request.",
    };
  }

  const amountPerPerson = Number(request.amount_per_person) || 0;
  const totalAmount = calculateFareAmount(amountPerPerson, units);
  if (totalAmount <= 0) {
    return { success: false, error: "This payment request has no payable amount." };
  }

  const reference = generateManualReference();
  const payerEmail = input.email?.trim() || null;

  try {
    const supabase = createServiceClient();
    if (!supabase) {
      // Fallback only when Supabase env isn't configured at all
      if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
        const now = new Date().toISOString();
        const subId = `mock-s-${Date.now()}`;
        names.forEach((name, i) => {
          initialSubmissionPeople.unshift({
            id: `mock-p-${Date.now()}-${i}`,
            submission_id: subId,
            payment_request_id: input.paymentRequestId,
            name,
            status: "PENDING",
            created_at: now,
          });
        });
        return {
          success: true,
          reference,
          totalAmount,
          registeredNames: names.map((name) => ({ name, status: "PENDING", created_at: now })),
        };
      }
      return { success: false, error: SERVICE_KEY_MISSING };
    }

    const { data: subData, error: subError } = await supabase
      .from("payment_submissions")
      .insert({
        payment_request_id: input.paymentRequestId,
        total_people: units,
        amount_per_person_snapshot: amountPerPerson,
        total_amount: totalAmount,
        status: "PENDING",
        reference,
        payer_email: payerEmail,
        payment_method: "MANUAL",
      })
      .select("id, created_at")
      .single();

    if (subError || !subData) {
      console.error("Failed to create manual payment submission:", subError);
      return {
        success: false,
        error: "Could not record your payment submission. Please ensure database migrations are applied and try again.",
      };
    }

    const peopleRows = names.map((name) => ({
      submission_id: subData.id,
      payment_request_id: input.paymentRequestId,
      name,
    }));

    const { error: peopleError } = await supabase
      .from("payment_submission_people")
      .insert(peopleRows);

    if (peopleError) {
      console.error("Error inserting submission people:", peopleError);
      // Clean up orphan submission row
      await supabase.from("payment_submissions").delete().eq("id", subData.id);
      return { success: false, error: "Failed to record participant names. Please try again." };
    }

    const createdAt = subData.created_at || new Date().toISOString();
    return {
      success: true,
      reference,
      totalAmount,
      registeredNames: names.map((name) => ({ name, status: "PENDING" as const, created_at: createdAt })),
    };
  } catch (err) {
    console.error("Error in submitManualPaymentRegistration:", err);
    return { success: false, error: "Unexpected error recording your payment. Please try again." };
  }
}

export async function getAdminPaymentRequests(): Promise<PaymentRequest[]> {
  try {
    const supabase = await createClient();
    let { data, error } = await supabase
      .from("payment_requests")
      .select(`
        *,
        payment_submissions (
          id,
          total_people,
          status
        )
      `)
      .order("created_at", { ascending: false });

    // Graceful fallback if migration-custom-payments.sql hasn't added `status` yet
    if (error) {
      const legacy = await supabase
        .from("payment_requests")
        .select(`
          *,
          payment_submissions (
            id,
            total_people
          )
        `)
        .order("created_at", { ascending: false });
      data = legacy.data as typeof data;
      error = legacy.error;
    }

    if (error || !data) {
      return initialPaymentRequests.map((r) => ({
        ...r,
        status: computeAuthoritativeStatus(r),
      }));
    }

    interface SubmissionSummary {
      id: string;
      total_people?: number;
      status?: SubmissionApprovalStatus;
    }

    interface PaymentRequestDbRecord extends PaymentRequest {
      payment_submissions?: SubmissionSummary[];
    }

    return (data as unknown as PaymentRequestDbRecord[]).map((item) => {
      const submissions = item.payment_submissions || [];
      const approved = submissions.filter((s) => (s.status ?? "APPROVED") === "APPROVED");
      const pending = submissions.filter((s) => s.status === "PENDING");
      const totalPeople = approved.reduce(
        (acc: number, curr) => acc + (Number(curr.total_people) || 0),
        0
      );
      const req: PaymentRequest = {
        id: item.id,
        programme_name: item.programme_name,
        programme_date: item.programme_date,
        description: item.description,
        amount_per_person: Number(item.amount_per_person) || 0,
        bank_name: item.bank_name,
        account_name: item.account_name,
        account_number: item.account_number,
        payment_instructions: item.payment_instructions,
        image_url: item.image_url,
        status: computeAuthoritativeStatus(item),
        created_at: item.created_at,
        expires_at: item.expires_at,
        closed_at: item.closed_at,
        submissions_count: approved.length,
        total_people_count: Math.round(totalPeople * 10) / 10,
        pending_count: pending.length,
      };
      return req;
    });
  } catch (err) {
    console.error("Error getting admin payment requests:", err);
    return initialPaymentRequests.map((r) => ({
      ...r,
      status: computeAuthoritativeStatus(r),
    }));
  }
}

export async function getAdminPaymentRequestById(id: string): Promise<{
  request: PaymentRequest | null;
  submissions: PaymentSubmission[];
  people: AdminParticipantRecord[];
}> {
  try {
    const supabase = await createClient();
    const { data: reqData, error: reqError } = await supabase
      .from("payment_requests")
      .select("*")
      .eq("id", id)
      .single();

    if (reqError || !reqData) {
      const fallback = initialPaymentRequests.find((r) => r.id === id);
      if (!fallback) return { request: null, submissions: [], people: [] };

      const fallbackPeople = initialSubmissionPeople
        .filter((p) => p.payment_request_id === id && p.status !== "DECLINED")
        .map((p) => ({
          name: p.name,
          programme: fallback.programme_name,
          programme_date: fallback.programme_date,
          fare_units: 1,
          amount_per_person: fallback.amount_per_person,
          total_submission_amount: fallback.amount_per_person,
          submission_time: p.created_at,
        }));

      return {
        request: {
          ...fallback,
          status: computeAuthoritativeStatus(fallback),
          total_people_count: fallbackPeople.length,
          pending_count: 0,
        },
        submissions: [],
        people: fallbackPeople,
      };
    }

    const request: PaymentRequest = {
      ...reqData,
      amount_per_person: Number(reqData.amount_per_person) || 0,
      status: computeAuthoritativeStatus(reqData),
    };

    const { data: submissionsData, error: subsError } = await supabase
      .from("payment_submissions")
      .select(`
        id,
        payment_request_id,
        total_people,
        amount_per_person_snapshot,
        total_amount,
        status,
        reference,
        payer_email,
        payment_method,
        reviewed_at,
        review_note,
        created_at,
        completed_at,
        payment_submission_people (
          id,
          name,
          created_at
        )
      `)
      .eq("payment_request_id", id)
      .order("created_at", { ascending: false });

    interface SubmissionRow {
      id: string;
      payment_request_id: string;
      total_people: number;
      amount_per_person_snapshot: number;
      total_amount: number;
      status?: SubmissionApprovalStatus;
      reference?: string | null;
      payer_email?: string | null;
      payment_method?: string;
      reviewed_at?: string | null;
      review_note?: string | null;
      created_at: string;
      completed_at: string;
      payment_submission_people?: { id: string; name: string; created_at: string }[];
    }

    let rows: SubmissionRow[] = [];

    if (subsError) {
      // Pre-migration fallback without new columns
      const legacy = await supabase
        .from("payment_submissions")
        .select(`
          id,
          payment_request_id,
          total_people,
          amount_per_person_snapshot,
          total_amount,
          created_at,
          completed_at,
          payment_submission_people (
            id,
            name,
            created_at
          )
        `)
        .eq("payment_request_id", id)
        .order("created_at", { ascending: false });
      rows = (legacy.data as unknown as SubmissionRow[]) || [];
    } else {
      rows = (submissionsData as unknown as SubmissionRow[]) || [];
    }

    const submissions: PaymentSubmission[] = rows.map((s) => ({
      id: s.id,
      payment_request_id: s.payment_request_id,
      total_people: Number(s.total_people) || 1,
      amount_per_person_snapshot: Number(s.amount_per_person_snapshot) || request.amount_per_person,
      total_amount: Number(s.total_amount) || 0,
      status: s.status ?? "APPROVED",
      reference: s.reference ?? null,
      payer_email: s.payer_email ?? null,
      payment_method: s.payment_method ?? "MANUAL",
      reviewed_at: s.reviewed_at ?? null,
      review_note: s.review_note ?? null,
      names: (s.payment_submission_people || []).map((p) => p.name),
      created_at: s.created_at,
      completed_at: s.completed_at,
    }));

    const approvedSubmissions = submissions.filter((s) => (s.status ?? "APPROVED") === "APPROVED");
    const pendingCount = submissions.filter((s) => s.status === "PENDING").length;

    const people: AdminParticipantRecord[] = [];
    for (const sub of approvedSubmissions) {
      for (const name of sub.names || []) {
        people.push({
          name,
          programme: request.programme_name,
          programme_date: request.programme_date,
          fare_units: sub.total_people,
          amount_per_person: sub.amount_per_person_snapshot,
          total_submission_amount: sub.total_amount,
          submission_time: sub.created_at,
        });
      }
    }

    return {
      request: {
        ...request,
        total_people_count: people.length,
        pending_count: pendingCount,
      },
      submissions,
      people,
    };
  } catch (err) {
    console.error("Error fetching request details:", err);
    const fallback = initialPaymentRequests.find((r) => r.id === id);
    if (!fallback) return { request: null, submissions: [], people: [] };
    return {
      request: {
        ...fallback,
        status: computeAuthoritativeStatus(fallback),
      },
      submissions: [],
      people: [],
    };
  }
}

export async function reviewPaymentSubmission(
  paymentRequestId: string,
  submissionId: string,
  decision: "APPROVED" | "DECLINED",
  reviewNote?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("payment_submissions")
      .update({
        status: decision,
        reviewed_at: new Date().toISOString(),
        review_note: reviewNote?.trim() || null,
      })
      .eq("id", submissionId)
      .eq("payment_request_id", paymentRequestId)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Error reviewing payment submission:", error);
      return {
        success: false,
        error: "Could not update submission status. Ensure the custom payments SQL migration is applied.",
      };
    }

    if (!data) {
      return { success: false, error: "Submission not found for this payment request." };
    }

    return { success: true };
  } catch (err) {
    console.error("Error in reviewPaymentSubmission:", err);
    return { success: false, error: "Unexpected error updating submission status." };
  }
}

export async function createPaymentRequest(formData: PaymentRequestFormData): Promise<PaymentRequest | null> {
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("payment_requests")
      .insert({
        programme_name: formData.programme_name,
        programme_date: formData.programme_date,
        description: formData.description || null,
        amount_per_person: formData.amount_per_person,
        bank_name: formData.bank_name,
        account_name: formData.account_name,
        account_number: formData.account_number,
        payment_instructions: formData.payment_instructions || null,
        image_url: formData.image_url || null,
        status: "ACTIVE",
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error || !data) {
      console.warn("Supabase create failed, adding to mock store:", error);
      const newReq: PaymentRequest = {
        id: `mock-${Date.now()}`,
        ...formData,
        description: formData.description || null,
        payment_instructions: formData.payment_instructions || null,
        image_url: formData.image_url || null,
        status: "ACTIVE",
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
        closed_at: null,
        submissions_count: 0,
        total_people_count: 0,
        pending_count: 0,
      };
      initialPaymentRequests.unshift(newReq);
      return newReq;
    }

    return data as PaymentRequest;
  } catch (err) {
    console.error("Error creating payment request:", err);
    const newReq: PaymentRequest = {
      id: `mock-${Date.now()}`,
      ...formData,
      description: formData.description || null,
      payment_instructions: formData.payment_instructions || null,
      image_url: formData.image_url || null,
      status: "ACTIVE",
      created_at: new Date().toISOString(),
      expires_at: expiresAt,
      closed_at: null,
      submissions_count: 0,
      total_people_count: 0,
      pending_count: 0,
    };
    initialPaymentRequests.unshift(newReq);
    return newReq;
  }
}

export async function closePaymentRequest(id: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from("payment_requests")
      .update({
        status: "CLOSED",
        closed_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) {
      const req = initialPaymentRequests.find((r) => r.id === id);
      if (req) {
        req.status = "CLOSED";
        req.closed_at = new Date().toISOString();
      }
    }
    return true;
  } catch (err) {
    console.error("Error closing payment request:", err);
    const req = initialPaymentRequests.find((r) => r.id === id);
    if (req) {
      req.status = "CLOSED";
      req.closed_at = new Date().toISOString();
    }
    return true;
  }
}

export async function deletePaymentRequest(id: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.from("payment_requests").delete().eq("id", id);
    if (error) {
      const idx = initialPaymentRequests.findIndex((r) => r.id === id);
      if (idx !== -1) initialPaymentRequests.splice(idx, 1);
    }
    return true;
  } catch (err) {
    console.error("Error deleting payment request:", err);
    const idx = initialPaymentRequests.findIndex((r) => r.id === id);
    if (idx !== -1) initialPaymentRequests.splice(idx, 1);
    return true;
  }
}
