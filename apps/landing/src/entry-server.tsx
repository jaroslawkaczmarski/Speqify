import { renderToString } from "react-dom/server";
import { App } from "./App";
import { FAQ } from "./faq";

/** Render the landing to static HTML at build time (see prerender.mjs).
 *  The client then hydrates the same tree in main.tsx. */
export function render(): string {
  return renderToString(<App />);
}

/** FAQPage structured data for the visible FAQ, built from the same entries
 *  so the questions and answers match the page word for word. */
export function faqJsonLd(): string {
  const data = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": "https://speqify.app/#faq",
    mainEntity: FAQ.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
  // Escape "<" so no answer text can close the <script> element early.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
