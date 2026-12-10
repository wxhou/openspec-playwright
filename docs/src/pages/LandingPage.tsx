import { useEffect } from "react";
import { LanguageProvider } from "../site/language";
import { StandardsProvider } from "../site/standards";
import { Nav } from "../components/Nav";
import { Hero } from "../components/Hero";
import { HowItWorks } from "../components/HowItWorks";
import { Quickstart } from "../components/Quickstart";
import { StandardsPreview } from "../components/StandardsPreview";
import { Footer } from "../components/Footer";

function useRevealOnScroll() {
  useEffect(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(".reveal"));
    if (!("IntersectionObserver" in window)) {
      for (const element of elements) element.classList.add("in-view");
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.05 },
    );
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, []);
}

function Closing() {
  return (
    <div className="closing reveal">
      <a href="#quickstart" className="btn btn-primary">
        <span className="quickstart-zh">快速开始</span>
        <span className="quickstart-en">Quick Start</span>
      </a>
      <a
        href="https://github.com/wxhou/openspec-playwright"
        target="_blank"
        rel="noreferrer"
        className="btn btn-secondary"
      >
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          width="16"
          height="16"
          aria-hidden="true"
        >
          <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2.02c-3.2.69-3.87-1.54-3.87-1.54-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.68 1.24 3.34.95.1-.74.4-1.24.72-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.18-3.08-.12-.29-.51-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.62 1.59.23 2.77.11 3.06.74.8 1.18 1.82 1.18 3.08 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.05.78 2.13v3.16c0 .31.21.67.8.56C20.21 21.38 23.5 17.07 23.5 12 23.5 5.65 18.35.5 12 .5z" />
        </svg>
        GitHub
      </a>
    </div>
  );
}

export function LandingPage() {
  useRevealOnScroll();
  return (
    <LanguageProvider page="landing">
      <StandardsProvider>
        <Nav page="landing" />
        <main>
          <Hero />
          <HowItWorks />
          <Quickstart />
          <StandardsPreview />
          <Closing />
        </main>
        <Footer easterEgg />
      </StandardsProvider>
    </LanguageProvider>
  );
}
