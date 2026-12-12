/* Every publik-facing string in one place (R21 §4 copy, contract §1 copy
   rule). Rules: the provider is always "publik API"; dollars, never tokens,
   never a made-up unit; the rate is stated, never an hourly figure; a
   starter amount the mint reply carries is rendered from the server, never
   hardcoded. The first credit is named in words, never with an amount: its
   amount is publik's rule, not the app's. */

/* Bump together with server/publik.mjs DISCLOSURE_VERSION when this changes. */
export const DISCLOSURE_VERSION = 2;

export const PUBLIK_TERMS_URL = "https://publikhq.com/terms#api";
export const PUBLIK_PRICING_URL = "https://publikhq.com/developers#plans";
export const PUBLIK_DASHBOARD_URL = "https://publikhq.com/dashboard/api";

/* The ONE justification for charging (contract §12; the site's
   lib/publik-api/why-it-costs.ts holds the same argument). Every surface that
   mentions money — the first-run card, the settings card, the low-balance
   banner — renders this sentence and nothing invented. */
export const whyItCosts =
  "A provider charges for every request the app makes; publik pays that bill and passes it on at half the provider's list price. Nothing is charged behind your back — usage only draws from your publik balance: a first credit, a plan or a pack you choose to buy.";

/* publik API policy. Nov 15 2026: there is no link starter any more (the
   old "free use once you link" amount was false from then on; blind test r2,
   problem 2).
   Dec 12 2026 (founder): a NEW user of NitroAI gets a first credit, one time,
   when the computer is linked to the publik account (publik's "first credit
   for new users" rule; publik sets the amount). The other free offer is the
   7-day free trial, and it needs a card. A new computer starts at $0.00.
   These two phrases are the only way the app names them. */
export const FIRST_CREDIT = "a first credit, one time, for a new NitroAI user";
export const FREE_TRIAL = "the 7-day free trial (a card is needed)";

/* The plan CTA (contract §12.1–12.2). A starter amount from the mint reply is
   always rendered from the server; `starterLine` only shapes it. */
export const cta = {
  cardTitle: "publik API is set up on this computer",
  /* "<amount> of free use" — `amount` is rendered from a starter_micros above 0
     (a mint already bound to a publik account, or an install minted before
     migration 0059). */
  starterLine: (amount: string) => `${amount} of free use`,
  /* The balance line of an unlinked computer at $0.00. */
  zeroStarterLine: "$0.00 · link this computer to your publik account",
  /* $0.00 with no claim link to offer. */
  zeroBalanceLine: "Your balance starts at $0.00.",
  /* The mint reply carried no amount at all. */
  starterUnknown: `Linking your publik account gives ${FIRST_CREDIT}.`,
  linkLabel: "Link this computer & pick a plan",
  laterLabel: "Later",
  laterHint: "Pick a plan any time in Settings.",
  /* Under "Later" while this computer is unlinked at $0.00. */
  laterHintUnlinked:
    `At $0.00, publik API can't answer requests. Link this computer (${FIRST_CREDIT}), start ${FREE_TRIAL}, add a plan or pack, or use your own key. You can do this any time in Settings.`,
  /* After the one press: the claim page is already open in the browser. */
  linkOpenedLine: "publikhq.com is open in your browser. Press \"Link this computer\" there. NitroAI goes on by itself when this computer is linked.",
  linkAgainLabel: "Open the link page again",
  pickPlanLabel: "Pick a plan",
  managePlanLabel: "Manage plan",
  whyLabel: "Why it costs money",
  /* Low starter banner: "<left> of your <total> free use is left." Only an
     install minted before migration 0059 still has an unlinked starter; a new
     one starts at $0.00, so starterIsLow() never fires for it. */
  lowStarter: (left: string, total: string) => `${left} of your ${total} free use is left. Link this computer and pick a plan to keep going.`,
  lowStarterLink: "Link this computer & pick a plan",
  dismissLabel: "Dismiss",
};

