"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { User } from "@supabase/supabase-js";
import { categories, conditions } from "@/lib/marketplace";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { paymentProvider } from "@/lib/payments/provider";
import { buildListingSuggestion, type ListingSuggestion } from "@/lib/listing-assistant";
import { enforceActionRateLimit } from "@/lib/rate-limit";

export type ActionResult<T = undefined> =
  | { data: T; error?: never }
  | { data?: never; error: string };

async function getVerifiedClient() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.auth.getUser();
  if (error) throw new Error(error.message);
  if (!data.user?.email_confirmed_at) throw new Error("Verify your university email before continuing.");
  const { data: isVerifiedStudent, error: verificationError } = await supabase.rpc("is_verified_student");
  if (verificationError) throw new Error(verificationError.message);
  if (!isVerifiedStudent) throw new Error("This account is suspended or no longer approved to use CampusCart.");
  return { supabase, user: data.user };
}

function messageFrom(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function formText(formData: FormData, name: string) {
  const value = formData.get(name);
  if (typeof value !== "string") throw new Error(`Missing ${name.replaceAll("_", " ")}.`);
  return value.trim();
}

function parsePrice(formData: FormData) {
  const value = Number(formData.get("price"));
  if (!Number.isFinite(value) || value <= 0 || value > 100000) {
    throw new Error("Enter a price between $0.01 and $100,000.");
  }
  return value;
}

function validateListing(formData: FormData) {
  const title = formText(formData, "title");
  const description = formText(formData, "description");
  const campusLocation = formText(formData, "campus_location");
  const category = formText(formData, "category");
  const condition = formText(formData, "condition");
  if (title.length < 3 || title.length > 120) throw new Error("Title must be 3–120 characters.");
  if (!description || description.length > 2000) throw new Error("Description must be 1–2,000 characters.");
  if (campusLocation.length < 2 || campusLocation.length > 120) throw new Error("Enter a valid campus building.");
  if (!categories.includes(category as (typeof categories)[number])) throw new Error("Choose a valid category.");
  if (!conditions.includes(condition as (typeof conditions)[number])) throw new Error("Choose a valid item condition.");
  return { title, description, campusLocation, category, condition, price: parsePrice(formData) };
}

async function selectedImages(formData: FormData) {
  const files = formData.getAll("images").filter((value): value is File => value instanceof File && value.size > 0);
  if (files.length > 4) throw new Error("Choose up to four photos.");
  if (files.reduce((total, file) => total + file.size, 0) > 4 * 1024 * 1024) {
    throw new Error("The combined size of all photos must not exceed 4 MB.");
  }
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 1024 * 1024) {
      throw new Error("Each photo must be JPG, PNG, or WebP and no larger than 1 MB.");
    }
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isWebp = new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF"
      && new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP";
    if ((file.type === "image/jpeg" && !isJpeg)
      || (file.type === "image/png" && !isPng)
      || (file.type === "image/webp" && !isWebp)) {
      throw new Error("A selected file does not match its image type.");
    }
  }
  return files;
}

async function uploadImages(user: User, files: File[]) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const paths: string[] = [];
  for (const file of files) {
    const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
    const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
    const { error } = await supabase.storage.from("listing-images").upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (error) {
      if (paths.length) {
        const { error: cleanupError } = await supabase.storage.from("listing-images").remove(paths);
        if (cleanupError) throw new Error(`${error.message} Uploaded photo cleanup failed: ${cleanupError.message}`);
      }
      throw new Error(error.message);
    }
    paths.push(path);
  }
  return { paths };
}

async function removeImagePaths(paths: string[]) {
  if (!paths.length) return;
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.storage.from("listing-images").remove(paths);
  if (error) throw new Error(error.message);
}

