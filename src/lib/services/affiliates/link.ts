import { siteUrl } from "@/lib/site-url";

/**
 * The referral link an affiliate shares, without its scheme:
 * "app.example.com/sign-up?ref=CODE". The app's sign-up page, because the
 * proxy keeps `?ref=` there.
 */
export function affiliateLink(code: string, base: string = siteUrl()): string {
  return `${base.replace(/^https?:\/\//, "")}/sign-up?ref=${encodeURIComponent(code)}`;
}
