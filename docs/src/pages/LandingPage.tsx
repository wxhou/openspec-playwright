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
        </main>
        <Footer easterEgg />
      </StandardsProvider>
    </LanguageProvider>
  );
}
