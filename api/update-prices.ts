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

interface Wine {
  id: string;
  producer: string;
  wine_name: string;
  vintage: number | null;
  region: string;
  country: string;
  varietals: Array<{ varietal: string; percentage?: number }>;
  estimated_value: number | null;
  user_id: string;
}

interface PriceUpdate {
  id: string;
  estimatedValue: number;
}

async function getWinePriceEstimate(
  wine: Wine,
  claudeApiKey: string
): Promise<number | null> {
  const wineDescription = [
    wine.vintage ? `${wine.vintage}` : '',
    wine.producer || '',
    wine.wine_name || '',
    wine.varietals?.map(v => v.varietal).join(', ') || '',
    wine.region ? `from ${wine.region}` : '',
    wine.country ? `(${wine.country})` : ''
  ].filter(Boolean).join(' ');

  const systemPrompt = `You are a wine pricing expert. Estimate the current retail market price (in USD) for the following wine. Consider Wine-Searcher typical retail prices, recent auction records, and the producer's market tier. If this is a well-known producer or label, lean on its known market positioning rather than estimating purely from region/varietal.

Estimate a LOW retail price and a HIGH retail price that reflects the realistic market range, then set estimatedPrice to the midpoint. Note that your training data may be 1-2 years old — factor in typical annual price appreciation of 5-10% for premium wines.

Return ONLY a JSON object with the format: {"estimatedPrice": 45.00, "priceRangeLow": 40, "priceRangeHigh": 60}. Be realistic and accurate.`;

  try {
    const response = await fetch(CLAUDE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': claudeApiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 256,
        system: systemPrompt,
        messages: [
          {
            role: 'user',
            content: `What is the current market price for: ${wineDescription}`,
          },
        ],
      }),
    });

    if (!response.ok) {
      console.error(`Claude API error for wine ${wine.id}: ${response.status}`);
      return null;
    }

    const data = (await response.json()) as AnthropicMessage;
    const textContent = data.content.find((c) => c.type === 'text');
    const result = textContent?.text || '';

    // Parse the JSON response
    const jsonMatch = result.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (typeof parsed.priceRangeLow === 'number' && typeof parsed.priceRangeHigh === 'number') {
        return (parsed.priceRangeLow + parsed.priceRangeHigh) / 2;
      }
      if (typeof parsed.estimatedPrice === 'number') {
        return parsed.estimatedPrice;
      }
    }

    return null;
  } catch (error) {
    console.error(`Error getting price for wine ${wine.id}:`, error);
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // PAUSED. This endpoint asks Claude to guess retail prices from training
  // data and writes the midpoint into wines.estimated_value with the service
  // role key, for every user, with no source, date, range, or confidence.
  // The cron is removed from vercel.json, and this guard also stops the
  // "refresh prices" button in src/pages/Collection.tsx, which otherwise
  // lets any signed-in user trigger a write across everyone's cellar. The
  // 24-hour cooldown on that button lives in localStorage, so it limits
  // nobody who clears it.
  //
  // Turning this back on is a deliberate act: set PRICE_UPDATES_ENABLED=true
  // in Vercel. Do that only after the fixes in the patch README are in, in
  // particular the date_modified column, which does not exist in
  // supabase/schema.sql. If production matches the schema, every update
  // below already errors, the error is swallowed, and the endpoint still
  // reports success after paying Anthropic for every wine.
  if (process.env.PRICE_UPDATES_ENABLED !== 'true') {
    return res.status(503).json({
      error: 'Price updates are paused',
      message:
        'Estimated values are not being refreshed. Purchase price is the number of record.',
    });
  }

  // This endpoint can be called by Vercel Cron, with a CRON_SECRET, or by an authenticated user JWT
  const authHeader = req.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;

  const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return res.status(500).json({ error: 'Supabase credentials not configured' });
  }

  // Initialize Supabase with service role key for admin access
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  const isVercelCron = !!cronSecret && authHeader === `Bearer ${cronSecret}`;
  let isAuthorized = isVercelCron;

  if (!isAuthorized && authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const { data: { user } } = await supabase.auth.getUser(token);
    if (user) {
      isAuthorized = true;
    }
  }

  // Fail closed. The old check allowed everyone through when CRON_SECRET
  // was unset, which meant a missing env var silently turned an endpoint
  // holding the service role key into a public one. Local development can
  // set CRON_SECRET in .env.local like production does.
  if (!isAuthorized) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY;

    if (!CLAUDE_API_KEY) {
      throw new Error('Claude API key not configured');
    }

    // Fetch all wines that need price updates
    const { data: wines, error: fetchError } = await supabase
      .from('wines')
      .select('id, producer, wine_name, vintage, region, country, varietals, estimated_value, user_id')
      .gt('quantity', 0) as { data: Wine[] | null; error: { message: string } | null }; // Only update wines that are still in collection
    // Cast above: the client has no generated Database type, so the row
    // shape comes from the Wine interface at the top of this file.

    if (fetchError) {
      throw new Error(`Failed to fetch wines: ${fetchError.message}`);
    }

    if (!wines || wines.length === 0) {
      return res.status(200).json({ message: 'No wines to update', updated: 0 });
    }

    console.log(`Updating prices for ${wines.length} wines...`);

    const updates: PriceUpdate[] = [];
    const batchSize = 5; // Process 5 wines at a time to avoid rate limits

    for (let i = 0; i < wines.length; i += batchSize) {
      const batch = wines.slice(i, i + batchSize);

      const batchResults = await Promise.all(
        batch.map(async (wine) => {
          const newPrice = await getWinePriceEstimate(wine, CLAUDE_API_KEY);
          if (newPrice !== null) {
            return { id: wine.id, estimatedValue: newPrice };
          }
          return null;
        })
      );

      updates.push(...batchResults.filter((u): u is PriceUpdate => u !== null));

      // Add a small delay between batches to avoid rate limiting
      if (i + batchSize < wines.length) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }

    // Update all wines with new prices
    for (const update of updates) {
      const { error: updateError } = await supabase
        .from('wines')
        .update({
          estimated_value: update.estimatedValue,
          date_modified: new Date().toISOString(),
        })
        .eq('id', update.id);

      if (updateError) {
        console.error(`Failed to update wine ${update.id}:`, updateError);
      }
    }

    const result = {
      message: 'Price update complete',
      totalWines: wines.length,
      updated: updates.length,
      timestamp: new Date().toISOString(),
    };

    console.log(result);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Price update error:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}