export async function signUpStudent(input: {
  email: string;
  password: string;
  fullName: string;
  campus: string;
}): Promise<ActionResult> {
  try {
    await enforceActionRateLimit("signup", 5, 10 * 60_000);
    const email = input.email.trim().toLowerCase();
    const domain = email.split("@")[1] ?? "";
    const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (!allowedDomains.includes(domain)) {
      throw new Error("Use an email from a university domain configured by CampusCart.");
    }
    if (input.password.length < 8) throw new Error("Password must be at least 8 characters.");
    if (!input.fullName.trim() || input.fullName.trim().length > 80) throw new Error("Enter your name (up to 80 characters).");
    if (input.campus.trim().length < 2 || input.campus.trim().length > 120) throw new Error("Enter your university or campus.");
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const origin = process.env.NEXT_PUBLIC_SITE_URL ?? (await headers()).get("origin");
    if (!origin) throw new Error("Set NEXT_PUBLIC_SITE_URL to your app's public URL.");
    const { error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: {
        emailRedirectTo: new URL("/auth/callback", origin).toString(),
        data: { full_name: input.fullName.trim(), campus: input.campus.trim() },
      },
    });
    if (error) throw new Error(error.message);
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Signup failed. Please try again.") };
  }
}

export async function signInStudent(email: string, password: string): Promise<ActionResult> {
  try {
    await enforceActionRateLimit("login", 10, 60_000);
    const normalizedEmail = email.trim().toLowerCase();
    const domain = normalizedEmail.split("@")[1] ?? "";
    const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
      .split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (!allowedDomains.includes(domain)) {
      throw new Error("This account does not use a currently configured university email domain.");
    }
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (error) throw new Error(error.message);
    if (!data.user.email_confirmed_at) {
      await supabase.auth.signOut();
      throw new Error("Verify your university email before logging in.");
    }
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Login failed. Please try again.") };
  }
}

export async function requestStudentPasswordReset(email: string): Promise<ActionResult> {
  try {
    await enforceActionRateLimit("password-reset", 5, 10 * 60_000);
    const normalizedEmail = email.trim().toLowerCase();
    const domain = normalizedEmail.split("@")[1] ?? "";
    const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
      .split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (!allowedDomains.includes(domain)) {
      throw new Error("Use an email from a currently configured university domain.");
    }
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const origin = process.env.NEXT_PUBLIC_SITE_URL ?? (await headers()).get("origin");
    if (!origin) throw new Error("Set NEXT_PUBLIC_SITE_URL to your app's public URL.");
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: new URL("/auth/callback?type=recovery", origin).toString(),
    });
    if (error) throw new Error(error.message);
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not send a password reset email.") };
  }
}

export async function updateStudentPassword(password: string): Promise<ActionResult> {
  try {
    if (password.length < 8) throw new Error("Password must be at least 8 characters.");
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw new Error(userError.message);
    if (!user) throw new Error("Your password reset link is invalid or expired. Request a new one.");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(error.message);
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not update your password.") };
  }
}

export async function createListing(formData: FormData): Promise<ActionResult<string>> {
  let uploaded: string[] = [];
  try {
    const { supabase, user } = await getVerifiedClient();
    const listing = validateListing(formData);
    const images = await selectedImages(formData);
    const upload = await uploadImages(user, images);
    uploaded = upload.paths;
    const { data, error } = await supabase.rpc("create_listing", {
      p_title: listing.title,
      p_description: listing.description,
      p_price: listing.price,
      p_category: listing.category,
      p_condition: listing.condition,
      p_campus_location: listing.campusLocation,
      p_image_paths: upload.paths,
    });
    if (error) throw new Error(error.message);
    if (typeof data !== "string") throw new Error("Listing was not created.");
    revalidatePath("/");
    revalidatePath("/dashboard");
    return { data };
  } catch (error) {
    if (uploaded.length) {
      try {
        const supabase = await createSupabaseServerClient();
        const cleanup = supabase
          ? await supabase.storage.from("listing-images").remove(uploaded)
          : { error: new Error("Supabase is not configured.") };
        if (cleanup.error) {
          return { error: `${messageFrom(error, "Could not post listing.")} Photo cleanup failed: ${cleanup.error.message}` };
        }
      } catch (cleanupError) {
        return { error: `${messageFrom(error, "Could not post listing.")} Photo cleanup failed: ${messageFrom(cleanupError, "unknown error")}` };
      }
    }
    return { error: messageFrom(error, "Could not post listing.") };
  }
}

