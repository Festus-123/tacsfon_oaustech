import { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, AlertCircle } from "lucide-react";
import { getPublicPaymentRequest } from "@/lib/supabase/payments";
import { CheckoutView } from "@/components/payments/checkout-view";

interface PageProps {
  params: Promise<{ paymentId: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { paymentId } = await params;
  const payment = await getPublicPaymentRequest(paymentId);

  if (!payment) {
    return {
      title: "Checkout Unavailable | TACSFON OAUSTECH",
    };
  }

  return {
    title: `Checkout — ${payment.programme_name} | TACSFON OAUSTECH`,
    robots: { index: false, follow: false },
  };
}

export default async function PaymentCheckoutPage({ params }: PageProps) {
  const { paymentId } = await params;
  const payment = await getPublicPaymentRequest(paymentId);

  if (!payment || payment.status !== "ACTIVE" || !payment.account_number || !payment.account_name) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4 py-16 bg-stone-50/60">
        <div className="max-w-md w-full bg-white rounded-2xl border border-stone-200 p-8 text-center space-y-5 shadow-sm">
          <div className="w-14 h-14 rounded-full bg-amber-50 text-amber-800 flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-stone-900">
            Checkout Unavailable
          </h1>
          <p className="text-stone-600 text-sm leading-relaxed">
            {!payment
              ? "This payment request could not be found."
              : payment.status !== "ACTIVE"
              ? "This payment request is closed or has expired and can no longer accept payments."
              : "Receiving bank account details are not configured for this payment request."}
          </p>
          <div className="pt-2">
            <Link
              href={payment ? `/pay/${payment.id}` : "/"}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-medium transition"
            >
              <ArrowLeft className="w-4 h-4" />
              {payment ? "Back to Payment Page" : "Return to Homepage"}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-50/60 py-10 md:py-16 px-4">
      <CheckoutView payment={payment} />
    </div>
  );
}
