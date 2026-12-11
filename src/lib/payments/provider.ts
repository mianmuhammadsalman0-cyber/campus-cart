import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withTimeout } from "@/lib/async";

export interface CampusCartPaymentProvider {
  readonly id: string;
  addTestCredits(client: SupabaseClient, amountCents: number): Promise<number>;
  acceptOffer(
    client: SupabaseClient,
    offerId: string,
    meetupSlotId: string,
  ): Promise<string>;
  resumeCheckout(client: SupabaseClient, orderId: string): Promise<string>;
  confirmHandover(client: SupabaseClient, orderId: string): Promise<void>;
  requestCancellation(client: SupabaseClient, orderId: string): Promise<void>;
  reportNoShow(client: SupabaseClient, orderId: string, reason: string): Promise<void>;
  resolveDispute(
    client: SupabaseClient,
    orderId: string,
    resolution: "refund_buyer" | "release_to_seller",
    note: string,
  ): Promise<void>;
}

class StripePaymentProvider implements CampusCartPaymentProvider {
  readonly id = "stripe";

  private stripe() {
    if (!process.env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured.");
    return new Stripe(process.env.STRIPE_SECRET_KEY);
  }

  /** Fail fast instead of letting a hung Stripe request block a server action. */
  private timed<T>(label: string, operation: Promise<T>): Promise<T> {
    const timeoutMs = Number(process.env.STRIPE_TIMEOUT_MS ?? 15_000);
    return withTimeout(operation, timeoutMs, `${label} timed out. Please retry.`);
  }

  private async execute(client: SupabaseClient, functionName: string, args: Record<string, unknown>) {
    const { error } = await client.rpc(functionName, args);
    if (error) throw error;
  }

  private async refundOrReleaseAuthorization(paymentIntentId: string, idempotencyKey: string) {
    const stripe = this.stripe();
    const intent = await this.timed("Stripe payment lookup", stripe.paymentIntents.retrieve(paymentIntentId));
    if (intent.status === "requires_capture" || intent.status === "requires_payment_method") {
      if (intent.status !== "canceled") {
        await this.timed("Stripe authorization cancellation", stripe.paymentIntents.cancel(paymentIntentId, {}, { idempotencyKey }));
      }
      return;
    }
    if (intent.status === "succeeded") {
      await this.timed("Stripe refund", stripe.refunds.create({ payment_intent: paymentIntentId }, { idempotencyKey }));
      return;
    }
    if (intent.status === "canceled") return;
    throw new Error(`Stripe payment cannot be refunded from state ${intent.status}.`);
  }

  async addTestCredits(client: SupabaseClient, amountCents: number) {
    const { data, error } = await client.rpc("wallet_test_top_up", { p_amount_cents: amountCents });
    if (error) throw error;
    if (typeof data !== "number") throw new Error("The test wallet returned an invalid balance.");
    return data;
  }

  async acceptOffer(client: SupabaseClient, offerId: string, meetupSlotId: string) {
    const { data: orderId, error } = await client.rpc("respond_to_offer", {
      p_offer_id: offerId,
      p_action: "accept",
      p_meetup_slot_id: meetupSlotId,
    });
    if (error) throw error;
    if (typeof orderId !== "string") throw new Error("The escrow order could not be created.");

    const { data: escrow, error: escrowError } = await client.from("escrows")
      .select("amount_cents")
      .eq("order_id", orderId)
      .single();
    if (escrowError) throw escrowError;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!appUrl) throw new Error("Set NEXT_PUBLIC_APP_URL to your app's public URL.");
    const stripe = this.stripe();
    const session = await this.timed("Stripe Checkout creation", stripe.checkout.sessions.create({
      mode: "payment",
      payment_intent_data: { capture_method: "manual", metadata: { order_id: orderId } },
      line_items: [{ price_data: {
        currency: "usd", unit_amount: escrow.amount_cents,
        product_data: { name: "CampusCart escrow deposit" },
      }, quantity: 1 }],
      success_url: `${appUrl}/dashboard?payment=success&order_id=${orderId}`,
      cancel_url: `${appUrl}/dashboard?payment=cancelled&order_id=${orderId}`,
      metadata: { order_id: orderId },
      client_reference_id: orderId,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    }));
    if (!session.url) throw new Error("Stripe Checkout session did not return a URL.");
    const { error: saveError } = await client.rpc("save_escrow_checkout", {
      p_order_id: orderId,
      p_session_id: session.id,
      p_checkout_url: session.url,
    });
    if (saveError) {
      await this.timed("Stripe Checkout expiry", stripe.checkout.sessions.expire(session.id));
      throw new Error(`Could not save the secure checkout link: ${saveError.message}`);
    }
    return session.url;
  }

  async resumeCheckout(client: SupabaseClient, orderId: string) {
    const { data: escrow, error } = await client.from("escrows")
      .select("checkout_session_id,checkout_url,status")
      .eq("order_id", orderId)
      .maybeSingle();
    if (error) throw error;
    if (!escrow || escrow.status !== "pending" || !escrow.checkout_session_id || !escrow.checkout_url) {
      throw new Error("This order does not have an active Stripe Checkout session.");
    }
    const session = await this.timed("Stripe Checkout lookup", this.stripe().checkout.sessions.retrieve(escrow.checkout_session_id));
    if (session.status === "open" && session.url) return session.url;
    if (session.status === "complete") {
      throw new Error("Payment is processing. Refresh your dashboard in a moment.");
    }
    throw new Error("This payment link has expired. Contact support to reopen checkout.");
  }

