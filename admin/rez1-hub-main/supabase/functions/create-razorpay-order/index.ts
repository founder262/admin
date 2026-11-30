// @ts-nocheck
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { amount, salonId, currency = 'INR', bookingId } = await req.json()

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1. Fetch Razorpay credentials from platform_config (preferred) or env vars
    const { data: config } = await supabaseAdmin
      .from('platform_config')
      .select('razorpay_key_id, razorpay_key_secret')
      .maybeSingle()

    const RAZORPAY_KEY_ID = config?.razorpay_key_id || Deno.env.get('RAZORPAY_KEY_ID')
    const RAZORPAY_KEY_SECRET = config?.razorpay_key_secret || Deno.env.get('RAZORPAY_KEY_SECRET')

    if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
      return new Response(
        JSON.stringify({ success: false, error: 'Razorpay credentials not configured. Please add Key ID and Key Secret in Admin → Payments.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      )
    }

    // 2. Fetch the salon to get the linked account ID (for Route/splits)
    const { data: salon } = await supabaseAdmin
      .from('salons')
      .select('razorpay_linked_account_id')
      .eq('id', salonId)
      .maybeSingle()

    const linkedAccountId = salon?.razorpay_linked_account_id

    // Enforce booking's server-stored total_amount to prevent client amount tampering
    let finalAmount = Number(amount) || 0
    if (bookingId) {
      const { data: bookingData } = await supabaseAdmin
        .from('bookings')
        .select('total_amount, salon_id, booking_date, booking_time, person_count')
        .eq('id', bookingId)
        .maybeSingle()
      if (bookingData?.total_amount != null) {
        finalAmount = Number(bookingData.total_amount)
      }

      // Automatically recheck slot seat availability on backend before taking payment
      if (bookingData?.salon_id && bookingData?.booking_date && bookingData?.booking_time) {
        // Enforce minimum 30-minute advance booking lead time (IST +05:30)
        const rawTime = String(bookingData.booking_time).trim().toUpperCase()
        let h = 0, m = 0, validTime = false
        const ampmMatch = rawTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/)
        if (ampmMatch) {
          h = parseInt(ampmMatch[1], 10)
          m = parseInt(ampmMatch[2], 10)
          if (ampmMatch[3] === 'PM' && h < 12) h += 12
          if (ampmMatch[3] === 'AM' && h === 12) h = 0
          validTime = true
        } else {
          const parts = rawTime.split(':')
          if (parts.length >= 2) {
            h = parseInt(parts[0], 10)
            m = parseInt(parts[1], 10)
            validTime = !isNaN(h) && !isNaN(m)
          }
        }
        if (validTime) {
          const slotUtcMs = new Date(`${bookingData.booking_date}T${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00+05:30`).getTime()
          if (!isNaN(slotUtcMs) && (slotUtcMs - Date.now()) < 30 * 60 * 1000) {
            return new Response(
              JSON.stringify({ success: false, error: 'Slots must be booked at least 30 minutes before the appointment time.' }),
              { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
            )
          }
        }

        const { data: targetSalon } = await supabaseAdmin
          .from('salons')
          .select('total_seats, is_emergency_mode, is_booking_paused')
          .eq('id', bookingData.salon_id)
          .single()

        if (targetSalon?.is_emergency_mode || targetSalon?.is_booking_paused) {
          return new Response(
            JSON.stringify({ success: false, error: 'Sorry, this salon is currently closed or not taking bookings.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }

        const { data: blockedSlots } = await supabaseAdmin
          .from('slots')
          .select('id')
          .eq('salon_id', bookingData.salon_id)
          .eq('slot_date', bookingData.booking_date)
          .eq('slot_time', bookingData.booking_time)
          .eq('status', 'blocked')

        if (blockedSlots && blockedSlots.length > 0) {
          return new Response(
            JSON.stringify({ success: false, error: 'Sorry, this time slot has been blocked by the salon. Please choose another time.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }

        const { data: slotBookings } = await supabaseAdmin
          .from('bookings')
          .select('person_count, status, payment_status, payment_method')
          .eq('salon_id', bookingData.salon_id)
          .eq('booking_date', bookingData.booking_date)
          .eq('booking_time', bookingData.booking_time)
          .neq('id', bookingId)
          .not('status', 'in', '("cancelled","rejected","pending_payment")')

        const currentBookedSeats = (slotBookings || []).reduce((acc: number, curr: any) => {
          if (curr.payment_method === 'razorpay' && curr.payment_status === 'pending') return acc;
          return acc + (curr.person_count || 1);
        }, 0)

        const requiredSeats = bookingData.person_count || 1
        const maxSeats = targetSalon?.total_seats || 4

        if (currentBookedSeats + requiredSeats > maxSeats) {
          return new Response(
            JSON.stringify({ success: false, error: 'Sorry, this slot no longer has available seats. All seats have been booked.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }
      }
    }

    // 3. Calculate the platform split (5% platform fee retained by us)
    const platformFeePercentage = 5
    const totalAmountPaise = Math.round(finalAmount * 100)
    const platformFeePaise = Math.round(totalAmountPaise * (platformFeePercentage / 100))
    const ownerSharePaise = totalAmountPaise - platformFeePaise

    const rzpAuth = btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`)

    // 4. Prepare Razorpay Order payload
    const orderPayload: any = {
      amount: totalAmountPaise,
      currency: currency,
      payment_capture: 1, // Auto-capture payment
      notes: {
        booking_id: bookingId || '',   // Used in webhook for booking lookup
        salon_id: salonId || '',
      }
    }

    // If salon has a linked Razorpay account, add Route Transfer
    if (linkedAccountId) {
      orderPayload.transfers = [
        {
          account: linkedAccountId,
          amount: ownerSharePaise,
          currency: currency,
          notes: {
            reason: 'Salon Service Booking',
            booking_id: bookingId || '',
          },
          on_hold: false
        }
      ]
    }

    // 5. Call Razorpay API to create order
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${rzpAuth}`
      },
      body: JSON.stringify(orderPayload)
    })

    const orderData = await rzpRes.json()

    if (!rzpRes.ok) {
      console.error('[create-razorpay-order] Razorpay error:', orderData)
      throw new Error(orderData.error?.description || 'Failed to create Razorpay order')
    }

    console.log('[create-razorpay-order] Order created:', orderData.id)

    return new Response(
      JSON.stringify({
        success: true,
        orderId: orderData.id,
        keyId: RAZORPAY_KEY_ID,
        amount: totalAmountPaise,
        currency: currency
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )

  } catch (err) {
    console.error('[create-razorpay-order] Error:', err)
    return new Response(
      JSON.stringify({ success: false, error: err.message }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
