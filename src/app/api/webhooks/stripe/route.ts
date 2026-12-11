import Stripe from "stripe";
import { NextResponse, type NextRequest } from "next/server";
import { withRetryTimeout, withTimeout } from "@/lib/async";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";

const timeoutMs = () => Number(process.env.STRIPE_TIMEOUT_MS ?? 15_000);

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !webhookSecret) return NextResponse.json({ error: "Stripe webhook is not configured" }, { status: 500 });

  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature" }, { status: 400 });

  let event: Stripe.Event;
  try {
    const stripe = new Stripe(secret);
    const rawBody = await withTimeout(request.text(), timeoutMs(), "Reading the Stripe payload timed out.");
    event = await withTimeout(
      stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret),
      timeoutMs(),
      "Verifying the Stripe signature timed out.",
    );
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid webhook signature" }, { status: 400 });
  }

  const supabase = createSupabaseServiceRoleClient();
  if (!supabase) return NextResponse.json({ error: "Supabase service role is not configured" }, { status: 500 });
  const stripe = new Stripe(secret);

  let orderId: string | null = null;
  let paymentIntentId: string | null = null;
  let state: string | null = null;

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    orderId = session.metadata?.order_id ?? session.client_reference_id ?? null;
    paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  } else if (event.type === "checkout.session.expired") {
    const session = event.data.object as Stripe.Checkout.Session;
    orderId = session.metadata?.order_id ?? session.client_reference_id ?? null;
    state = "checkout_expired";
  } else if (event.type === "payment_intent.amount_capturable_updated") {
    const intent = event.data.object as Stripe.PaymentIntent;
    orderId = intent.metadata.order_id ?? null;
    paymentIntentId = intent.id;
    state = "held";
  } else if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object as Stripe.PaymentIntent;
    orderId = intent.metadata.order_id ?? null;
    paymentIntentId = intent.id;
    state = "released";
  } else if (event.type === "payment_intent.payment_failed") {
    const intent = event.data.object as Stripe.PaymentIntent;
    orderId = intent.metadata.order_id ?? null;
    paymentIntentId = intent.id;
  } else if (event.type === "payment_intent.canceled") {
    const intent = event.data.object as Stripe.PaymentIntent;
    orderId = intent.metadata.order_id ?? null;
    paymentIntentId = intent.id;
    state = "refunded";
  } else if (event.type === "charge.captured") {
    const charge = event.data.object as Stripe.Charge;
    paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
    if (paymentIntentId) {
      const intent = await withTimeout(
        stripe.paymentIntents.retrieve(paymentIntentId),
        timeoutMs(),
        "Looking up the captured payment timed out.",
      );
      orderId = intent.metadata.order_id ?? null;
    }
    state = "released";
  } else if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
    if (paymentIntentId) {
      const intent = await withTimeout(
        stripe.paymentIntents.retrieve(paymentIntentId),
        timeoutMs(),
        "Looking up the refunded payment timed out.",
      );
      orderId = intent.metadata.order_id ?? null;
    }
    state = "refunded";
  }

  if (state && !orderId) {
    return NextResponse.json({ error: `Stripe event ${event.type} did not identify an escrow order` }, { status: 400 });
  }

  // Retry transient Supabase failures so Stripe does not have to redeliver the
  // whole event. The RPC is idempotent on the Stripe event id.
  try {
    await withRetryTimeout(
      async () => {
        const { error } = await supabase.rpc("apply_payment_event", {
          p_event_id: event.id,
          p_event_type: event.type,
          p_payload: event.data.object,
          p_order_id: orderId,
          p_payment_intent_id: paymentIntentId,
          p_state: state,
        });
        if (error) throw new Error(error.message);
      },
      timeoutMs(),
      { attempts: 3, delayMs: 300, maxDelayMs: 2_000 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not apply the payment event." },
      { status: 500 },
    );
  }
  return NextResponse.json({ received: true });
}
