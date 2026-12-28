import { createRoot } from "react-dom/client";
import { PageNotFoundBody } from "@/components/not-found/page-not-found-body";

createRoot(document.getElementById("root")!).render(<PageNotFoundBody />);

document.documentElement.dataset.hydrated = "true";
