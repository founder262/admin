// @ts-nocheck
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const normalizePlaceString = (value: string) =>
  (value || "")
    .toLowerCase()
    .replace(/[-_.]/g, " ")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const getBestLocationMatch = (address: string, locations: any[]) => {
  if (!address || !locations || locations.length === 0) return null;

  const rawAddress = address.split("|||")[0].replace(/\|\|.*$/, "").trim();
  const normalizedAddress = normalizePlaceString(rawAddress);
  if (!normalizedAddress) return null;

  const segments = rawAddress
    .split(/[,;|/\n]/)
    .map((s) => normalizePlaceString(s))
    .filter(Boolean);

  const candidates = (locations || [])
    .map((loc: any) => ({
      ...loc,
      normalizedName: normalizePlaceString(loc.name),
    }))
    .filter((loc) => loc.normalizedName.length > 0);

  const matches = candidates.filter((loc) => {
    const name = loc.normalizedName;
    const regex = new RegExp(`(^|\\s)${name}(\\s|$)`, "i");
    return regex.test(normalizedAddress);
  });

  if (matches.length === 0) {
    const subMatches = candidates.filter((loc) =>
      normalizedAddress.includes(loc.normalizedName)
    );
    if (subMatches.length === 0) return null;
    matches.push(...subMatches);
  }

  const scored = matches.map((loc) => {
    const name = loc.normalizedName;
    const tokens = name.split(" ").length;

    const exactSegIndex = segments.findIndex((seg) => seg === name);
    const subSegIndex = segments.findIndex((seg) => {
      const reg = new RegExp(`(^|\\s)${name}(\\s|$)`, "i");
      return reg.test(seg);
    });

    const hasExactSegment = exactSegIndex !== -1;
    const segmentIndex =
      exactSegIndex !== -1
        ? exactSegIndex
        : subSegIndex !== -1
        ? subSegIndex
        : 999;

    const occurrences = (
      normalizedAddress.match(new RegExp(`(^|\\s)${name}(\\s|$)`, "gi")) || []
    ).length;
    const firstPos = normalizedAddress.indexOf(name);

    return {
      loc,
      tokens,
      hasExactSegment,
      segmentIndex,
      occurrences,
      firstPos: firstPos !== -1 ? firstPos : 9999,
    };
  });

  scored.sort((a, b) => {
    // 1. More specific multi-word tokens (e.g. "Anna Nagar" over "Chennai")
    if (b.tokens !== a.tokens) {
      return b.tokens - a.tokens;
    }

    // 2. Earlier segment in address hierarchy (locality comes before city)
    if (a.segmentIndex !== b.segmentIndex) {
      return a.segmentIndex - b.segmentIndex;
    }

    // 3. Exact segment match (standalone area vs embedded phrase)
    if (a.hasExactSegment !== b.hasExactSegment) {
      return a.hasExactSegment ? -1 : 1;
    }

    // 4. Mention frequency
    if (b.occurrences !== a.occurrences) {
      return b.occurrences - a.occurrences;
    }

    // 5. Position in string
    if (a.firstPos !== b.firstPos) {
      return a.firstPos - b.firstPos;
    }

    return 0;
  });

  return scored[0].loc;
};