export async function updateListing(listingId: string, formData: FormData): Promise<ActionResult> {
  let uploaded: string[] = [];
  let saved = false;
  try {
    const { supabase, user } = await getVerifiedClient();
    const listing = validateListing(formData);
    const files = await selectedImages(formData);
    const { data: oldListing, error: readError } = await supabase
      .from("listings").select("image_paths").eq("id", listingId).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!oldListing) throw new Error("Listing not found.");
    let imagePaths: string[] | null = null;
    if (files.length) {
      const result = await uploadImages(user, files);
      uploaded = result.paths;
      imagePaths = result.paths;
    }
    const { error } = await supabase.rpc("update_listing", {
      p_listing_id: listingId,
      p_title: listing.title,
      p_description: listing.description,
      p_price: listing.price,
      p_category: listing.category,
      p_condition: listing.condition,
      p_campus_location: listing.campusLocation,
      p_image_paths: imagePaths,
    });
    if (error) throw new Error(error.message);
    saved = true;
    if (imagePaths) {
      const oldPaths = (oldListing?.image_paths ?? []).filter((path: string) => !imagePaths?.includes(path));
      try {
        await removeImagePaths(oldPaths);
      } catch (cleanupError) {
        return { error: `Listing saved, but old photo cleanup failed: ${messageFrom(cleanupError, "unknown error")}` };
      }
    }
    revalidatePath("/");
    revalidatePath(`/products/${listingId}`);
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    if (uploaded.length && !saved) {
      const supabase = await createSupabaseServerClient();
      if (supabase) {
        const { error: cleanupError } = await supabase.storage.from("listing-images").remove(uploaded);
        if (cleanupError) return { error: `${messageFrom(error, "Could not save listing.")} Uploaded photo cleanup failed: ${cleanupError.message}` };
      }
    }
    return { error: messageFrom(error, "Could not save listing.") };
  }
}

export async function deleteListing(listingId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { data: listing, error: readError } = await supabase.from("listings").select("image_paths").eq("id", listingId).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!listing) throw new Error("Listing not found.");
    const { error } = await supabase.rpc("delete_listing", { p_listing_id: listingId });
    if (error) throw new Error(error.message);
    await removeImagePaths(listing.image_paths ?? []);
    revalidatePath("/");
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not delete listing.") };
  }
}

export async function startConversation(listingId: string): Promise<ActionResult<string>> {
  try {
    const { supabase } = await getVerifiedClient();
    const { data, error } = await supabase.rpc("create_or_get_conversation", { p_listing_id: listingId });
    if (error) throw new Error(error.message);
    if (typeof data !== "string") throw new Error("Could not open the conversation.");
    return { data };
  } catch (error) {
    return { error: messageFrom(error, "Could not start the conversation.") };
  }
}

export async function sendChatMessage(conversationId: string, body: string): Promise<ActionResult> {
  try {
    await enforceActionRateLimit("chat", 30, 60_000);
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("send_message", {
      p_conversation_id: conversationId,
      p_body: body.trim(),
    });
    if (error) throw new Error(error.message);
    revalidatePath(`/messages/${conversationId}`);
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Message could not be sent.") };
  }
}

export async function makeOffer(listingId: string, amount: number): Promise<ActionResult> {
  try {
    await enforceActionRateLimit("offer", 20, 60_000);
    const { supabase } = await getVerifiedClient();
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a valid offer amount.");
    const { error } = await supabase.rpc("create_offer", { p_listing_id: listingId, p_amount: amount });
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not send offer.") };
  }
}

