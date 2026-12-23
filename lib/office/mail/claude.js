// Asks Claude, through Anthropic's own library. Needs ANTHROPIC_API_KEY.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-6";
// Dollars per million tokens and per search, from platform.claude.com on 2026-12-22.
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20, search: 0.01 };

export const claudeReady = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client;
// `timeout` covers the whole answer. There are no quick retries: the server stops
// after two minutes, and the Gmail script asks again a few minutes later anyway.
export async function askClaude({ system, user, schema, tools, effort = "medium", timeout = 70_000 }) {
  client ??= new Anthropic({ maxRetries: 0 });
  const until = Date.now() + timeout;
  const messages = [{ role: "user", content: user }];
  let cost = 0;
  const blocks = [];
  for (let turn = 0; turn < 3; turn++) {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If the model declines an email on safety grounds, the same call tries it
      // again on the model Anthropic recommends for that.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      output_config: { effort, format: { type: "json_schema", schema } },
      ...(tools ? { tools } : {}),
      messages,
    }, { timeout: Math.max(1000, until - Date.now()) });
    const u = res.usage;
    cost += ((u.input_tokens || 0) * PRICE.input + (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite
      + (u.cache_read_input_tokens || 0) * PRICE.cacheRead + (u.output_tokens || 0) * PRICE.output) / 1e6
      + (u.server_tool_use?.web_search_requests || 0) * PRICE.search;
    blocks.push(...res.content);
    // A long search hands the turn back part way; it carries on from there.
    if (res.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: res.content }); continue; }
    if (res.stop_reason !== "end_turn") throw new Error(`Claude stopped early (${res.stop_reason})`);
    return { answer: JSON.parse(blocks.filter((b) => b.type === "text").at(-1)?.text || "null"), blocks, cost };
  }
  throw new Error("Claude stopped early (pause_turn)");
}

// A problem with the account, not with this email: trying again won't help
// until somebody fixes it, so it is shown on the dashboard.
export function accountProblem(e) {
  const says = String(e?.message || "");
  if (e?.status === 401 || e?.status === 403) return "Claude didn't accept the dashboard's key. Ask the person who set up the dashboard to put in a new one.";
  if (/credit balance|billing/i.test(says)) return "The Claude account is out of credit. Add more at platform.claude.com, under Billing.";
  return null;
}

// Claude or Buildium being busy or down isn't this email's fault, so it doesn't
// use up one of its tries. Running out of time does, because that costs money.
export const isOutage = (e) => e?.status === 429 || e?.status >= 500
  || (e instanceof Anthropic.APIConnectionError && !(e instanceof Anthropic.APIConnectionTimeoutError))
  || /^(Buildium rate limit|Buildium .* failed: 5|fetch failed)/.test(e?.message || "");