async function recalculateSalonLocations(supabaseAdmin: any) {
  const { data: locations } = await supabaseAdmin
    .from('locations')
    .select('id, name')
    .eq('is_active', true);

  if (!locations || locations.length === 0) return;

  const { data: salons } = await supabaseAdmin
    .from('salons')
    .select('id, name, address, location_id');

  if (!salons || salons.length === 0) return;

const fallbackLoc = locations.find((loc: any) => loc.name.toLowerCase() === 'chennai') || locations[0];

  for (const salon of salons) {
    const matched = getBestLocationMatch(salon.address || "", locations);
    const targetLocId = matched ? matched.id : fallbackLoc.id;

    if (salon.location_id !== targetLocId) {
      console.log(`Re-assigning salon "${salon.name}" from location ${salon.location_id} to ${targetLocId}`);
      await supabaseAdmin
        .from('salons')
        .update({ location_id: targetLocId })
        .eq('id', salon.id);
    }
  }

  // Recalculate salons_count for all locations (active & inactive)
  const { data: allLocs } = await supabaseAdmin.from('locations').select('id');
  if (allLocs) {
    for (const loc of allLocs) {
      const { count } = await supabaseAdmin
        .from('salons')
        .select('*', { count: 'exact', head: true })
        .eq('location_id', loc.id)
        .eq('is_approved', true)
        .eq('is_suspended', false)
        .eq('is_visible', true);

      await supabaseAdmin
        .from('locations')
        .update({ salons_count: count || 0 })
        .eq('id', loc.id);
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { action, table, data, id, query, filters, orderBy, eqFilters } = await req.json()

    // Analytics shortcut — fetches all needed data with service role (bypasses RLS)
    if (action === 'ANALYTICS') {
      const lastWeek = new Date()
      lastWeek.setDate(lastWeek.getDate() - 7)
      const lastWeekStr = lastWeek.toISOString().split('T')[0]

      const supabaseAdmin2 = createClient(
        Deno.env.get('SUPABASE_URL'),
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
      )

      const [bookingsRes, salonsRes, requestsRes, completedRes] = await Promise.all([
        supabaseAdmin2.from('bookings').select('booking_date, id').gte('booking_date', lastWeekStr),
        supabaseAdmin2.from('salons').select('id, is_suspended'),
        supabaseAdmin2.from('salon_requests').select('id').eq('status', 'pending'),
        supabaseAdmin2.from('bookings').select('total_price, salons(name)').eq('status', 'completed'),
      ])

      return new Response(
        JSON.stringify({
          success: true,
          data: {
            weeklyBookings: bookingsRes.data || [],
            salons: salonsRes.data || [],
            pendingRequests: requestsRes.data || [],
            completedBookings: completedRes.data || [],
          }
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    // Initialize Supabase Admin client
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL'),
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    )

    let result: any = { data: null, error: null }

    switch (action) {
      case 'SELECT':
        // Some tables use different timestamp column names
        const defaultOrder = table === 'customers' ? 'joined_at' : 'created_at'
        let selectQuery = supabaseAdmin.from(table).select(query || '*')
        if (id) {
          selectQuery = selectQuery.eq('id', id)
        }
        // Support eqFilters: [{ column, value }] for filtering
        if (eqFilters && Array.isArray(eqFilters)) {
          eqFilters.forEach((f: any) => {
            selectQuery = selectQuery.eq(f.column, f.value)
          })
        }
        // Legacy filters support
        if (filters && Array.isArray(filters) && !eqFilters) {
          filters.forEach((f: any) => {
            selectQuery = selectQuery.eq(f.column, f.value)
          })
        }
        // Support custom orderBy: { column, ascending }
        const finalOrder = orderBy?.column || defaultOrder
        const ascending = orderBy?.ascending !== undefined ? orderBy.ascending : false
        result = await selectQuery.order(finalOrder, { ascending })
        break

      case 'UPDATE':
        if (table === 'salons' && data.address) {
          const { data: locations } = await supabaseAdmin.from('locations').select('id, name').eq('is_active', true);
          if (locations && locations.length > 0) {
            const matchedLoc = getBestLocationMatch(data.address, locations);
            if (matchedLoc) {
              data.location_id = matchedLoc.id;
            } else {
              const fallbackLoc = locations.find((loc: any) => loc.name.toLowerCase() === 'chennai') || locations[0];
              data.location_id = fallbackLoc.id;
            }
          }
        }
        result = await supabaseAdmin
          .from(table)
          .update(data)
          .eq('id', id)
          .select()
          
        if (table === 'salons') {
          const { data: allLocs } = await supabaseAdmin.from('locations').select('id');
          if (allLocs) {
            for (const loc of allLocs) {
              const { count } = await supabaseAdmin.from('salons').select('*', { count: 'exact', head: true }).eq('location_id', loc.id).eq('is_approved', true).eq('is_suspended', false).eq('is_visible', true);
              await supabaseAdmin.from('locations').update({ salons_count: count || 0 }).eq('id', loc.id);
            }
          }
        }
        if (table === 'locations') {
          await recalculateSalonLocations(supabaseAdmin);
        }
        break

      case 'INSERT':
        result = await supabaseAdmin
          .from(table)
          .insert(data)
          .select()

        if (table === 'locations') {
          await recalculateSalonLocations(supabaseAdmin);
        }
        break

      case 'DELETE':
        result = await supabaseAdmin
          .from(table)
          .delete()
          .eq('id', id)
          
        if (table === 'salons') {
          const { data: allLocs } = await supabaseAdmin.from('locations').select('id');
          if (allLocs) {
            for (const loc of allLocs) {
              const { count } = await supabaseAdmin.from('salons').select('*', { count: 'exact', head: true }).eq('location_id', loc.id).eq('is_approved', true).eq('is_suspended', false).eq('is_visible', true);
              await supabaseAdmin.from('locations').update({ salons_count: count || 0 }).eq('id', loc.id);
            }
          }
        }
        if (table === 'locations') {
          await recalculateSalonLocations(supabaseAdmin);
        }
        break

      default:
        return new Response(
          JSON.stringify({ error: 'Unsupported action' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
    }

    if (result.error) {
      console.error(`DB Error (${action} ${table}):`, result.error)
      return new Response(
        JSON.stringify({ success: false, error: result.error }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    return new Response(
      JSON.stringify({ success: true, data: result.data }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )

  } catch (err: unknown) {
    console.error('Proxy Error:', err)
    return new Response(
      JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})

