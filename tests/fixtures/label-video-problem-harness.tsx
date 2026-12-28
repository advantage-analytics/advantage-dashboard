import { createRoot } from "react-dom/client";

import { LabelVideoPlayer } from "@/components/admin/labels/label-video";

/**
 * The labelling console's video alone, for
 * `label-video-problem-analytics.spec.ts`. `?src=` is the URL handed to the
 * element (default: an HTML page, which every browser refuses as video); the
 * spec holds a stalled one open with `page.route`.
 */
const params = new URLSearchParams(window.location.search);

createRoot(document.getElementById("root")!).render(
  <main className="w-[720px] p-6">
    <LabelVideoPlayer
      video={{
        url: params.get("src") ?? "/not-a-video.mp4",
        startTimeSeconds: 0,
      }}
      points={[]}
    />
  </main>,
);
