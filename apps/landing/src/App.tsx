import { useEffect, useState, type CSSProperties } from "react";
import { Icons, SpeqifyWordmark, Trackers } from "@speqify/ui";

/** Reactive media query. Inline styles can't use CSS @media, so structural
 *  breakpoints (grid columns, stacking, nav collapse) are driven
 *  from JS; fluid sizing (font sizes, paddings) uses CSS clamp() in-place. */
function useMediaQuery(query: string): boolean {
  // Start from a fixed default so the prerendered HTML and the first client
  // render agree (no hydration mismatch); the real value is read in useEffect.
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

const MOBILE = "(max-width: 640px)";
const TABLET = "(max-width: 1024px)";

const navLinkS: CSSProperties = {
  fontSize: 16,
  color: "var(--sp-text-2)",
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
};

const GITHUB_URL = "https://github.com/jaroslawkaczmarski/Speqify";
const RELEASES_URL = `${GITHUB_URL}/releases/latest`;
/** Stable asset names published by .github/workflows/release.yml. */
const downloadUrl = (asset: string) => `${GITHUB_URL}/releases/latest/download/${asset}`;
const CHROME_STORE_URL = "https://chromewebstore.google.com/detail/speqify/gcjngkjjehgkdnlnmmanmbghggplfcop";
const INSTALL_HREF = "#install";
const noUnderline: CSSProperties = { textDecoration: "none" };

const NAV_LINKS = [
  { label: "Product", href: "#features" },
  { label: "Integrations", href: "#integrations" },
  { label: "Your AI", href: "#ai" },
  { label: "Open source", href: "#open-source" },
  { label: "FAQ", href: "#faq" },
];

export function App() {
  return (
    <div
      className="sp"
      style={{ width: "100%", minHeight: "100%", background: "var(--sp-bg)", color: "var(--sp-text)" }}
    >
      <a href="#main" className="sp-skip">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <Hero />
        <OpenSourceBand />
        <CrossBrowserSection />
        <Features />
        <Demo />
        <Integrations />
        <HowItWorks />
        <AiChoices />
        <Install />
        <OpenSource />
        <Faq />
        <Cta />
      </main>
      <Footer />
    </div>
  );
}

function Nav() {
  const isMobile = useMediaQuery(MOBILE);
  return (
    <nav
      style={{
        display: "flex",
        alignItems: "center",
        gap: isMobile ? 14 : 29,
        padding: isMobile ? "16px 20px" : "22px 67px",
        borderBottom: "1px solid var(--sp-border)",
        background: "rgba(250,250,249,0.85)",
        backdropFilter: "blur(8px)",
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      <SpeqifyWordmark height={29} />
      <div style={{ flex: 1 }} />
      {!isMobile &&
        NAV_LINKS.map((l) => (
          <a key={l.label} href={l.href} style={navLinkS}>
            {l.label}
          </a>
        ))}
      {!isMobile && (
        <>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            style={{ ...navLinkS, display: "inline-flex", alignItems: "center", gap: 7 }}
          >
            <Trackers.GitHub size={18} /> GitHub
          </a>
          <div style={{ width: 1, height: 22, background: "var(--sp-border)" }} />
        </>
      )}
      <a href={INSTALL_HREF} className="sp-btn sp-btn-primary sp-btn-sm" style={noUnderline}>
        Install — free <Icons.ChevronR size={14} />
      </a>
    </nav>
  );
}

function Hero() {
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section style={{ position: "relative", padding: "clamp(72px, 9vw, 106px) clamp(20px, 5vw, 67px) clamp(56px, 7vw, 77px)", textAlign: "center", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: "radial-gradient(circle, rgba(28,25,23,0.05) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
          maskImage: "radial-gradient(ellipse 70% 60% at 50% 30%, black 30%, transparent 80%)",
          WebkitMaskImage: "radial-gradient(ellipse 70% 60% at 50% 30%, black 30%, transparent 80%)",
          pointerEvents: "none",
        }}
      />
      <div style={{ position: "relative", maxWidth: 1104, margin: "0 auto" }}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexWrap: "wrap",
            gap: 10,
            padding: "7px 14px",
            maxWidth: "100%",
            background: "var(--sp-indigo-50)",
            border: "1px solid var(--sp-indigo-100)",
            borderRadius: 1199,
            fontSize: "clamp(12px, 3vw, 14px)",
            fontWeight: 600,
            color: "var(--sp-indigo-700)",
          }}
        >
          <Icons.Lock size={14} />
          Open source · No account required · On-device AI
        </div>
        <h1 style={{ fontSize: "clamp(38px, 8.5vw, 77px)", lineHeight: 1.04, fontWeight: 650, letterSpacing: "-0.025em", margin: "24px auto 19px", maxWidth: 1008 }}>
          Talk to your tracker.
          <br />
          <span style={{ color: "var(--sp-indigo-600)" }}>Speqify writes the ticket.</span>
        </h1>
        <p style={{ fontSize: "clamp(16px, 2.4vw, 22px)", color: "var(--sp-text-2)", maxWidth: 744, margin: "0 auto", lineHeight: 1.5 }}>
          A cross-browser side panel that records the page while you talk it through, then turns it into a
          structured issue in Jira, GitHub, Linear, or GitLab — with the console errors, failed requests, and steps
          you took attached. No sign-up, no servers.
        </p>
        <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center", gap: 12, justifyContent: "center", marginTop: 34 }}>
          <a href={INSTALL_HREF} className="sp-btn sp-btn-primary sp-btn-lg" style={{ ...noUnderline, justifyContent: "center" }}>
            Install — it's free <Icons.Arrow size={17} />
          </a>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="sp-btn sp-btn-secondary sp-btn-lg" style={{ ...noUnderline, justifyContent: "center" }}>
            <Trackers.GitHub size={17} /> View source on GitHub
          </a>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 22, marginTop: 22, fontSize: 14, color: "var(--sp-text-3)", flexWrap: "wrap" }}>
          {["Chrome · Edge · Brave · Arc · Opera · Firefox", "Free & open source (MIT)", "No telemetry"].map((t) => (
            <span key={t} style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <Icons.Check size={14} stroke={2.4} style={{ color: "var(--sp-success)" }} /> {t}
            </span>
          ))}
        </div>
      </div>

      {/* real screenshot of the extension (store kit: apps/extension/store/screenshots) */}
      <div
        style={{
          position: "relative",
          marginTop: isMobile ? 40 : 67,
          width: "100%",
          maxWidth: 1280,
          marginLeft: "auto",
          marginRight: "auto",
          borderRadius: isMobile ? 12 : 24,
          background: "#fff",
          boxShadow: "0 32px 80px rgba(28,25,23,0.16), 0 4px 16px rgba(28,25,23,0.08)",
          border: "1px solid var(--sp-border-2)",
          overflow: "hidden",
        }}
      >
        <img
          src="/screenshots/review.webp"
          width={1280}
          height={800}
          alt="Speqify's side panel next to a web page, showing an issue it drafted from a narrated recording, ready to create in Jira."
          style={{ display: "block", width: "100%", height: "auto" }}
        />
      </div>
    </section>
  );
}

