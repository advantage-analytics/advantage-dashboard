/**
 * Ask `/api/billing/cancel` to end the plan at the end of what has been paid
 * for, or (`keep`) to take that back. Browser only.
 */
export type PlanEndingAnswer = { ok: true } | { ok: false; message: string };

export async function requestPlanEnding(
  keep: boolean,
): Promise<PlanEndingAnswer> {
  const failed = keep
    ? "The plan couldn't be kept."
    : "The plan couldn't be canceled.";
  try {
    const response = await fetch("/api/billing/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(keep ? { keep: true } : {}),
    });
    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    return {
      ok: false,
      message: body?.error ?? `${failed} Try again in a moment.`,
    };
  } catch {
    return {
      ok: false,
      message: `${failed} Check your connection and try again.`,
    };
  }
}
