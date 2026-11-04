/**
 * Shapes of the API's JSON responses. Results are the plain objects the API
 * returns, so a field the API adds later is still there at runtime.
 */

/** How many posts support a viewpoint, by kind of source. */
export interface SupportBySource {
  media: number;
  socials: number;
  /** First-hand, on-the-ground reports. */
  iwitness: number;
}

/** One position people hold about a story. */
export interface Viewpoint {
  viewpoint_id: string;
  label: string;
  summary: string | null;
  support_count: number;
  support_by_source: SupportBySource;
  /** 0-1: how well sourced the viewpoint is. */
  confidence: number | null;
  is_alpha: boolean;
}

/** How a call was paid. Attached by the API to every paid response. */
export interface PaymentInfo {
  /** `"enforced"` or `"preview"`. */
  status?: string;
  scheme?: string;
  network?: string;
  networks?: string[];
  pay_to?: string;
  asset?: string;
  facilitator?: string;
  prices_usd?: Record<string, number>;
  charged_events?: number;
  /** API key calls: `"trial"`, `"credits"` or `"internal"`. */
  plan?: string;
  /** Trial calls left, when paid by a trial key. */
  trial?: Record<string, unknown>;
  /** `charged_usd` and `balance_usd`, when paid by credits. */
  credits?: Record<string, unknown>;
}

/** One story split into the viewpoints being expressed about it. */
export interface Quorum {
  quorum_id: string;
  headline: string;
  summary: string | null;
  category: string | null;
  countries: string[];
  support_count: number;
  confidence: number | null;
  is_alpha: boolean;
  updated_at: string | null;
  viewpoints: Viewpoint[];
  article_url: string;
  /** Only on the result of `quorum(id)`. */
  payment?: PaymentInfo;
}

/** A signal ahead of the wider press. */
export interface AlphaEvent {
  id: string;
  type: "alpha.created";
  cursor: string;
  country: string | null;
  lat: number | null;
  lon: number | null;
  alpha_kind: string | null;
  alpha_score: number | null;
  rationale: string | null;
  detected_at: string | null;
  /** The quorum behind the story, when one exists. */
  quorum: Quorum | null;
}

/** A news article with the quorums related to it. */
export interface NewsEvent {
  /** Pass it to `article(id)` / `getArticle`. */
  id: string;
  type: "news.created";
  cursor: string;
  title: string;
  summary: string | null;
  countries: string[];
  updated_at: string | null;
  quorums: Quorum[];
  article_url: string;
}

/** One news article and the quorums on it. */
export interface Article {
  article_id: string;
  title: string;
  summary: string | null;
  category: string | null;
  countries: string[];
  updated_at: string | null;
  quorums: Quorum[];
  article_url: string;
  payment?: PaymentInfo;
}

/** A page of `quorums()` (and the shape of `sample()`). */
export interface QuorumPage {
  stream: "quorum";
  filter: Record<string, unknown>;
  quorums: Quorum[];
  /** Pass back as `cursor` for older results; null on the last page. */
  next_cursor: string | null;
  payment?: PaymentInfo;
}

/** A page of `events({ stream: "alpha" })`. */
export interface AlphaPage {
  stream: "alpha";
  filter: Record<string, unknown>;
  events: AlphaEvent[];
  next_cursor: string | null;
  charged_events: number;
  payment?: PaymentInfo;
}

/** A page of `events({ stream: "news" })`. */
export interface NewsPage {
  stream: "news";
  filter: Record<string, unknown>;
  events: NewsEvent[];
  next_cursor: string | null;
  charged_events: number;
  payment?: PaymentInfo;
}

/** The free catalog: streams, routes, prices and the ways to pay. */
export interface Catalog {
  service?: string;
  differentiator?: string;
  streams?: Array<Record<string, unknown>>;
  routes?: Array<Record<string, unknown>>;
  filters?: string[];
  access?: Array<Record<string, unknown>>;
  docs?: string;
  landing?: string;
  payment?: Record<string, unknown>;
}

export type Stream = "alpha" | "news";