const OSS_SIGNALS = [
  "Free forever",
  "MIT licensed",
  "No accounts",
  "No telemetry",
  "Self-hostable AI",
  "BYO API keys",
];

function OpenSourceBand() {
  return (
    <section style={{ padding: "clamp(36px, 6vw, 48px) clamp(20px, 5vw, 67px) 29px", textAlign: "center" }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-text-3)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
        Open source · built in the open
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14, marginTop: 24, flexWrap: "wrap" }}>
        {OSS_SIGNALS.map((n) => (
          <span
            key={n}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 16px",
              borderRadius: 1199,
              border: "1px solid var(--sp-border)",
              background: "var(--sp-surface)",
              fontSize: 16,
              fontWeight: 600,
              color: "var(--sp-text-2)",
            }}
          >
            <Icons.Check size={14} stroke={2.4} style={{ color: "var(--sp-success)" }} /> {n}
          </span>
        ))}
      </div>
    </section>
  );
}

const BROWSERS = [
  { name: "Chrome", c: "#4285F4" },
  { name: "Firefox", c: "#FF7139" },  { name: "Edge", c: "#0F8BE9" },
  { name: "Brave", c: "#FB542B" },
  { name: "Arc", c: "#FB5C5C" },
  { name: "Opera", c: "#FF1B2D" },
];

function CrossBrowserStrip() {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 17, flexWrap: "wrap" }}>
      {BROWSERS.map((b) => (
        <span
          key={b.name}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 19px",
            borderRadius: 1199,
            border: "1px solid var(--sp-border)",
            background: "var(--sp-surface)",
            fontSize: 16,
            fontWeight: 600,
            color: "var(--sp-text-2)",
          }}
        >
          <span style={{ width: 12, height: 12, borderRadius: 1199, background: b.c }} />
          {b.name}
        </span>
      ))}
    </div>
  );
}