export async function respondToOffer(input: {
  offerId: string;
  action: "accept" | "counter" | "reject";
  counterAmount?: number;
  meetupSlotId?: string;
}): Promise<ActionResult<string | null>> {
  try {
    const { supabase } = await getVerifiedClient();
    if (input.action === "accept") {
      if (!input.meetupSlotId) throw new Error("Choose an available campus meetup time.");
      const checkoutUrl = await paymentProvider.acceptOffer(supabase, input.offerId, input.meetupSlotId);
      revalidatePath("/dashboard");
      return { data: checkoutUrl };
    }
    const { data, error } = await supabase.rpc("respond_to_offer", {
      p_offer_id: input.offerId,
      p_action: input.action,
      p_counter_amount: input.counterAmount ?? null,
      p_meetup_slot_id: null,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard");
    return { data: typeof data === "string" ? data : null };
  } catch (error) {
    return { error: messageFrom(error, "Could not respond to the offer.") };
  }
}

export async function resumeStripeCheckout(orderId: string): Promise<ActionResult<string>> {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
      throw new Error("Invalid escrow order.");
    }
    const { supabase } = await getVerifiedClient();
    const checkoutUrl = await paymentProvider.resumeCheckout(supabase, orderId);
    return { data: checkoutUrl };
  } catch (error) {
    return { error: messageFrom(error, "Could not reopen Stripe Checkout.") };
  }
}

export async function updateProfile(formData: FormData): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("update_student_profile", {
      p_full_name: formText(formData, "full_name"),
      p_campus: formText(formData, "campus"),
    });
    if (error) throw new Error(error.message);
    revalidatePath("/profile");
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Profile could not be saved.") };
  }
}

export async function addTestWalletCredits(amount: number): Promise<ActionResult<number>> {
  try {
    if (process.env.ALLOW_TEST_TOPUP !== "true") {
      throw new Error("Sandbox wallet top-ups are disabled.");
    }
    const { supabase } = await getVerifiedClient();
    if (!Number.isFinite(amount) || amount < 1 || amount > 500) throw new Error("Test top-ups are between $1 and $500.");
    const balance = await paymentProvider.addTestCredits(supabase, Math.round(amount * 100));
    revalidatePath("/dashboard");
    return { data: balance };
  } catch (error) {
    return { error: messageFrom(error, "Could not add test credits.") };
  }
}

export async function confirmMeetup(orderId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("confirm_meetup", { p_order_id: orderId });
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not confirm the meetup.") };
  }
}

export async function confirmHandover(orderId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    await paymentProvider.confirmHandover(supabase, orderId);
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not confirm the handover.") };
  }
}

export async function requestMeetupCancellation(orderId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    await paymentProvider.requestCancellation(supabase, orderId);
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not request cancellation.") };
  }
}

export async function reportNoShow(orderId: string, reason: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    await paymentProvider.reportNoShow(supabase, orderId, reason.trim());
    revalidatePath("/dashboard");
    revalidatePath("/admin/disputes");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not report the no-show.") };
  }
}

export async function reportListing(listingId: string, reason: string): Promise<ActionResult<string>> {
  try {
    const { supabase } = await getVerifiedClient();
    const { data, error } = await supabase.rpc("report_listing", { p_listing_id: listingId, p_reason: reason });
    if (error) throw error;
    return { data: typeof data === "string" ? data : "reported" };
  } catch (error) {
    return { error: messageFrom(error, "Could not report listing.") };
  }
}

export async function blockUser(userId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("block_user", { p_user_id: userId });
    if (error) throw error;
    revalidatePath("/dashboard");
    revalidatePath("/messages");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not block user.") };
  }
}

export async function adminRemoveListing(listingId: string): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("admin_set_listing_removed", { p_listing_id: listingId });
    if (error) throw error;
    revalidatePath("/admin/disputes");
    revalidatePath("/");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not remove listing.") };
  }
}

export async function adminSetUserSuspended(userId: string, suspended: boolean): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    const { error } = await supabase.rpc("admin_set_user_suspended", { p_user_id: userId, p_suspended: suspended });
    if (error) throw error;
    revalidatePath("/admin/disputes");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not update user.") };
  }
}

