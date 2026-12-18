/** The visible FAQ. entry-server.tsx also turns it into the FAQPage JSON-LD that
 *  prerender.mjs injects, so the markup always matches the rendered text. */
export const FAQ = [
  {
    q: "Where does my recording go?",
    a: "Never to us: Speqify has no server. Your voice is transcribed on your computer, by the model in your browser or a speech server you run; if you pick a cloud speech API instead, the sound alone goes there, never the video. If your own AI agent writes the issue, it reads the transcript, the page details, the screenshot and a few frames from the recording. When you create an issue in Jira, Linear, or GitLab, the screen recording, voice included, is attached to it unless you untick “Attach the recording to the issue”.",
  },
  {
    q: "Can I record pages with customer data?",
    a: "Turn on “Blur personal data” first. While you capture, Speqify blurs form fields, email addresses, and phone numbers on the page, plus anything matching selectors you add, and hides them in the recorded steps. It's best-effort: iframes, canvas, and images aren't covered, so check the capture before you send it.",
  },
  {
    q: "Which browsers do you support?",
    a: "Chrome, Edge, Brave, and Arc install Speqify from the Chrome Web Store, and Firefox 140 or later from Firefox Add-ons. Opera works too, from the package on GitHub that you load yourself. Safari is planned.",
  },
  {
    q: "Can I use Speqify on internal apps?",
    a: "Yes. Speqify works on any page you can open, including localhost, staging environments, and intranet apps behind SSO.",
  },
  {
    q: "Where do my tracker keys live?",
    a: "Only in your browser's local storage. There is no Speqify account and no server; your tracker token (or your GitHub sign-in) is only ever sent to your tracker, with the issues you create.",
  },
  {
    q: "Do I need an account?",
    a: "No. Speqify works straight out of the install. You paste your own tracker API key and everything stays in your browser.",
  },
  {
    q: "Can my own AI agent write the issues?",
    a: "Yes. Install the small Speqify connector in Claude Code, Codex, Claude Desktop or another MCP client (one command from Settings → Voice & AI). Record your bugs, then ask the agent to file them: it reads each transcribed note, the page details, the screenshot and frames from the recording, and sends Speqify the issue. You review it, or let Speqify create it right away. What the agent reads goes to its AI provider, under your agent's own account and plan.",
  },
  {
    q: "Is it free? What does it cost?",
    a: "It's free — there are no paid tiers and no accounts. Speqify is open source under the MIT license, so it's $0 forever. Run the models locally at no cost, or bring your own API key for a cloud endpoint.",
  },
  {
    q: "Is Speqify open source?",
    a: "Yes. The extension, the shared core, and the UI are all on GitHub under the MIT license. Read the code, audit it, fork it, self-host it, or open a pull request.",
  },
];