function CrossBrowserSection() {
  return (
    <section style={{ padding: "14px clamp(20px, 5vw, 67px) clamp(48px, 7vw, 72px)", textAlign: "center" }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-text-3)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 17 }}>
        Available on every major browser
      </div>
      <CrossBrowserStrip />
    </section>
  );
}

const FEATURES = [
  { icon: <Icons.Crosshair size={24} />, title: "Tab, area, or element", body: "Record the whole tab, a region you drag, or a single element, or take a screenshot. Speqify attaches it with the URL, viewport, and DOM path — no manual snipping." },
  { icon: <Icons.Mic size={24} />, title: "Voice notes, transcribed", body: "Talk through it like you would in standup. Speqify transcribes it on-device with Whisper — or with your own endpoint — in dozens of languages." },
  { icon: <Icons.Sparkles size={24} />, title: "AI-drafted structure", body: "Title, description, type, and labels — all auto-filled. Always editable before send." },
  { icon: <Icons.Bug size={24} />, title: "Page context attached", body: "Console errors, failed requests, and the steps you took — clicks, typing, page changes — go into the issue, so whoever picks it up can reproduce it." },
  { icon: <Icons.EyeOff size={24} />, title: "Blur personal data", body: "Turn it on and form fields, emails, and phone numbers are blurred on the page while you capture, and hidden in the recorded steps. Best-effort, so check before you send." },
  { icon: <Icons.Terminal size={24} />, title: "Hand it to a coding agent", body: "Copy the issue and its page context as a ready-made prompt, then paste it into the coding agent you already use." },
  { icon: <Icons.Layers size={24} />, title: "One tool, every tracker", body: "Route the issue to Jira, GitHub, Linear, or GitLab. One sidebar, every backlog." },
  { icon: <Icons.Globe size={24} />, title: "Auto-translate", body: "Record in Polish, French, or German. Speqify ships the final ticket in your working language so nothing gets lost." },
  { icon: <Icons.Bolt size={24} />, title: "One-keystroke flow", body: "⌥ S to capture, talk, stop. Speqify ships the issue while you're moving to the next problem." },
];

