import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as transformers from "@huggingface/transformers";
import type { CaptureContext, TicketType } from "@speqify/core";
import { TIER_MODELS } from "../src/ai/models";
import {
  DRAFT_KEYS,
  buildDraftSystem,
  buildDraftUser,
  ticketFromAnswer,
  type DraftOptions,
} from "../src/ai/prompt";
import { DRAFT_TOKENS, Writer, type TextPipeline } from "../src/ai/writer";

// How well the on-device drafting model turns sample notes into tickets: whether it writes a
// draft at all, before the token budget runs out, and in which language, with which type and
// the note's facts. It asks the way Speqify asks the downloaded models: the brief prompt,
// without the ticket templates.
// Opt-in (E2E_DRAFT=1): it downloads the drafting model of each tier in E2E_DRAFT_TIERS
// (default "light", ~0.9 GB; "light,medium" adds ~2.1 GB) into .output/hf-cache. "quick" is the
// 8-bit build of the light model (~0.6 GB), Settings' "Quicker drafts".
// To try other models before choosing one, name them instead: E2E_DRAFT_MODELS takes Hugging
// Face ids, separated by commas.
//
// It runs the model in Node (ONNX Runtime for Node, on the CPU), not in a browser: the same
// prompt, model, decoding and answer parsing as the extension, on a different runtime, so a
// word can differ from what the browser writes. Each case's draft and raw answer go to
// .output/draft-quality/<tier or model name>/.

test.skip(!process.env.E2E_DRAFT, "set E2E_DRAFT=1 to run the drafting quality check");

const OUT = fileURLToPath(new URL("../.output/draft-quality/", import.meta.url));
const CACHE = fileURLToPath(new URL("../.output/hf-cache/", import.meta.url));

type Lang = "pl" | "en" | "de";

interface Case {
  name: string;
  note: string;
  /** The language transcription reports for the note: on-device Whisper always knows it, a
   *  remote endpoint on Auto-detect doesn't. */
  noteLang?: Lang;
  /** Settings → Translate transcript to. */
  translateTo: "off" | "en" | "pl";
  expectLang: Lang;
  expectType: TicketType[];
  /** Facts from the note the title or description must keep. */
  facts: RegExp[];
  ctx?: CaptureContext;
  labels?: string[];
}

const at = Date.UTC(2026, 11, 12, 10, 0, 0);
const page = (url: string, title: string) => ({
  url,
  title,
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36",
  viewport: { w: 1440, h: 900, dpr: 1 },
});

const profileCtx: CaptureContext = {
  page: page("https://crm.example.com/settings/profile", "Profil — Acme CRM"),
  console: [
    {
      level: "error",
      message:
        "Uncaught (in promise) TypeError: Cannot read properties of undefined (reading 'id')",
      at: at + 4000,
    },
  ],
  network: [
    { method: "GET", url: "https://crm.example.com/api/me", status: 200, ok: true, at },
    {
      method: "POST",
      url: "https://crm.example.com/api/profile",
      status: 500,
      ok: false,
      at: at + 3900,
    },
  ],
  errors: [
    {
      message: "TypeError: Cannot read properties of undefined (reading 'id')",
      stack: "at saveProfile (profile.js:88:17)",
      at: at + 4000,
    },
  ],
  steps: [
    { kind: "click", at: at + 1000, target: "#first-name" },
    { kind: "input", at: at + 2000, target: "#first-name", value: "Janek" },
    { kind: "click", at: at + 3800, target: "button.save", text: "Zapisz" },
    { kind: "key", at: at + 9000, key: "F5" },
    { kind: "nav", at: at + 9100, url: "https://crm.example.com/settings/profile" },
  ],
};

const ordersCtx: CaptureContext = {
  page: page("https://shop.example.com/admin/orders", "Orders — Acme Shop admin"),
  console: [],
  network: [
    { method: "GET", url: "https://shop.example.com/api/orders?page=1", status: 200, ok: true, at },
  ],
  errors: [],
  steps: [
    { kind: "scroll", at: at + 1000, y: 1200 },
    { kind: "scroll", at: at + 3000, y: 2600 },
    { kind: "scroll", at: at + 5000, y: 4100 },
  ],
};

