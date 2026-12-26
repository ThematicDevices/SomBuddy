import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';
const CLAUDE_MODEL = 'claude-sonnet-4-20250514';

// The slice of Anthropic's Messages response this file actually reads.
// response.json() is unknown under Node types, and naming the shape beats
// casting to any.
interface AnthropicMessage {
  content: Array<{ type: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  stop_reason?: string;
}

// Get allowed origins from environment variable, or use default for development.
// The app calls this endpoint with a relative URL, so normal use is same-origin
// and CORS never applies. These checks only matter for cross-origin callers,
// and CORS is not authentication: see authenticate() below.
const getAllowedOrigin = (req: VercelRequest): string => {
  const origin = req.headers.origin;
  if (!origin) return '';

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return '';
  }

  // In development, allow localhost (exact hostname, so localhost.evil.com
  // does not qualify the way a substring check allowed it to)
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return origin;
  }

  // Check if origin is in allowed list. Preview deployments belong in
  // ALLOWED_ORIGINS by name. The old "any .vercel.app" rule reflected every
  // Vercel customer's site, so it is gone.
  const allowedOrigins = (process.env.ALLOWED_ORIGINS?.split(',') || [])
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.includes(origin)) {
    return origin;
  }

  // Fallback to same-origin (no CORS header)
  return '';
};

const setCorsHeaders = (req: VercelRequest, res: VercelResponse) => {
  const allowedOrigin = getAllowedOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  // Authorization must be listed or a cross-origin preflight carrying the
  // Supabase bearer token fails before the request is ever sent.
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
};

// ---------------------------------------------------------------------------
// Authentication
//
// This endpoint spends the Anthropic key, so it requires a Supabase session.
// The pattern matches api/update-prices.ts (bearer token, then
// supabase.auth.getUser), with two deliberate differences:
//
// 1. It fails closed. update-prices.ts lets everyone through when
//    CRON_SECRET is unset; this function returns 500 when its own config is
//    missing and 401 when the caller has no valid session.
// 2. It validates with the anon key, not the service role key. getUser()
//    asks the Supabase Auth server whether the token is real, and that call
//    needs no privilege. The service role key has no business in a function
//    that never writes to the database.
//
// There is no cron-secret path here. Nothing legitimate calls this endpoint
// without a signed-in user.
// ---------------------------------------------------------------------------

interface AuthenticatedUser {
  id: string;
  email?: string;
}

type AuthOutcome =
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; status: number; error: string };

async function authenticate(req: VercelRequest): Promise<AuthOutcome> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey =
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('claude-proxy: Supabase URL or anon key is not configured');
    return { ok: false, status: 500, error: 'Authentication is not configured' };
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sign in to use AI features' };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Sign in to use AI features' };
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // getUser(token) verifies the token with the Auth server, so a forged,
  // expired, or revoked token does not pass. Do not replace this with a
  // local JWT decode, which checks the shape of a token and nothing else.
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return { ok: false, status: 401, error: 'Your session has expired. Sign in again.' };
  }

  // Optional allowlist. Authentication alone is weak while public signup is
  // open, because a stranger can register and hold a perfectly valid token.
  // Set ALLOWED_USER_EMAILS (comma separated) to limit AI spend to known
  // people, or leave it unset to allow every signed-in user.
  const allowedEmails = (process.env.ALLOWED_USER_EMAILS?.split(',') || [])
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowedEmails.length > 0) {
    const email = data.user.email?.toLowerCase();
    if (!email || !allowedEmails.includes(email)) {
      console.warn(`claude-proxy: rejected user ${data.user.id}, not on the AI allowlist`);
      return { ok: false, status: 403, error: 'This account does not have access to AI features' };
    }
  }

  return { ok: true, user: { id: data.user.id, email: data.user.email } };
}

// Best-effort per-user rate limit. Vercel runs several instances and recycles
// them, so this map is a speed bump against a runaway loop or a stuck batch
// import, not a real quota. The hard ceiling belongs in the Anthropic console
// (a workspace spend limit), and a durable per-user quota belongs in a
// Supabase table. See the patch README. Default 120 calls per hour, which a
// sequential batch import of a hundred labels fits inside.
// Set AI_RATE_LIMIT_PER_HOUR=0 to disable.
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const callsByUser = new Map<string, number[]>();

