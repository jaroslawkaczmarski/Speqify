import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Icons } from "@speqify/ui";

/** One step of the hero tour. The pictures are real screenshots of the extension
 *  (a made-up admin page on the left, Speqify's side panel on the right), taken
 *  from a build with a real tab capture; each comes at 1280 and 2560 px wide. */
interface TourStep {
  img: string;
  title: string;
  text: string;
  alt: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    img: "capture",
    title: "Pick what to capture",
    text: "Press Alt+S on any page. Record the tab, a region you drag, or one element, or take a screenshot.",
    alt: "Speqify's side panel next to a customer page, asking what to capture: a custom area, an element, the current tab, or a window.",
  },
  {
    img: "recording",
    title: "Show it and say it",
    text: "Reproduce the bug while you talk. With “Blur personal data” on, customer details stay blurred. Every click, error, and failed request is noted.",
    alt: "Speqify recording the page with the microphone live; the customer's name, email, and phone number are blurred.",
  },
  {
    img: "drafting",
    title: "Speqify writes it up",
    text: "Your voice note is transcribed and the issue drafted, in your browser or with the AI you choose.",
    alt: "Speqify transcribing the voice note, with drafting the ticket as the next step.",
  },
  {
    img: "review",
    title: "Review the draft",
    text: "Title, type, description, and labels are filled in. Change anything before it goes out.",
    alt: "The drafted issue in Speqify: type Bug, the title “Changed phone number isn't saved”, and an AI-drafted description, ready to send to Jira.",
  },
  {
    img: "context",
    title: "Evidence attached",
    text: "Console errors, the failed request, and the steps you took go into the issue, with the recording attached.",
    alt: "Speqify's captured context: two console errors, the failed PUT request with HTTP 500, and three reproduction steps.",
  },
  {
    img: "created",
    title: "Issue created",
    text: "One click files it in Jira, GitHub, Linear, or GitLab. Or copy it as a prompt for your coding agent.",
    alt: "Speqify confirming the issue WEB-128 was created in Jira, with buttons to copy the link or open it.",
  },
];

/** How long each step stays up while the tour plays. */
const STEP_MS = 5200;

const srcSet = (img: string) =>
  `/screenshots/tour-${img}-1280.webp 1280w, /screenshots/tour-${img}-2560.webp 2560w`;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** The hero's step-by-step tour: real screenshots that advance on their own while the
 *  tour is on screen, with a step rail to jump around and a pause button. It renders
 *  paused (the prerendered HTML and the first client render agree) and starts playing
 *  after hydration, unless the visitor prefers reduced motion. Hovering it or moving
 *  keyboard focus into it holds the current step. */
