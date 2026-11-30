import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit/rate-limiter";
import { manualPaymentSubmissionSchema } from "@/lib/validation/schemas";
import { submitManualPaymentRegistration } from "@/lib/supabase/payments";

export async function POST(request: NextRequest) {
  try {
    const forwardedFor = request.headers.get("x-forwarded-for");
    const ip = forwardedFor ? forwardedFor.split(",")[0].trim() : "manual-pay-client";
    const rateCheck = checkRateLimit(`manual-pay-${ip}`, 12, 10 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: `Too many attempts. Please wait ${rateCheck.resetInSeconds} seconds and try again.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = manualPaymentSubmissionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payment submission details" },
        { status: 400 }
      );
    }

    const result = await submitManualPaymentRegistration({
      paymentRequestId: parsed.data.payment_request_id,
      units: parsed.data.units,
      names: parsed.data.names,
      email: parsed.data.email || "",
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Could not record your payment submission." },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        status: "PENDING",
        reference: result.reference,
        totalAmount: result.totalAmount,
        registeredNames: result.registeredNames ?? [],
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("Manual payment submit error:", err);
    return NextResponse.json(
      { error: "An unexpected error occurred while recording your payment. Please try again." },
      { status: 500 }
    );
  }
}