/* The first-run card when the Sign in with publik gate has already linked
   this computer (blind test r2, problem 9): the balance and one Start
   button; the plan offer only when nothing is left to spend. */
export const linked = {
  title: "This computer is linked to your publik account.",
  balance: (amount: string) => `${amount} left`,
  plan: (label: string) => `Your plan: ${label}`,
  startLabel: "Start",
  empty: `Nothing is left to spend. Start ${FREE_TRIAL}, or add a plan or pack. You can also run NitroAI free on this computer: Settings > AI Engine > Other ways to run NitroAI > Fully local.`,
  addPlanLabel: "Add a plan or pack",
  laterLabel: "Later",
};

export const disclosure = {
  title: "NitroAI uses publik API",
  intro:
    "NitroAI needs an AI model to work. By default it runs on publik API, so you don't need a key of your own.",
  costHeading: "Cost.",
  cost:
    `Every request is priced per use at 50% of the model's published list price, from your publik balance. A new computer starts at $0.00. Linking this computer to your publik account gives ${FIRST_CREDIT}. After that, ${FREE_TRIAL}, a plan, a pack or your own key pays for use. Most people spend under $2 a month. Settings shows your balance and the cost of the last request; publikhq.com shows every charge.`,
  dataHeading: "Where your prompts go.",
  data:
    "Your prompts go through publik's servers to a shared model account. publik does not keep your prompts after the reply and never trains on them; the model provider may retain them briefly for abuse monitoring. You can switch to your own key at any time in Settings.",
  continueLabel: "Continue with publik API",
  ownKeyLabel: "Use my own key instead",
  termsPrefix: "By continuing you agree to the",
  termsLink: "publik API terms",
};

/* Under "balance too low" (blind test r2, problem 14): the free way. */
export const localFree = {
  label: "Run NitroAI free on this computer",
  where: "(Settings > AI Engine > Other ways to run NitroAI > Fully local).",
};

/* publik first (founder, 2026-11-02): every other way to run the app sits
   below publik, in one section that starts closed. */
export const otherWays = {
  label: "Other ways to run NitroAI: your own key, or fully local",
  nowOwnKey: "Now running on your own key.",
  nowLocal: "Now running locally on this computer.",
  pickOne: "Pick one to switch away from publik API.",
};

export const settings = {
  engineIntro: "NitroAI runs on publik API: no key of your own needed. You pay per use from your publik balance.",
  /* The AI Engine intro matches the engine in use (blind verify: it said
     "NitroAI runs on publik API" while the user was on their own key). */
  engineIntroOwnKey: "NitroAI now runs on your own API key. Your AI provider bills you for it. publik API needs no key of your own.",
  engineIntroLocal: "NitroAI now runs locally on this computer, for free. publik API needs no key of your own.",
  engineIntroNone: "Set up publik API to run NitroAI with no key of your own. You pay per use from your publik balance.",
  readyTitle: "publik API is set up on this computer",
  useLabel: "Use publik API",
  rate: "Every request is priced per use at 50% of the model's published list price. Most people spend under $2 a month.",
  atCost: "Audio transcription, podcast voices and embeddings are passed through at cost.",
  data: "Your prompts go through publik's servers to a shared model account. publik does not keep your prompts after the reply and never trains on them.",
  addPlanLabel: "Add a plan or pack",
  pricingLabel: "How pricing works",
  ownKeyLabel: "Use my own key instead",
  disconnectLabel: "Disconnect publik API",
  forgetLabel: "Forget publik on this computer",
  reconnectLabel: "Reconnect",
  retryLabel: "Retry",
  exhaustedAnonymous:
    `publik API has no balance on this computer. Link this computer to your publik account (${FIRST_CREDIT}), start ${FREE_TRIAL}, pick a plan, or use your own key.`,
  exhaustedClaimed: "publik API needs a plan or pack.",
  disconnected: "publik API is disconnected. This computer was removed from your publik account.",
  unreachable: "publik API is unreachable right now. Nothing is being charged. Try again in a minute, or use your own key.",
  notSetUp: "publik API isn't set up on this computer yet.",
};
