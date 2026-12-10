import { renderToString } from "react-dom/server";
import { LandingPage } from "./pages/LandingPage";
import { FeedbackPage } from "./pages/FeedbackPage";

export function renderLanding(): string {
  return renderToString(<LandingPage />);
}

export function renderSuggestions(): string {
  return renderToString(<FeedbackPage />);
}
