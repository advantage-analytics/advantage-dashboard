/**
 * posthog-js in the Admin › Teams browser bundles: records what reached error
 * tracking on `window.capturedExceptions`, and each product event on
 * `window.capturedEvents`, so a spec can assert them.
 */
declare global {
  interface Window {
    capturedExceptions?: { message: string; digest: unknown }[];
    capturedEvents?: { event: string; properties: unknown }[];
  }
}

const posthog = {
  capture(event: string, properties?: unknown) {
    (window.capturedEvents ??= []).push({ event, properties });
  },
  captureException(error: Error, properties?: { digest?: unknown }) {
    (window.capturedExceptions ??= []).push({
      message: error.message,
      digest: properties?.digest,
    });
  },
};

export default posthog;