const exportCtx: CaptureContext = {
  page: page("https://analytics.example.com/reports/monthly", "Reports — Acme Analytics"),
  console: [],
  network: [
    {
      method: "GET",
      url: "https://analytics.example.com/api/reports/export?format=csv",
      status: 200,
      ok: true,
      at: at + 52000,
    },
    {
      method: "GET",
      url: "https://analytics.example.com/api/reports/export?format=csv",
      status: 200,
      ok: true,
      at: at + 61000,
    },
  ],
  errors: [],
  steps: [
    { kind: "click", at: at + 1000, target: "button#export", text: "Export CSV" },
    { kind: "click", at: at + 9000, target: "button#export", text: "Export CSV" },
  ],
};

const invoiceCtx: CaptureContext = {
  page: page("https://billing.example.com/invoices/1042", "Rechnung 1042 — Acme Billing"),
  console: [
    { level: "warn", message: "pdf: discount line 3 has no tax rate, skipping", at: at + 2100 },
  ],
  network: [
    {
      method: "GET",
      url: "https://billing.example.com/api/invoices/1042/pdf",
      status: 200,
      ok: true,
      at: at + 2000,
    },
  ],
  errors: [],
  steps: [{ kind: "click", at: at + 1800, target: "a.download", text: "PDF herunterladen" }],
};

const invoiceListCtx: CaptureContext = {
  page: page("https://erp.example.com/invoices", "Faktury — Acme ERP"),
  console: [
    {
      level: "error",
      message: "Failed to load resource: the server responded with a status of 404 ()",
      at: at + 2500,
    },
  ],
  network: [
    {
      method: "GET",
      url: "https://erp.example.com/api/invoices?status=open",
      status: 200,
      ok: true,
      at,
    },
    {
      method: "GET",
      url: "https://erp.example.com/api/invoices/FV-2026-118",
      status: 404,
      ok: false,
      at: at + 2400,
    },
  ],
  errors: [],
  steps: [
    { kind: "click", at: at + 2000, target: "td.number > a", text: "FV/2026/118" },
    { kind: "nav", at: at + 2300, url: "https://erp.example.com/invoices/FV-2026-118" },
  ],
};

const cartCtx: CaptureContext = {
  page: page("https://shop.example.com/produkt/kubek-termiczny", "Kubek termiczny — Acme Sklep"),
  console: [],
  network: [
    {
      method: "POST",
      url: "https://shop.example.com/api/cart/items",
      status: 201,
      ok: true,
      at: at + 1500,
    },
  ],
  errors: [],
  steps: [{ kind: "click", at: at + 1400, target: "button.add-to-cart", text: "Dodaj do koszyka" }],
};

const TRACKER_LABELS = [
  "bug",
  "frontend",
  "backend",
  "needs-triage",
  "ui",
  "performance",
  "docs",
  "billing",
];