function Features() {
  const isTablet = useMediaQuery(TABLET);
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section id="features" style={{ padding: "clamp(56px, 8vw, 72px) clamp(20px, 5vw, 67px) clamp(64px, 9vw, 96px)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 58px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>Features</div>
        <h2 style={{ fontSize: "clamp(30px, 5vw, 48px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>
          The fastest path from “this is broken” to a real ticket
        </h2>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : isTablet ? "repeat(2, 1fr)" : "repeat(3, 1fr)", gap: 19, maxWidth: 1368, margin: "0 auto" }}>
        {FEATURES.map((f) => (
          <div key={f.title} className="sp-card" style={{ padding: 26 }}>
            <div style={{ width: 43, height: 43, borderRadius: 11, background: "var(--sp-indigo-50)", color: "var(--sp-indigo-700)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 17 }}>
              {f.icon}
            </div>
            <div style={{ fontSize: 19, fontWeight: 600, marginBottom: 7 }}>{f.title}</div>
            <div style={{ fontSize: 16, color: "var(--sp-text-3)", lineHeight: 1.55 }}>{f.body}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Demo() {
  const isTablet = useMediaQuery(TABLET);
  return (
    <section style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)", background: "#1C1917", color: "#FAFAF9" }}>
      <div style={{ maxWidth: 1368, margin: "0 auto", display: "grid", gridTemplateColumns: isTablet ? "1fr" : "0.8fr 1.2fr", gap: isTablet ? 40 : 67, alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: "#A5B4FC", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 14 }}>While you record</div>
          <h2 style={{ fontSize: "clamp(30px, 5vw, 48px)", fontWeight: 650, letterSpacing: "-0.02em", lineHeight: 1.1, margin: "0 0 19px" }}>
            Show the bug.
            <br />
            Say what's wrong.
          </h2>
          <p style={{ fontSize: 19, lineHeight: 1.55, color: "rgba(250,250,249,0.7)", margin: 0 }}>
            Record the tab and talk it through. With “Blur personal data” on, customer details on the page stay blurred
            in the recording. When you stop, Speqify transcribes your voice and drafts the issue, with the console
            errors, failed requests, and steps you took attached.
          </p>
          <div style={{ display: "flex", gap: 12, marginTop: 29 }}>
            <a href={INSTALL_HREF} className="sp-btn sp-btn-lg" style={{ background: "#fff", color: "#1C1917", textDecoration: "none" }}>
              Install — it's free
            </a>
          </div>
        </div>
        <img
          src="/screenshots/recording.webp"
          width={1280}
          height={800}
          loading="lazy"
          alt="Speqify recording a web page with the voice-over on; the customer's name, email, and phone number are blurred."
          style={{ display: "block", width: "100%", height: "auto", borderRadius: 19, boxShadow: "0 30px 80px rgba(0,0,0,0.4)" }}
        />
      </div>
    </section>
  );
}

const INTEGRATIONS = [
  { name: "Jira", logo: "Jira", detail: "Jira Cloud" },
  { name: "GitHub Issues", logo: "GitHub", detail: "Public & private repos" },
  { name: "Linear", logo: "Linear", detail: "Workspace API" },
  { name: "GitLab Issues", logo: "GitLab", detail: "gitlab.com & self-hosted" },
] as const;

function Integrations() {
  const isTablet = useMediaQuery(TABLET);
  return (
    <section id="integrations" style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 48px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>Integrations</div>
        <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Works with the tracker you already use</h2>
        <p style={{ fontSize: 18, color: "var(--sp-text-3)", marginTop: 14, lineHeight: 1.5 }}>
          Connect once in Settings. Every captured issue goes to your active tracker — switch any time.
        </p>
      </div>
      <div style={{ maxWidth: 1176, margin: "0 auto", display: "grid", gridTemplateColumns: isTablet ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 14 }}>
        {INTEGRATIONS.map((t) => {
          const L = Trackers[t.logo];
          return (
            <div key={t.name} className="sp-card" style={{ padding: 26, textAlign: "center" }}>
              <div style={{ display: "inline-flex", width: 58, height: 58, borderRadius: 14, background: "var(--sp-surface-2)", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
                <L size={31} />
              </div>
              <div style={{ fontSize: 17, fontWeight: 600 }}>{t.name}</div>
              <div style={{ fontSize: 14, color: "var(--sp-text-3)", marginTop: 2 }}>{t.detail}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const STEPS = [
  { n: "01", t: "Pick what to capture", d: "The whole tab, a region you drag, or one element — as a recording or a screenshot." },
  { n: "02", t: "Talk it out", d: "Hit record and explain it in your own words. Speqify transcribes it on-device when you stop." },
  { n: "03", t: "Review the draft", d: "AI-suggested title, description, labels, and type. Tweak anything you want." },
  { n: "04", t: "Ship the ticket", d: "One click to create the issue in Jira, GitHub, Linear, or GitLab — or copy it as a prompt for a coding agent." },
];

function HowItWorks() {
  const isTablet = useMediaQuery(TABLET);
  return (
    <section style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)", background: "var(--sp-surface-2)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 48px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>How it works</div>
        <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Four steps, one side panel.</h2>
      </div>
      <div style={{ maxWidth: 1368, margin: "0 auto", display: "grid", gridTemplateColumns: isTablet ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 19 }}>
        {STEPS.map((s) => (
          <div key={s.n} className="sp-card" style={{ padding: 26 }}>
            <div style={{ fontFamily: "var(--sp-mono)", fontSize: 14, color: "var(--sp-indigo-600)", fontWeight: 600, marginBottom: 14 }}>{s.n}</div>
            <div style={{ fontSize: 19, fontWeight: 600, marginBottom: 7 }}>{s.t}</div>
            <div style={{ fontSize: 16, color: "var(--sp-text-3)", lineHeight: 1.55 }}>{s.d}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface InstallTarget {
  browsers: string;
  asset: string;
  steps: string[];
  note: string | null;
  /** A store listing, offered first; the release package stays as the fallback. */
  store?: { label: string; url: string; zipHint: string };
}

const INSTALL_TARGETS: InstallTarget[] = [
  {
    browsers: "Chrome · Edge · Brave · Arc",
    asset: "speqify-chrome.zip",
    steps: [
      "Open Speqify in the Chrome Web Store and click Add to Chrome.",
      "In Edge, click Allow extensions from other stores when it asks, then Add to Chrome.",
      "The store keeps Speqify up to date.",
    ],
    note: null,
    store: {
      label: "Add to Chrome",
      url: CHROME_STORE_URL,
      zipHint: "load it unpacked in Developer mode",
    },
  },
  {
    browsers: "Firefox 140+",
    asset: "speqify-firefox.zip",
    steps: [
      "Open about:debugging#/runtime/this-firefox.",
      "Click Load Temporary Add-on… and choose the downloaded zip.",
    ],
    note: "Firefox removes temporary add-ons when it restarts. A permanent install comes with the addons.mozilla.org listing.",
  },
  {
    browsers: "Opera",
    asset: "speqify-opera.zip",
    steps: [
      "Unzip the download into a folder you'll keep.",
      "Open opera://extensions and turn on Developer mode.",
      "Click Load unpacked and choose that folder.",
      "Open Speqify from Opera's sidebar.",
    ],
    note: "Opera support is experimental, and Opera opens Speqify only from its sidebar icon. Please report anything that misbehaves.",
  },
];

function Install() {
  const isTablet = useMediaQuery(TABLET);
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section id="install" style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 48px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>
          Install
        </div>
        <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Up and running in a minute</h2>
        <p style={{ fontSize: 18, color: "var(--sp-text-3)", marginTop: 14, lineHeight: 1.5 }}>
          Speqify is in the Chrome Web Store. The Firefox and Edge listings are on their way; until then, download
          the package for your browser from the latest release and load it yourself. Nothing to build, no account.
        </p>
      </div>
      <div style={{ maxWidth: 1176, margin: "0 auto", display: "grid", gridTemplateColumns: isMobile ? "1fr" : isTablet ? "repeat(2, 1fr)" : "repeat(3, 1fr)", gap: 14 }}>
        {INSTALL_TARGETS.map((t) => (
          <div key={t.asset} className="sp-card" style={{ padding: 26, display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 14 }}>{t.browsers}</div>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 15, color: "var(--sp-text-2)", lineHeight: 1.55, display: "grid", gap: 6 }}>
              {t.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {t.note && <div style={{ fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.5, marginTop: 12 }}>{t.note}</div>}
            <div style={{ flex: 1, minHeight: 19 }} />
            {t.store ? (
              <>
                <a href={t.store.url} target="_blank" rel="noreferrer" className="sp-btn sp-btn-primary" style={{ ...noUnderline, justifyContent: "center" }}>
                  {t.store.label} <Icons.Arrow size={16} />
                </a>
                <div style={{ fontSize: 14, color: "var(--sp-text-3)", lineHeight: 1.5, marginTop: 10, textAlign: "center" }}>
                  or{" "}
                  <a href={downloadUrl(t.asset)} style={{ color: "var(--sp-indigo-600)" }}>
                    download {t.asset}
                  </a>{" "}
                  and {t.store.zipHint}
                </div>
              </>
            ) : (
              <a href={downloadUrl(t.asset)} className="sp-btn sp-btn-primary" style={{ ...noUnderline, justifyContent: "center" }}>
                <Icons.Download size={16} /> Download {t.asset}
              </a>
            )}
          </div>
        ))}
      </div>
      <p style={{ maxWidth: 864, margin: "29px auto 0", textAlign: "center", fontSize: 16, color: "var(--sp-text-3)", lineHeight: 1.55 }}>
        Then press <strong>Alt+S</strong> (<strong>⌥S</strong> on a Mac) on any page to open Speqify (in Opera, use the
        sidebar). The Chrome Web Store updates Speqify for you. For a package you loaded yourself, download the new
        release, replace the folder, and click Reload on the extensions page.{" "}
        <a href={RELEASES_URL} target="_blank" rel="noreferrer" style={{ color: "var(--sp-indigo-600)" }}>
          All releases
        </a>{" "}
        ·{" "}
        <a href={`${GITHUB_URL}#readme`} target="_blank" rel="noreferrer" style={{ color: "var(--sp-indigo-600)" }}>
          Build from source
        </a>
      </p>
    </section>
  );
}

const OSS_CARDS = [
  {
    icon: <Icons.Bolt size={24} />,
    title: "$0 — free forever",
    body: "No subscriptions, no seats, no paywalled features. Run the on-device models and the whole flow costs nothing.",
  },
  {
    icon: <Icons.Layers size={24} />,
    title: "MIT licensed",
    body: "Read every line, fork it, audit it, ship your own build. Extension, core, and UI are all open on GitHub.",
  },
  {
    icon: <Icons.Lock size={24} />,
    title: "Your keys, your data",
    body: "Tracker tokens and AI keys live only in your browser. No Speqify account, no server, no telemetry.",
  },
  {
    icon: <Icons.Cog size={24} />,
    title: "Self-host the AI",
    body: "Run Whisper + Qwen on-device, or point Speqify at any OpenAI-compatible endpoint you control.",
  },
];

function OpenSource() {
  const isTablet = useMediaQuery(TABLET);
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section id="open-source" style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 48px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>
          Open source
        </div>
        <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Free, and free to inspect</h2>
        <p style={{ fontSize: 18, color: "var(--sp-text-3)", marginTop: 14, lineHeight: 1.5 }}>
          Speqify has no paid tiers and no catch. There's no backend and no account — you bring your own tracker keys,
          and the AI runs locally or against an endpoint you choose. The whole thing is on GitHub under the MIT license.
        </p>
      </div>
      <div style={{ maxWidth: 1176, margin: "0 auto 38px", display: "grid", gridTemplateColumns: isMobile ? "1fr" : isTablet ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 14 }}>
        {OSS_CARDS.map((c) => (
          <div key={c.title} className="sp-card" style={{ padding: 26 }}>
            <div style={{ width: 43, height: 43, borderRadius: 11, background: "var(--sp-indigo-50)", color: "var(--sp-indigo-700)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 17 }}>
              {c.icon}
            </div>
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 7 }}>{c.title}</div>
            <div style={{ fontSize: 15, color: "var(--sp-text-3)", lineHeight: 1.55 }}>{c.body}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center", gap: 12, justifyContent: "center" }}>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="sp-btn sp-btn-primary sp-btn-lg" style={{ ...noUnderline, justifyContent: "center" }}>
          View on GitHub <Icons.Arrow size={17} />
        </a>
        <a href={`${GITHUB_URL}#readme`} target="_blank" rel="noreferrer" className="sp-btn sp-btn-secondary sp-btn-lg" style={{ ...noUnderline, justifyContent: "center" }}>
          Read the README
        </a>
      </div>
    </section>
  );
}

const AI_CHOICES = [
  {
    title: "In your browser",
    tag: "Private · no setup",
    body: "A small model runs on your computer, or Chrome's built-in Gemini Nano when your browser has it. Nothing leaves your machine. Slower, and the drafts are rougher.",
  },
  {
    title: "A model server on your computer",
    tag: "Private · your hardware",
    body: "Point Speqify at Ollama, LM Studio or any OpenAI-compatible server you run. The drafts are as good as the model you pick.",
  },
  {
    title: "A cloud AI API",
    tag: "Fast · your key",
    body: "OpenAI, OpenRouter or any OpenAI-compatible endpoint, with your own API key. Your note and the page details go to that provider.",
  },
  {
    title: "Your own AI agent",
    tag: "New · your agent",
    body: "Claude Code, Codex, Claude Desktop or any MCP client writes the issues. It looks at your screenshots and recording frames, follows your templates, and Speqify files what it writes.",
  },
];

const AGENT_STEPS = [
  { t: "Connect your agent once", d: "Copy one command from Speqify's Settings into your terminal or your agent's config. It carries a pairing code, so only your Speqify can reach it." },
  { t: "Record bugs back to back", d: "Talk through a bug, stop, and press Next bug. Each report waits in Speqify's queue with its note, screenshot, steps and errors." },
  { t: "Ask your agent to file them", d: "Run /mcp__speqify__file-bugs in Claude Code, or just ask. Your agent writes each issue; you review it in Speqify, or let Speqify create it right away." },
];

function AiChoices() {
  const isTablet = useMediaQuery(TABLET);
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section id="ai" style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)", background: "var(--sp-surface-2)" }}>
      <div style={{ textAlign: "center", maxWidth: 864, margin: "0 auto 48px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>Who writes the issue</div>
        <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Your choice of AI, never ours</h2>
        <p style={{ fontSize: 18, color: "var(--sp-text-3)", marginTop: 14, lineHeight: 1.5 }}>
          Speqify captures the page and transcribes your voice: in your browser, with a speech server on your computer (full-size Whisper models), or through a cloud API. Then one of these turns it into the issue. Switch any time in Settings.
        </p>
      </div>
      <div style={{ maxWidth: 1368, margin: "0 auto", display: "grid", gridTemplateColumns: isMobile ? "1fr" : isTablet ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 19 }}>
        {AI_CHOICES.map((c) => (
          <div key={c.title} className="sp-card" style={{ padding: 26 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--sp-indigo-700)", marginBottom: 10 }}>{c.tag}</div>
            <h3 style={{ fontSize: 19, fontWeight: 600, margin: "0 0 7px" }}>{c.title}</h3>
            <p style={{ fontSize: 16, color: "var(--sp-text-3)", lineHeight: 1.55, margin: 0 }}>{c.body}</p>
          </div>
        ))}
      </div>
      <div id="agent" className="sp-card" style={{ maxWidth: 1368, margin: "29px auto 0", padding: "clamp(24px, 4vw, 38px)", display: "grid", gridTemplateColumns: isTablet ? "1fr" : "0.9fr 1.1fr", gap: isTablet ? 24 : 48, alignItems: "start" }}>
        <div>
          <h3 style={{ fontSize: "clamp(22px, 3vw, 29px)", fontWeight: 650, letterSpacing: "-0.01em", margin: "0 0 12px" }}>Report ten bugs, let your agent write them up</h3>
          <p style={{ fontSize: 17, color: "var(--sp-text-3)", lineHeight: 1.55, margin: 0 }}>
            Your agent can't hear audio, so Speqify transcribes your notes first. Then the agent gets everything a careful developer would want: your words, the page, the steps you took, console and network errors, a screenshot and frames from the recording. Speqify creates each issue with your own tracker connection, so the agent never needs your tracker token, and the recording is attached as usual.
          </p>
          <p style={{ fontSize: 15, color: "var(--sp-text-3)", lineHeight: 1.55, margin: "14px 0 0" }}>
            Your agent runs under your own account and plan, and what it reads goes to your AI provider. Speqify never starts your agent and never sees its sign-in.
          </p>
        </div>
        <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 14 }}>
          {AGENT_STEPS.map((s, i) => (
            <li key={s.t} style={{ display: "grid", gridTemplateColumns: "34px 1fr", gap: 14 }}>
              <span aria-hidden="true" style={{ fontFamily: "var(--sp-mono)", fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", paddingTop: 2 }}>{String(i + 1).padStart(2, "0")}</span>
              <span>
                <span style={{ display: "block", fontSize: 17, fontWeight: 600, marginBottom: 4 }}>{s.t}</span>
                <span style={{ display: "block", fontSize: 16, color: "var(--sp-text-3)", lineHeight: 1.55 }}>{s.d}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const FAQ = [
  { q: "Where does my recording go?", a: "Never to us: Speqify has no server. Your voice is transcribed on your computer, by the model in your browser or a speech server you run; if you pick a cloud speech API instead, the sound alone goes there, never the video. If your own AI agent writes the issue, it reads the transcript, the page details, the screenshot and a few frames from the recording. When you create an issue in Jira, Linear, or GitLab, the screen recording, voice included, is attached to it unless you untick “Attach the recording to the issue”." },
  { q: "Can I record pages with customer data?", a: "Turn on “Blur personal data” first. While you capture, Speqify blurs form fields, email addresses, and phone numbers on the page, plus anything matching selectors you add, and hides them in the recorded steps. It's best-effort: iframes, canvas, and images aren't covered, so check the capture before you send it." },
  { q: "Which browsers do you support?", a: "Chromium browsers (Chrome, Edge, Brave, Arc, Opera) today, plus a Firefox build (Firefox 140 or later). Safari is planned." },
  { q: "Can I use Speqify on internal apps?", a: "Yes. Speqify works on any page you can open, including localhost, staging environments, and intranet apps behind SSO." },
  { q: "Where do my tracker keys live?", a: "Only in your browser's local storage. There is no Speqify account and no server; your tracker token is only ever sent to your tracker, with the issues you create." },
  { q: "Do I need an account?", a: "No. Speqify works straight out of the install. You paste your own tracker API key and everything stays in your browser." },
  { q: "Can my own AI agent write the issues?", a: "Yes. Install the small Speqify connector in Claude Code, Codex, Claude Desktop or another MCP client (one command from Settings → Voice & AI). Record your bugs, then ask the agent to file them: it reads each transcribed note, the page details, the screenshot and frames from the recording, and sends Speqify the issue. You review it, or let Speqify create it right away. What the agent reads goes to its AI provider, under your agent's own account and plan." },
  { q: "Is it free? What does it cost?", a: "It's free — there are no paid tiers and no accounts. Speqify is open source under the MIT license, so it's $0 forever. Run the models locally at no cost, or bring your own API key for a cloud endpoint." },
  { q: "Is Speqify open source?", a: "Yes. The extension, the shared core, and the UI are all on GitHub under the MIT license. Read the code, audit it, fork it, self-host it, or open a pull request." },
];

function Faq() {
  return (
    <section id="faq" style={{ padding: "clamp(64px, 9vw, 96px) clamp(20px, 5vw, 67px)" }}>
      <div style={{ maxWidth: 912, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 38 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--sp-indigo-600)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 12 }}>FAQ</div>
          <h2 style={{ fontSize: "clamp(28px, 4.5vw, 43px)", fontWeight: 650, letterSpacing: "-0.02em", margin: 0 }}>Common questions</h2>
        </div>
        {FAQ.map((f, i) => (
          <details key={i} style={{ borderTop: "1px solid var(--sp-border)", padding: "22px 5px" }}>
            <summary style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", listStyle: "none", fontSize: 19, fontWeight: 600 }}>
              {f.q}
              <Icons.Plus size={19} style={{ color: "var(--sp-text-3)" }} />
            </summary>
            <div style={{ fontSize: 17, color: "var(--sp-text-3)", lineHeight: 1.55, marginTop: 12 }}>{f.a}</div>
          </details>
        ))}
      </div>
    </section>
  );
}

function Cta() {
  const isMobile = useMediaQuery(MOBILE);
  return (
    <section style={{ padding: "clamp(56px, 8vw, 72px) clamp(20px, 5vw, 67px) clamp(80px, 11vw, 120px)" }}>
      <div style={{ maxWidth: 1296, margin: "0 auto", background: "linear-gradient(135deg, var(--sp-indigo-600), var(--sp-indigo-800))", borderRadius: 29, padding: "clamp(48px, 8vw, 77px) clamp(24px, 5vw, 58px)", color: "#fff", textAlign: "center", position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", inset: 0, backgroundImage: "radial-gradient(circle at 20% 20%, rgba(255,255,255,0.15), transparent 40%), radial-gradient(circle at 80% 80%, rgba(255,255,255,0.1), transparent 40%)" }} />
        <div style={{ position: "relative" }}>
          <h2 style={{ fontSize: "clamp(30px, 6vw, 53px)", fontWeight: 650, letterSpacing: "-0.02em", margin: "0 0 14px" }}>Stop typing tickets. Start talking.</h2>
          <p style={{ fontSize: "clamp(16px, 2.4vw, 20px)", opacity: 0.85, maxWidth: 648, margin: "0 auto 34px" }}>
            Install Speqify and your next captured bug ships before your coffee gets cold.
          </p>
          <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center", gap: 12, justifyContent: "center" }}>
            <a href={INSTALL_HREF} className="sp-btn sp-btn-lg" style={{ background: "#fff", color: "var(--sp-indigo-700)", textDecoration: "none", justifyContent: "center" }}>
              Install — it's free <Icons.Arrow size={17} />
            </a>
            <a href={`${GITHUB_URL}#readme`} target="_blank" rel="noreferrer" className="sp-btn sp-btn-lg" style={{ background: "rgba(255,255,255,0.12)", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", textDecoration: "none", justifyContent: "center" }}>
              View on GitHub
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  const isMobile = useMediaQuery(MOBILE);
  return (
    <footer style={{ padding: "clamp(36px, 6vw, 48px) clamp(20px, 5vw, 67px) 38px", borderTop: "1px solid var(--sp-border)", background: "var(--sp-surface)" }}>
      <div style={{ maxWidth: 1368, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: isMobile ? "center" : "flex-start", gap: isMobile ? 16 : 29, flexWrap: "wrap", textAlign: "center" }}>
        <SpeqifyWordmark height={22} />
        <span style={{ fontSize: 14, color: "var(--sp-text-3)" }}>© 2026 Speqify · MIT licensed</span>
        <div style={{ flex: isMobile ? "0 0 100%" : 1 }} />
        {[
          { label: "Product", href: "#features" },
          { label: "Integrations", href: "#integrations" },
          { label: "Install", href: INSTALL_HREF },
          { label: "Open source", href: "#open-source" },
          { label: "FAQ", href: "#faq" },
          { label: "Compare", href: "/vs-jam-bugshot" },
          { label: "Changelog", href: "/changelog" },
          { label: "Privacy", href: "/privacy" },
          { label: "GitHub", href: GITHUB_URL },
        ].map((l) => (
          <a
            key={l.label}
            href={l.href}
            {...(l.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}
            style={{ fontSize: 15, color: "var(--sp-text-3)", textDecoration: "none", cursor: "pointer" }}
          >
            {l.label}
          </a>
        ))}
      </div>
    </footer>
  );
}
