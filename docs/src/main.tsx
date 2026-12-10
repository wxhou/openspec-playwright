import { createRoot, hydrateRoot } from "react-dom/client";
import { LandingPage } from "./pages/LandingPage";
import { FeedbackPage } from "./pages/FeedbackPage";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("docs: #root element missing");

const element =
  root.dataset.page === "feedback" ? <FeedbackPage /> : <LandingPage />;

if (root.hasChildNodes()) {
  hydrateRoot(root, element);
} else {
  createRoot(root).render(element);
}