const CASES: Case[] = [
  {
    name: "Polish bug, kept in Polish",
    note: "Na stronie ustawień profilu zmieniam imię i klikam Zapisz, i nic się nie dzieje. Nie ma żadnego komunikatu, a po odświeżeniu strony wraca stare imię. Powinno się zapisać albo przynajmniej pokazać błąd.",
    noteLang: "pl",
    translateTo: "off",
    expectLang: "pl",
    expectType: ["bug"],
    facts: [/imi[eęo]/i, /zapis/i, /odświe|przeładow/i],
    ctx: profileCtx,
  },
  {
    name: "Polish bug, kept in Polish, language not reported",
    note: "Kiedy dodaję produkt do koszyka na telefonie, licznik w nagłówku się nie zmienia. Dopiero po przeładowaniu strony pokazuje właściwą liczbę produktów.",
    translateTo: "off",
    expectLang: "pl",
    expectType: ["bug"],
    facts: [/koszyk/i, /licznik/i, /przeładow|odświe/i],
    ctx: cartCtx,
  },
  {
    name: "Polish bug, translated to English",
    note: "Na stronie ustawień profilu zmieniam imię i klikam Zapisz, i nic się nie dzieje. Nie ma żadnego komunikatu, a po odświeżeniu strony wraca stare imię. Powinno się zapisać albo przynajmniej pokazać błąd.",
    noteLang: "pl",
    translateTo: "en",
    expectLang: "en",
    expectType: ["bug"],
    facts: [/name/i, /sav(e|ing)/i, /refresh|reload/i],
    ctx: profileCtx,
  },
  {
    name: "English feature request",
    note: "It would be great if the orders list could be filtered by date. Right now I have to scroll through hundreds of orders to find last week's ones. A simple date range picker above the table would do.",
    noteLang: "en",
    translateTo: "off",
    expectLang: "en",
    expectType: ["feature", "improvement"],
    facts: [/date/i, /filter/i, /order/i],
    ctx: ordersCtx,
  },
  {
    name: "English improvement, translated to Polish",
    note: "The export button takes almost a minute before the CSV download starts and there is no spinner, so people click it again and end up with two files.",
    noteLang: "en",
    translateTo: "pl",
    expectLang: "pl",
    expectType: ["improvement", "bug"],
    facts: [/eksport/i, /CSV/, /plik/i],
    ctx: exportCtx,
  },
  {
    name: "German bug, kept in German",
    note: "Wenn ich auf der Rechnungsseite auf PDF herunterladen klicke, bekomme ich eine leere Datei. Das passiert nur bei Rechnungen mit Rabatt, ohne Rabatt ist alles in Ordnung.",
    noteLang: "de",
    translateTo: "off",
    expectLang: "de",
    expectType: ["bug"],
    facts: [/PDF/, /Rabatt/i, /leer/i],
    ctx: invoiceCtx,
  },
  {
    name: "Polish task without page context",
    note: "Trzeba zaktualizować tekst regulaminu w stopce strony na nową wersję, która obowiązuje od stycznia.",
    noteLang: "pl",
    translateTo: "off",
    expectLang: "pl",
    expectType: ["task", "improvement"],
    facts: [/regulamin/i, /stop(k|c)/i, /stycz/i],
  },
  {
    name: "Polish bug with tracker labels, default English",
    note: "Na liście faktur kliknięcie w numer faktury otwiera pustą stronę zamiast szczegółów faktury. Dzieje się to tylko dla faktur z ukośnikiem w numerze.",
    noteLang: "pl",
    translateTo: "en",
    expectLang: "en",
    expectType: ["bug"],
    facts: [/invoice/i, /blank|empty/i, /slash/i],
    ctx: invoiceListCtx,
    labels: TRACKER_LABELS,
  },
  {
    name: "Polish feature, translated to English",
    note: "Przydałby się eksport listy klientów do Excela, bo teraz handlowcy co tydzień kopiują te dane ręcznie.",
    noteLang: "pl",
    translateTo: "en",
    expectLang: "en",
    expectType: ["feature", "improvement"],
    facts: [/export/i, /customer|client/i, /excel/i],
  },
  {
    name: "English bug, translated to Polish",
    note: "The search box ignores Polish characters, so searching for Łódź finds nothing even though we have customers from Łódź.",
    noteLang: "en",
    translateTo: "pl",
    expectLang: "pl",
    expectType: ["bug"],
    facts: [/Łódź/, /szuk/i],
  },
  {
    name: "German improvement, language not reported",
    note: "Die Startseite braucht fast acht Sekunden, bis sie geladen ist. Das ist viel zu lang und sollte deutlich schneller gehen.",
    translateTo: "off",
    expectLang: "de",
    expectType: ["improvement", "bug"],
    facts: [/Startseite/i, /Sekunden/i],
  },
];

/** Common words, to tell the languages of a draft apart. */
const STOPWORDS: Record<Lang, string[]> = {
  pl: [
    "i",
    "w",
    "na",
    "nie",
    "się",
    "jest",
    "z",
    "do",
    "po",
    "że",
    "przy",
    "strony",
    "oraz",
    "lub",
    "powinno",
    "jak",
  ],
  en: [
    "the",
    "is",
    "and",
    "to",
    "of",
    "when",
    "on",
    "a",
    "it",
    "should",
    "with",
    "not",
    "be",
    "in",
    "page",
  ],
  de: [
    "der",
    "die",
    "das",
    "und",
    "ist",
    "nicht",
    "mit",
    "auf",
    "ein",
    "eine",
    "wenn",
    "bei",
    "sollte",
    "wird",
    "zu",
  ],
};