  async confirmHandover(client: SupabaseClient, orderId: string) {
    await this.execute(client, "confirm_handover", { p_order_id: orderId });
    const { data, error } = await client.from("escrows")
      .select("provider_payment_id,status")
      .eq("order_id", orderId)
      .maybeSingle();
    if (error) throw error;
    const meetup = await client.from("meetups")
      .select("buyer_handover_confirmed,seller_handover_confirmed")
      .eq("order_id", orderId)
      .maybeSingle();
    if (meetup.error) throw meetup.error;
    if (!meetup.data?.buyer_handover_confirmed || !meetup.data.seller_handover_confirmed) return;
    if (data?.status === "released") return;
    if (data?.status !== "held") throw new Error("This escrow is not ready for payment capture.");
    if (!data.provider_payment_id) throw new Error("Stripe payment is not attached to this escrow.");
    await this.timed("Stripe capture", this.stripe().paymentIntents.capture(data.provider_payment_id, {}, {
      idempotencyKey: `campuscart-capture:${orderId}`,
    }));
  }

  async requestCancellation(client: SupabaseClient, orderId: string) {
    await this.execute(client, "request_meetup_cancellation", { p_order_id: orderId });
    const { data, error } = await client.from("meetups")
      .select("cancel_requested_by_buyer,cancel_requested_by_seller")
      .eq("order_id", orderId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.cancel_requested_by_buyer || !data.cancel_requested_by_seller) return;
    const { data: escrow, error: escrowError } = await client.from("escrows")
      .select("provider_payment_id,status")
      .eq("order_id", orderId)
      .maybeSingle();
    if (escrowError) throw escrowError;
    if (escrow?.status !== "held" || !escrow.provider_payment_id) {
      throw new Error("The Stripe payment is not ready to refund.");
    }
    await this.refundOrReleaseAuthorization(escrow.provider_payment_id, `campuscart-refund:${orderId}`);
  }

  reportNoShow(client: SupabaseClient, orderId: string, reason: string) {
    return this.execute(client, "report_meetup_no_show", { p_order_id: orderId, p_reason: reason });
  }

  async resolveDispute(client: SupabaseClient, orderId: string, resolution: "refund_buyer" | "release_to_seller", note: string) {
    await this.execute(client, "resolve_escrow_dispute", { p_order_id: orderId, p_resolution: resolution, p_note: note });
    const { data: escrow, error } = await client.from("escrows").select("provider_payment_id").eq("order_id", orderId).maybeSingle();
    if (error) throw error;
    if (!escrow?.provider_payment_id) throw new Error("Stripe payment is not attached to this escrow.");
    if (resolution === "refund_buyer") {
      await this.refundOrReleaseAuthorization(escrow.provider_payment_id, `campuscart-dispute-refund:${orderId}`);
    } else {
      await this.timed("Stripe dispute capture", this.stripe().paymentIntents.capture(escrow.provider_payment_id, {}, {
        idempotencyKey: `campuscart-dispute-capture:${orderId}`,
      }));
    }
  }
}

class SandboxWalletPaymentProvider implements CampusCartPaymentProvider {
  readonly id = "wallet";

  async addTestCredits(client: SupabaseClient, amountCents: number) {
    const { data, error } = await client.rpc("wallet_test_top_up", { p_amount_cents: amountCents });
    if (error) throw error;
    if (typeof data !== "number") throw new Error("The test wallet returned an invalid balance.");
    return data;
  }

  async acceptOffer(client: SupabaseClient, offerId: string, meetupSlotId: string) {
    const { data: orderId, error } = await client.rpc("respond_to_offer", {
      p_offer_id: offerId,
      p_action: "accept",
      p_meetup_slot_id: meetupSlotId,
    });
    if (error) throw error;
    if (typeof orderId !== "string") throw new Error("The escrow order could not be created.");
    return "/dashboard";
  }

  async resumeCheckout(client: SupabaseClient, orderId: string) {
    void client;
    void orderId;
    return "/dashboard";
  }

  async confirmHandover(client: SupabaseClient, orderId: string) {
    const { error } = await client.rpc("confirm_handover", { p_order_id: orderId });
    if (error) throw error;
  }

  async requestCancellation(client: SupabaseClient, orderId: string) {
    const { error } = await client.rpc("request_meetup_cancellation", { p_order_id: orderId });
    if (error) throw error;
  }

  async reportNoShow(client: SupabaseClient, orderId: string, reason: string) {
    const { error } = await client.rpc("report_meetup_no_show", { p_order_id: orderId, p_reason: reason });
    if (error) throw error;
  }

  async resolveDispute(client: SupabaseClient, orderId: string, resolution: "refund_buyer" | "release_to_seller", note: string) {
    const { error } = await client.rpc("resolve_escrow_dispute", { p_order_id: orderId, p_resolution: resolution, p_note: note });
    if (error) throw error;
  }
}

export const paymentProvider: CampusCartPaymentProvider =
  process.env.ALLOW_TEST_TOPUP === "true" || !process.env.STRIPE_SECRET_KEY
    ? new SandboxWalletPaymentProvider()
    : new StripePaymentProvider();
