/**
 * Client-side persistence helpers for the custom checkout route (/pay/[paymentId]/checkout).
 * Keeps passenger details and account-copy timestamp intact if a mobile browser
 * reloads or discards the tab while the user switches to their banking app.
 */

export interface CheckoutDraft {
  paymentId: string;
  units: number;
  names: string[];
  email: string;
  copiedAt: number | null;
  createdAt: number;
}

export interface SubmittedBannerData {
  reference: string;
  totalAmount: number;
  names: string[];
}

const DRAFT_EVENT = "tacsfon-checkout-storage";

function getDraftKey(paymentId: string): string {
  return `tacsfon_checkout_draft_${paymentId}`;
}

function getSubmittedKey(paymentId: string): string {
  return `tacsfon_last_submitted_${paymentId}`;
}

function notifyStorageChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(DRAFT_EVENT));
  }
}

export function subscribeCheckoutStorage(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(DRAFT_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(DRAFT_EVENT, callback);
  };
}

export function readCheckoutDraftRaw(paymentId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return (
      window.localStorage.getItem(getDraftKey(paymentId)) ??
      window.sessionStorage.getItem(getDraftKey(paymentId))
    );
  } catch {
    return null;
  }
}

export function parseCheckoutDraft(raw: string | null): CheckoutDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CheckoutDraft>;
    if (
      typeof parsed.paymentId !== "string" ||
      typeof parsed.units !== "number" ||
      !Array.isArray(parsed.names)
    ) {
      return null;
    }
    return {
      paymentId: parsed.paymentId,
      units: parsed.units,
      names: parsed.names.filter((n): n is string => typeof n === "string"),
      email: typeof parsed.email === "string" ? parsed.email : "",
      copiedAt: typeof parsed.copiedAt === "number" ? parsed.copiedAt : null,
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCheckoutDraft(draft: CheckoutDraft): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(draft);
  try {
    window.localStorage.setItem(getDraftKey(draft.paymentId), serialized);
  } catch {
    /* ignore quota/private mode errors */
  }
  try {
    window.sessionStorage.setItem(getDraftKey(draft.paymentId), serialized);
  } catch {
    /* ignore */
  }
  notifyStorageChange();
}

export function markCheckoutAccountCopied(paymentId: string): number {
  const existing = parseCheckoutDraft(readCheckoutDraftRaw(paymentId));
  const copiedAt = existing?.copiedAt ?? Date.now();
  if (existing && existing.copiedAt === null) {
    saveCheckoutDraft({ ...existing, copiedAt });
  }
  return copiedAt;
}

export function clearCheckoutDraft(paymentId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(getDraftKey(paymentId));
  } catch {
    /* ignore */
  }
  try {
    window.sessionStorage.removeItem(getDraftKey(paymentId));
  } catch {
    /* ignore */
  }
  notifyStorageChange();
}

export function saveLastSubmitted(paymentId: string, data: SubmittedBannerData): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(data);
  try {
    window.sessionStorage.setItem(getSubmittedKey(paymentId), serialized);
  } catch {
    /* ignore */
  }
  notifyStorageChange();
}

export function readLastSubmittedRaw(paymentId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(getSubmittedKey(paymentId));
  } catch {
    return null;
  }
}

export function parseLastSubmitted(raw: string | null): SubmittedBannerData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SubmittedBannerData>;
    if (typeof parsed.reference !== "string" || !Array.isArray(parsed.names)) {
      return null;
    }
    return {
      reference: parsed.reference,
      totalAmount: typeof parsed.totalAmount === "number" ? parsed.totalAmount : 0,
      names: parsed.names.filter((n): n is string => typeof n === "string"),
    };
  } catch {
    return null;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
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