function languageOf(text: string): Lang {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = (lang: Lang) => words.filter((w) => STOPWORDS[lang].includes(w)).length;
  const scores = (Object.keys(STOPWORDS) as Lang[]).map((lang) => [lang, score(lang)] as const);
  return scores.sort((a, b) => b[1] - a[1])[0]![0];
}

const listed = (value: string) => value.split(",").map((t) => t.trim());
const models: { tier: string; id: string; quick?: boolean }[] = process.env.E2E_DRAFT_MODELS
  ? listed(process.env.E2E_DRAFT_MODELS).map((id) => ({ tier: id.split("/").pop()!, id }))
  : listed(process.env.E2E_DRAFT_TIERS || "light").map((tier) => ({
      tier,
      id: TIER_MODELS[(tier === "quick" ? "light" : tier) as keyof typeof TIER_MODELS].llm,
      quick: tier === "quick",
    }));

for (const { tier, id, quick } of models) {
  test.describe(`${tier} drafting model`, () => {
    let pipe: TextPipeline;
    let writer: Writer;

    test.beforeAll(async () => {
      test.setTimeout(30 * 60_000);
      const env = transformers.env as unknown as { cacheDir: string; allowRemoteModels: boolean };
      env.cacheDir = CACHE;
      env.allowRemoteModels = true;
      pipe = await transformers.pipeline("text-generation", id, {
        dtype: quick ? "q8" : "q4",
        device: "cpu",
      });
      writer = new Writer(pipe, { emptyThinking: quick });
    });

    for (const c of CASES) {
      test(c.name, async () => {
        test.setTimeout(10 * 60_000);
        const opts: DraftOptions = {
          translateTo: c.translateTo,
          noteLang: c.noteLang,
          autoLabels: true,
          labels: c.labels,
          brief: true,
        };
        const system = buildDraftSystem(opts);
        const user = buildDraftUser(c.note, c.ctx, opts);
        // As while recording, when the language of the note isn't known yet.
        await writer.prepare(buildDraftSystem({ ...opts, noteLang: undefined }));
        const started = Date.now();
        const raw = await writer.write(system, user, { stopAfterKeys: DRAFT_KEYS });
        const seconds = Math.round((Date.now() - started) / 100) / 10;
        const { tokenizer } = pipe;
        const tokens = tokenizer.encode(raw).length;
        const promptTokens = tokenizer.encode(`${system}\n${user}`).length;
        const ticket = ticketFromAnswer(raw, c.note, opts);
        const text = `${ticket.title}\n${ticket.description}`;
        // ticketFromAnswer's fallback: the note's start as title, the note as description.
        const modelDraft = ticket.title !== c.note.trim().slice(0, 80);
        const echoesNote = ticket.description.trim() === c.note.trim();
        const lang = languageOf(text);
        const missing = c.facts.filter((f) => !f.test(text)).map(String);
        const result = {
          case: c.name,
          seconds,
          promptTokens,
          tokens,
          modelDraft,
          echoesNote,
          lang,
          langOk: lang === c.expectLang,
          type: ticket.type,
          typeOk: c.expectType.includes(ticket.type),
          missing,
          ticket,
          raw,
        };
        mkdirSync(`${OUT}${tier}`, { recursive: true });
        writeFileSync(
          `${OUT}${tier}/${c.name.replace(/\W+/g, "-")}.json`,
          JSON.stringify(result, null, 2),
        );
        console.log(
          `[${tier}] ${c.name}: ${modelDraft ? "draft" : "FALLBACK"}${echoesNote ? " (echoes the note)" : ""}, ` +
            `${lang}${result.langOk ? "" : ` (wanted ${c.expectLang})`}, ` +
            `${ticket.type}${result.typeOk ? "" : ` (wanted ${c.expectType.join("/")})`}, ` +
            `${promptTokens}+${tokens} tokens, ${seconds} s` +
            `${missing.length ? `, missing ${missing.join(" ")}` : ""}`,
        );
        // What a draft must always do. Language, type and the note's facts are printed and saved
        // instead: the small models miss them often enough that they are compared across runs,
        // not passed or failed.
        expect.soft(modelDraft, "the model wrote the draft").toBe(true);
        expect.soft(tokens, "the answer fits the token budget").toBeLessThan(DRAFT_TOKENS);
        for (const label of ticket.labels) expect.soft(c.labels ?? [label]).toContain(label);
      });
    }
  });
}