export function Tour({ compact }: { compact: boolean }) {
  const reduced = useReducedMotion();
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => setPlaying(!reduced), [reduced]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return setVisible(true);
    // Play only while a good part of the picture is on screen.
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const running = playing && !hovered && !focused && visible;
  const go = (i: number) => setActive((i + TOUR_STEPS.length) % TOUR_STEPS.length);
  const step = TOUR_STEPS[active]!;

  const frame: CSSProperties = {
    position: "relative",
    width: "100%",
    maxWidth: 1180,
    margin: "0 auto",
    borderRadius: compact ? 12 : 20,
    background: "#fff",
    boxShadow: "0 32px 80px rgba(28,25,23,0.16), 0 4px 16px rgba(28,25,23,0.08)",
    border: "1px solid var(--sp-border-2)",
    overflow: "hidden",
    textAlign: "left",
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-label="How Speqify works, step by step"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      // Keyboard focus holds the step; a mouse click focuses a button too, but must not.
      onFocus={(e) => setFocused(e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      style={{ position: "relative", marginTop: compact ? 36 : 56 }}
    >
      {/* Step rail: one button per step; the bar under the active one fills while it plays. */}
      <div
        style={{
          maxWidth: 1180,
          margin: "0 auto",
          display: "grid",
          gridTemplateColumns: `repeat(${TOUR_STEPS.length}, 1fr)`,
          gap: compact ? 6 : 10,
        }}
      >
        {TOUR_STEPS.map((s, i) => (
          <button
            key={s.img}
            type="button"
            onClick={() => go(i)}
            aria-current={i === active ? "step" : undefined}
            aria-label={compact ? `Step ${i + 1}: ${s.title}` : undefined}
            className="sp-tour-step"
          >
            <span className="sp-tour-track">
              <span
                key={i === active ? `on-${active}` : "off"}
                className="sp-tour-fill"
                style={{
                  transform: i < active || (i === active && !playing) ? "scaleX(1)" : "scaleX(0)",
                  // Longhands only: the shorthand would reset the play state.
                  animationName: i === active && playing ? "sp-tour-fill" : "none",
                  animationDuration: `${STEP_MS}ms`,
                  animationTimingFunction: "linear",
                  animationFillMode: "forwards",
                  animationPlayState: running ? "running" : "paused",
                }}
                onAnimationEnd={() => go(active + 1)}
              />
            </span>
            {!compact && (
              <span style={{ display: "block", paddingTop: 10, fontSize: 14, lineHeight: 1.3 }}>
                <span style={{ fontFamily: "var(--sp-mono)", fontSize: 12, color: "var(--sp-indigo-600)", fontWeight: 600 }}>
                  {String(i + 1).padStart(2, "0")}
                </span>{" "}
                <span style={{ fontWeight: 600, color: i === active ? "var(--sp-text)" : "var(--sp-text-3)" }}>{s.title}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <p
        aria-live={running ? "off" : "polite"}
        style={{ maxWidth: 760, margin: compact ? "12px auto 16px" : "14px auto 22px", fontSize: compact ? 15 : 17, color: "var(--sp-text-2)", lineHeight: 1.5, minHeight: compact ? 68 : 26, textAlign: "center" }}
      >
        {compact && (
          <strong style={{ display: "block", color: "var(--sp-text)" }}>
            {active + 1}. {step.title}
          </strong>
        )}
        {step.text}
      </p>
      <div ref={frameRef} style={frame}>
        {/* A plain browser bar, so the picture reads as a page with Speqify beside it. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: compact ? "8px 10px" : "10px 14px",
            background: "var(--sp-surface-2)",
            borderBottom: "1px solid var(--sp-border)",
          }}
        >
          <div aria-hidden="true" style={{ display: "flex", gap: 6 }}>
            {["#F87171", "#FBBF24", "#34D399"].map((c) => (
              <span key={c} style={{ width: 10, height: 10, borderRadius: 99, background: c, opacity: 0.85 }} />
            ))}
          </div>
          <div
            aria-hidden="true"
            style={{
              flex: 1,
              maxWidth: 420,
              margin: "0 auto",
              padding: "4px 12px",
              borderRadius: 99,
              background: "var(--sp-surface)",
              border: "1px solid var(--sp-border)",
              fontSize: 12,
              color: "var(--sp-text-3)",
              textAlign: "center",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            admin.acme.example/customers/1042
          </div>
          <button
            type="button"
            onClick={() => {
              setFocused(false);
              setPlaying((p) => !p);
            }}
            aria-label={playing ? "Pause the tour" : "Play the tour"}
            className="sp-tour-ctl"
          >
            {playing ? <PauseIcon /> : <Icons.Play size={13} />}
            {!compact && <span>{playing ? "Pause" : "Play"}</span>}
          </button>
        </div>

        <div style={{ position: "relative", aspectRatio: "1280 / 800", background: "#F3F4F6", overflow: "hidden" }}>
          {TOUR_STEPS.map((s, i) => (
            <img
              key={s.img}
              src={`/screenshots/tour-${s.img}-1280.webp`}
              srcSet={srcSet(s.img)}
              sizes="(max-width: 1220px) 100vw, 1180px"
              width={1280}
              height={800}
              alt={s.alt}
              aria-hidden={i !== active}
              loading={i === 0 ? "eager" : "lazy"}
              fetchPriority={i === 0 ? "high" : "auto"}
              decoding="async"
              className={`sp-tour-img${i === active ? " is-active" : ""}${reduced ? "" : " is-moving"}`}
            />
          ))}
        </div>
      </div>

    </section>
  );
}

function PauseIcon() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
    </svg>
  );
}