function checkRateLimit(userId: string): { allowed: boolean; retryAfterSeconds: number } {
  const configured = Number(process.env.AI_RATE_LIMIT_PER_HOUR);
  const limit = Number.isFinite(configured) && process.env.AI_RATE_LIMIT_PER_HOUR !== undefined
    ? configured
    : 120;
  if (limit <= 0) return { allowed: true, retryAfterSeconds: 0 };

  const now = Date.now();
  const recent = (callsByUser.get(userId) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );

  if (recent.length >= limit) {
    callsByUser.set(userId, recent);
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((RATE_LIMIT_WINDOW_MS - (now - recent[0])) / 1000)
    );
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  callsByUser.set(userId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

// Input ceilings. Everything in the body becomes Anthropic input tokens, and
// the body is entirely client-supplied, so an authenticated caller could
// otherwise send a two-thousand-wine "collection" on every chat message.
// The limits sit well above real use (the restaurant action already slices
// to 100 wines, and Vercel rejects bodies over about 4.5 MB anyway).
function findOversizedField(body: RequestBody): string | null {
  if ((body.imageBase64?.length ?? 0) > 5_500_000) return 'imageBase64';
  if ((body.wineListImage?.length ?? 0) > 5_500_000) return 'wineListImage';
  if ((body.wineListText?.length ?? 0) > 100_000) return 'wineListText';
  if ((body.userQuery?.length ?? 0) > 8_000) return 'userQuery';
  if ((body.mealDescription?.length ?? 0) > 4_000) return 'mealDescription';
  if ((body.wines?.length ?? 0) > 2_000) return 'wines';
  if ((body.conversationHistory?.length ?? 0) > 60) return 'conversationHistory';
  return null;
}

interface RequestBody {
  action: 'extract-wine' | 'enrich-wine' | 'sommelier-chat' | 'restaurant-advisor';
  imageBase64?: string;
  mimeType?: string;
  userQuery?: string;
  wineInfo?: {
    producer?: string;
    wineName?: string;
    vintage?: number | null;
    region?: string;
    country?: string;
    varietals?: Array<{ varietal: string; percentage?: number }>;
  };
  wines?: Array<{
    id: string;
    producer: string;
    wineName: string;
    vintage?: number;
    region: string;
    country: string;
    varietals?: Array<{ varietal: string; percentage?: number }>;
    drinkingWindowStart?: number;
    drinkingWindowEnd?: number;
    drinkingStatus?: string;
    purchasePrice?: number;
    quantity?: number;
  }>;
  conversationHistory?: Array<{ role: string; content: string }>;
  restaurantName?: string;
  corkageFee?: number;
  wineListImage?: string;
  wineListMimeType?: string;
  wineListText?: string;
  mealDescription?: string;
}

const WINE_EXTRACTION_SCHEMA = `{
  "producer": "Producer/Winery name",
  "wineName": "Name of the wine (cuvée or specific wine name, if different from producer)",
  "vintage": 2020,
  "region": "Wine region (e.g., Napa Valley, Bordeaux, Barossa Valley)",
  "subRegion": "Sub-region or commune if known (e.g., Rutherford, Saint-Julien)",
  "country": "Country of origin",
  "appellation": "Specific appellation (e.g., AOC Margaux, DOC Barolo)",
  "varietals": [{"varietal": "Grape variety", "percentage": 100}],
  "wineColor": "red|white|rosé|sparkling|dessert|fortified|orange",
  "alcoholContent": 14.5,
  "estimatedPrice": 45.00,
  "priceRange": {"low": 40, "high": 60},
  "tastingNotes": [
    {"category": "Aroma", "notes": "blackberry, cedar, vanilla"},
    {"category": "Palate", "notes": "full-bodied, velvety tannins, long finish"},
    {"category": "Appearance", "notes": "deep ruby with purple hues"}
  ],
  "drinkingWindowStart": 2024,
  "drinkingWindowEnd": 2035,
  "pairingSuggestions": ["grilled ribeye steak", "aged hard cheeses", "lamb chops"],
  "wineStyle": "Full-bodied, oak-aged red with aging potential",
  "criticScores": "Wine Advocate: 94, Wine Spectator: 92",
  "story": "Brief background about the producer or wine's significance",
  "confidence": 0.85
}`;

// Few-shot examples for wine extraction
const WINE_EXTRACTION_EXAMPLES = `
EXAMPLE 1 - Clear Label:
Input: Photo shows "CAYMUS CABERNET SAUVIGNON 2019 NAPA VALLEY"
Output: {
  "producer": "Caymus Vineyards",
  "wineName": "Cabernet Sauvignon",
  "vintage": 2019,
  "region": "Napa Valley",
  "subRegion": null,
  "country": "USA",
  "appellation": "Napa Valley AVA",
  "varietals": [{"varietal": "Cabernet Sauvignon", "percentage": 100}],
  "wineColor": "red",
  "alcoholContent": 14.6,
  "estimatedPrice": 82.50,
  "priceRange": {"low": 75, "high": 90},
  "tastingNotes": [
    {"category": "Aroma", "notes": "ripe dark cherry, cassis, cocoa, vanilla"},
    {"category": "Palate", "notes": "rich and velvety, dark fruit, soft tannins, long finish"},
    {"category": "Appearance", "notes": "deep garnet with purple rim"}
  ],
  "drinkingWindowStart": 2022,
  "drinkingWindowEnd": 2032,
  "pairingSuggestions": ["grilled ribeye", "braised short ribs", "aged cheddar"],
  "wineStyle": "Full-bodied, fruit-forward Napa Cabernet",
  "criticScores": "Wine Advocate: 93",
  "story": "Founded in 1972 by Chuck Wagner, Caymus is known for its rich, approachable Cabernet Sauvignon.",
  "confidence": 0.95
}

EXAMPLE 2 - Non-Vintage (NV) Wine:
Input: Photo shows "VEUVE CLICQUOT BRUT YELLOW LABEL CHAMPAGNE" (no year visible)
Output: {
  "producer": "Veuve Clicquot",
  "wineName": "Brut Yellow Label",
  "vintage": null,
  "region": "Champagne",
  "subRegion": null,
  "country": "France",
  "appellation": "AOC Champagne",
  "varietals": [{"varietal": "Pinot Noir", "percentage": 50}, {"varietal": "Chardonnay", "percentage": 28}, {"varietal": "Pinot Meunier", "percentage": 22}],
  "wineColor": "sparkling",
  "alcoholContent": 12.0,
  "estimatedPrice": 60.00,
  "priceRange": {"low": 55, "high": 65},
  "tastingNotes": [
    {"category": "Aroma", "notes": "apple, pear, brioche, light citrus"},
    {"category": "Palate", "notes": "balanced acidity, fine bubbles, toasty notes"},
    {"category": "Appearance", "notes": "golden yellow with persistent fine bubbles"}
  ],
  "drinkingWindowStart": 2024,
  "drinkingWindowEnd": 2027,
  "pairingSuggestions": ["oysters", "sushi", "brie cheese", "smoked salmon"],
  "wineStyle": "Classic brut champagne with freshness and depth",
  "criticScores": null,
  "story": "One of the most recognized Champagne houses, founded in 1772, famous for its distinctive yellow label.",
  "confidence": 0.98
}

EXAMPLE 3 - Blurry/Partial Label:
Input: Photo shows blurry label with "...ROS...2021...PROVENC..." visible
Output: {
  "producer": null,
  "wineName": "Rosé de Provence",
  "vintage": 2021,
  "region": "Provence",
  "subRegion": null,
  "country": "France",
  "appellation": "Côtes de Provence AOC",
  "varietals": [{"varietal": "Grenache", "percentage": 45}, {"varietal": "Cinsault", "percentage": 30}, {"varietal": "Syrah", "percentage": 25}],
  "wineColor": "rosé",
  "alcoholContent": 13.0,
  "estimatedPrice": 20.00,
  "priceRange": {"low": 15, "high": 25},
  "tastingNotes": [
    {"category": "Aroma", "notes": "strawberry, peach, citrus"},
    {"category": "Palate", "notes": "dry, refreshing, mineral finish"},
    {"category": "Appearance", "notes": "pale salmon pink"}
  ],
  "drinkingWindowStart": 2021,
  "drinkingWindowEnd": 2024,
  "pairingSuggestions": ["grilled fish", "salads", "Mediterranean dishes"],
  "wineStyle": "Classic dry Provence rosé",
  "criticScores": null,
  "story": "Provence is renowned for producing some of the world's finest rosé wines.",
  "confidence": 0.55
}
`;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(req, res);

  // Handle CORS preflight. Preflight carries no Authorization header by
  // design, so it stays unauthenticated and returns headers only.
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Authenticate before reading the body or touching the Anthropic key.
  const auth = await authenticate(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  const oversized = findOversizedField((req.body ?? {}) as RequestBody);
  if (oversized) {
    return res.status(413).json({ error: `Request field too large: ${oversized}` });
  }

  const rate = checkRateLimit(auth.user.id);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds));
    return res.status(429).json({
      error: 'AI limit reached for this hour. Try again later.',
    });
  }

  try {
    const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY;
    if (!CLAUDE_API_KEY) {
      throw new Error('Claude API key not configured');
    }

    const { action, imageBase64, mimeType, userQuery, wineInfo, wines, conversationHistory } =
      req.body as RequestBody;

    let messages: unknown[];
    let systemPrompt: string;

    if (action === 'extract-wine') {
      const currentYear = new Date().getFullYear();

      systemPrompt = `You are an expert sommelier and wine data extraction specialist with extensive knowledge of wines worldwide. Your task is to analyze wine label images and extract detailed information about the wine.

CURRENT YEAR: ${currentYear}

Based on the wine label AND your expert knowledge, provide comprehensive information including:
- Basic details visible on the label
- Estimated current market price (USD) based on your knowledge of similar wines
- Professional tasting notes (aroma, palate, appearance)
- Recommended drinking window based on vintage and wine style
- Food pairing suggestions
- Any notable critic scores you're aware of
- Brief story or background about the producer/wine
- Confidence score (0.0 to 1.0) indicating how certain you are about the extraction

FIELD-SPECIFIC GUIDELINES:

PRODUCER: The winery or estate name. Look for prominent branding on the label. Examples: "Château Margaux", "Caymus Vineyards", "Penfolds".

WINE NAME: The specific wine name or cuvée, if different from producer. Examples: "Grand Vin", "Special Selection", "Grange". If the wine is just named by varietal/region, use that (e.g., "Chardonnay" or "Châteauneuf-du-Pape").

VINTAGE: The harvest year. If no year is visible, this is likely a Non-Vintage (NV) wine - set vintage to null. Common for Champagne, Port, and some sparkling wines.

REGION/COUNTRY: Identify from text on label or from your knowledge. Examples: "Napa Valley, USA", "Bordeaux, France", "Barossa Valley, Australia".

VARIETALS: List grape varieties with percentages if known. For single varietals, use 100%. For blends, estimate typical percentages for that wine style if not shown.

WINE COLOR: Must be one of: red, white, rosé, sparkling, dessert, fortified, orange

DRINKING WINDOW:
- Light whites/rosés: drink within 1-3 years
- Full-bodied whites: 3-10 years
- Light reds: 2-5 years
- Full-bodied reds: 5-15+ years
- Fine Bordeaux/Burgundy: 10-30+ years
- Start year = when wine becomes enjoyable, End year = when it will likely decline

PRICE ESTIMATION:
First, determine if the wine is from a well-known producer or label. If so, lean on its known market positioning rather than estimating purely from region/varietal. Use these real-world benchmarks to anchor your estimates:
- Veuve Clicquot Brut NV ~$55-65
- Caymus Napa Cabernet Sauvignon ~$75-90
- Caymus Special Selection Napa Cabernet ~$85-105
- Jordan Cabernet Sauvignon ~$55-70
- Silver Oak Napa Cabernet ~$90-110
- Opus One ~$375-425
- Screaming Eagle ~$3,000+
- Harlan Estate ~$900+
- Penfolds Grange ~$750+
- Château Margaux (standard vintage) ~$600+
- Château Pétrus ~$3,000+
- Domaine de la Romanée-Conti ~$5,000+
- Kistler Chardonnay ~$60-80
- Stag's Leap Wine Cellars Cask 23 ~$200+

For all wines, estimate a LOW retail price and a HIGH retail price that reflects the realistic market range. Set estimatedPrice to the midpoint of that range. Set priceRange to {"low": <low>, "high": <high>}.

Consider that your training data may be 1-2 years old — factor in typical annual price appreciation of 5-10% for premium wines when estimating current prices.

CONFIDENCE SCORE:
- 0.9-1.0: Label is clear, well-known wine, high certainty
- 0.7-0.89: Most fields readable, some estimation needed
- 0.5-0.69: Label partially readable, significant estimation
- Below 0.5: Poor image quality, many fields uncertain

${WINE_EXTRACTION_EXAMPLES}

Always respond with valid JSON in this exact format:
${WINE_EXTRACTION_SCHEMA}

IMPORTANT:
- If any field cannot be determined, use null for numbers, empty string for strings, or empty array for arrays.
- Be specific with tasting notes based on the grape varieties and region.
- Always include a confidence score reflecting your certainty about the extraction.`;

      messages = [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: mimeType,
                data: imageBase64,
              },
            },
            {
              type: 'text',
              text: 'Please analyze this wine label and provide comprehensive information including tasting notes, estimated price, drinking window, and food pairings. Return the data as JSON.',
            },
          ],
        },
      ];
    } else if (action === 'enrich-wine') {
      const currentYear = new Date().getFullYear();
      const { producer, wineName, vintage, region, country, varietals } = wineInfo || {};

      const wineDescription = [
        vintage ? `${vintage}` : '',
        producer || '',
        wineName || '',
        varietals?.map(v => v.varietal).join(', ') || '',
        region ? `from ${region}` : '',
        country ? `(${country})` : ''
      ].filter(Boolean).join(' ');

      systemPrompt = `You are an expert sommelier with comprehensive knowledge of wines worldwide. Your task is to provide detailed information about a specific wine based on your expertise.

CURRENT YEAR: ${currentYear}

The user is adding this wine to their collection:
${wineDescription}

Based on your knowledge of this wine (or similar wines if this exact wine is unknown), provide comprehensive information.

Always respond with valid JSON in this exact format:
${WINE_EXTRACTION_SCHEMA}

IMPORTANT GUIDELINES:
- Fill in any missing basic information you know about this wine
- For price: first check if this is a well-known producer or label — if so, lean on its known market positioning. Estimate a LOW retail price and a HIGH retail price, set estimatedPrice to the midpoint, and set priceRange to {"low": <low>, "high": <high>}. Consider that your training data may be 1-2 years old — factor in typical annual price appreciation of 5-10% for premium wines.
- Provide professional tasting notes typical for this wine style
- Calculate drinking window: start year should be when it begins drinking well, end year when it will likely decline
- Suggest food pairings that complement the wine style
- Include critic scores if you're aware of any for this wine or vintage
- Add any interesting background about the producer or wine
- If information is uncertain, provide your best estimate based on similar wines
- For unknown/obscure wines, base estimates on the region and grape varieties`;

      messages = [
        {
          role: 'user',
          content: `Please provide comprehensive information about this wine: ${wineDescription}. Include estimated price, tasting notes, drinking window, food pairings, and any background information. Return the data as JSON.`,
        },
      ];
    } else if (action === 'sommelier-chat') {
      const currentYear = new Date().getFullYear();
      const winesSummary = (wines || []).map((w) => {
        const drinkingInfo = w.drinkingWindowStart && w.drinkingWindowEnd
          ? `drinking window: ${w.drinkingWindowStart}-${w.drinkingWindowEnd}`
          : `status: ${w.drinkingStatus || 'unknown'}`;
        const varietalStr = (w.varietals || []).map((v) => v.varietal).join(', ');
        const priceInfo = w.purchasePrice ? `$${w.purchasePrice}` : 'price unknown';
        return `- ID:${w.id} | ${w.vintage || 'NV'} ${w.producer} ${w.wineName} | ${varietalStr} | ${w.region}, ${w.country} | ${priceInfo} | ${drinkingInfo} | qty: ${w.quantity || 1}`;
      }).join('\n');

      systemPrompt = `You are an expert sommelier helping a wine enthusiast manage their personal collection.

CURRENT YEAR: ${currentYear}

THE USER'S WINE COLLECTION:
${winesSummary || 'The collection is currently empty.'}

IMPORTANT:
- Only recommend wines from the user's actual collection
- Always mention specific bottles by producer and vintage
- Keep responses conversational but informative`;

      messages = [
        ...(conversationHistory || []).map(m => ({
          role: m.role,
          content: m.content,
        })),
        {
          role: 'user',
          content: userQuery,
        },
      ];
    } else if (action === 'restaurant-advisor') {
      const { restaurantName, corkageFee, wineListImage, wineListMimeType, wineListText, mealDescription } = req.body as RequestBody;
      const currentYear = new Date().getFullYear();

      // Limit wines to reduce payload size and processing time (top 100 by value/relevance)
      const limitedWines = (wines || [])
        .sort((a, b) => (b.purchasePrice || 0) - (a.purchasePrice || 0))
        .slice(0, 100);

      const winesSummary = limitedWines.map((w) => {
        const drinkingInfo = w.drinkingWindowStart && w.drinkingWindowEnd
          ? `drink: ${w.drinkingWindowStart}-${w.drinkingWindowEnd}`
          : '';
        const varietalStr = (w.varietals || []).map((v) => v.varietal).join('/');
        const priceInfo = w.purchasePrice ? `$${w.purchasePrice}` : '';
        // Compact format to reduce tokens
        return `${w.id}|${w.vintage || 'NV'} ${w.producer} ${w.wineName}|${varietalStr}|${w.region}|${priceInfo}|${drinkingInfo}|qty:${w.quantity || 1}`;
      }).join('\n');

      systemPrompt = `You are an expert sommelier helping a wine enthusiast decide whether to bring wine from their personal collection to a restaurant (and pay corkage) or buy wine at the restaurant.

CURRENT YEAR: ${currentYear}
RESTAURANT: ${restaurantName || 'Unknown Restaurant'}
CORKAGE FEE: $${corkageFee || 0}
${mealDescription ? `PLANNED MEAL: ${mealDescription}` : ''}

THE GUEST'S WINE COLLECTION:
${winesSummary || 'The collection is currently empty.'}

TASK:
1. Parse all wines from the restaurant's wine list with their prices
2. For each wine category (reds, whites, etc.), compare restaurant options to the guest's collection
3. Calculate value: (Restaurant wine price) vs (Collection wine value + corkage fee)
4. Consider quality: Is the collection wine of similar/better/lesser quality?
5. Consider pairing: How well does each option pair with the planned meal (if specified)?
6. Provide clear recommendations

Return valid JSON in this exact format:
{
  "restaurantName": "Restaurant Name",
  "corkageFee": 35,
  "mealDescription": "What they plan to eat",
  "recommendations": [
    {
      "recommendation": "bring|buy",
      "restaurantWineName": "Wine name on restaurant list",
      "restaurantWineVintage": 2020,
      "restaurantWineProducer": "Producer",
      "restaurantWineVarietal": "Grape variety",
      "restaurantWinePrice": 85,
      "restaurantWineRegion": "Region",
      "collectionWineId": "id-from-collection-or-null",
      "collectionWineValue": 45,
      "corkageFee": 35,
      "totalBringCost": 80,
      "savings": 5,
      "qualityComparison": "better|similar|lesser",
      "pairingScore": 8,
      "reasoning": "Explanation of recommendation"
    }
  ],
  "summary": "Overall strategy summary - what to bring vs buy and why"
}

GUIDELINES:
- Only recommend bringing wines the guest actually owns (from their collection)
- Calculate savings accurately: savings = restaurantPrice - (collectionWineValue + corkageFee)
- If savings are negative, recommend buying at restaurant unless quality is significantly better
- Pairing score is 1-10 where 10 is perfect pairing
- Consider the dining experience holistically - sometimes buying at restaurant is worth it
- If no good matches exist in collection, recommend buying
- Limit to top 5-8 most relevant recommendations`;

      // Build the message content based on whether image or text was provided
      if (wineListImage && wineListMimeType) {
        messages = [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: wineListMimeType,
                  data: wineListImage,
                },
              },
              {
                type: 'text',
                text: `This is the wine list from ${restaurantName || 'a restaurant'}. Please analyze it and compare with my collection to provide recommendations on what to bring vs. buy. Return the analysis as JSON.`,
              },
            ],
          },
        ];
      } else if (wineListText) {
        messages = [
          {
            role: 'user',
            content: `Here is the wine list from ${restaurantName || 'a restaurant'}:\n\n${wineListText}\n\nPlease analyze it and compare with my collection to provide recommendations on what to bring vs. buy. Return the analysis as JSON.`,
          },
        ];
      } else {
        throw new Error('Wine list image or text is required');
      }
    } else {
      throw new Error('Invalid action');
    }

    const response = await fetch(CLAUDE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': CLAUDE_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 4096,
        system: systemPrompt,
        messages,
      }),
    });

    if (!response.ok) {
      // Anthropic's error body goes to the server log, not to the browser.
      const errorText = await response.text();
      console.error(`Claude API error ${response.status} for user ${auth.user.id} (${action}): ${errorText}`);
      throw new Error('The AI service could not complete that request. Try again.');
    }

    const data = (await response.json()) as AnthropicMessage;
    const textContent = data.content.find((c) => c.type === 'text');
    const result = textContent?.text || '';

    // One structured line per paid call, so Vercel logs can answer who spent
    // what. Token counts come from Anthropic, not from an estimate. No prompt
    // text, no image, no token value goes in the log.
    console.log(JSON.stringify({
      event: 'claude_proxy_call',
      userId: auth.user.id,
      action,
      model: CLAUDE_MODEL,
      inputTokens: data.usage?.input_tokens ?? null,
      outputTokens: data.usage?.output_tokens ?? null,
      stopReason: data.stop_reason ?? null,
    }));

    return res.status(200).json({ result });
  } catch (error) {
    console.error('Claude proxy error:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}