export async function resolveDispute(input: {
  orderId: string;
  resolution: "refund_buyer" | "release_to_seller";
  note: string;
}): Promise<ActionResult> {
  try {
    const { supabase } = await getVerifiedClient();
    await paymentProvider.resolveDispute(supabase, input.orderId, input.resolution, input.note.trim());
    revalidatePath("/admin/disputes");
    revalidatePath("/dashboard");
    return { data: undefined };
  } catch (error) {
    return { error: messageFrom(error, "Could not resolve the dispute.") };
  }
}

function normalizeListingIds(listingIds: string[]) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ids = Array.from(new Set((listingIds ?? []).filter((id) => typeof id === "string" && uuid.test(id))));
  if (!ids.length) throw new Error("Select at least one listing.");
  if (ids.length > 100) throw new Error("Select at most 100 listings at once.");
  return ids;
}

/**
 * Week 11 lab: a transparent, offline-friendly listing assistant. It ranks
 * comparable prices from the live catalogue and generates title/description
 * copy without calling an external model or spending API credits.
 */
export async function suggestListingDetails(input: {
  title?: string;
  category?: string;
  condition?: string;
  campusLocation?: string;
  keywords?: string;
}): Promise<ActionResult<ListingSuggestion>> {
  try {
    const { supabase, user } = await getVerifiedClient();
    await enforceActionRateLimit("listing-assistant", 30, 60_000);
    const category = categories.find((value) => value === input.category);
    const condition = conditions.find((value) => value === input.condition);
    let comparablePrices: number[] = [];
    if (category) {
      const { data, error } = await supabase
        .from("listings")
        .select("price")
        .eq("category", category)
        .eq("status", "available")
        .neq("seller_id", user.id)
        .limit(25);
      if (error) throw new Error(error.message);
      comparablePrices = (data ?? [])
        .map((row) => Number(row.price))
        .filter((value) => Number.isFinite(value) && value > 0);
    }
    return {
      data: buildListingSuggestion({
        title: input.title,
        category,
        condition,
        campusLocation: input.campusLocation,
        keywords: input.keywords,
        comparablePrices,
      }),
    };
  } catch (error) {
    return { error: messageFrom(error, "Could not build listing suggestions.") };
  }
}

/** Archive one or more of the signed-in seller's listings. */
export async function bulkArchiveListings(listingIds: string[]): Promise<ActionResult<number>> {
  try {
    const { supabase } = await getVerifiedClient();
    const ids = normalizeListingIds(listingIds);
    const { data, error } = await supabase.rpc("bulk_archive_listings", { p_listing_ids: ids });
    if (error) throw new Error(error.message);
    revalidatePath("/");
    revalidatePath("/dashboard");
    return { data: typeof data === "number" ? data : ids.length };
  } catch (error) {
    return { error: messageFrom(error, "Could not archive the selected listings.") };
  }
}

/** Delete one or more of the signed-in seller's listings and their photos. */
export async function bulkDeleteListings(listingIds: string[]): Promise<ActionResult<number>> {
  try {
    const { supabase, user } = await getVerifiedClient();
    const ids = normalizeListingIds(listingIds);
    const { data: rows, error: readError } = await supabase
      .from("listings")
      .select("id,image_paths")
      .in("id", ids)
      .eq("seller_id", user.id);
    if (readError) throw new Error(readError.message);
    const { data, error } = await supabase.rpc("bulk_delete_listings", { p_listing_ids: ids });
    if (error) throw new Error(error.message);
    const paths = (rows ?? []).flatMap((row) => (row.image_paths ?? []) as string[]);
    if (paths.length) {
      try {
        await removeImagePaths(paths);
      } catch {
        // The listings are gone; orphaned photos are retried by the bucket audit.
      }
    }
    revalidatePath("/");
    revalidatePath("/dashboard");
    return { data: typeof data === "number" ? data : ids.length };
  } catch (error) {
    return { error: messageFrom(error, "Could not delete the selected listings.") };
  }
}
