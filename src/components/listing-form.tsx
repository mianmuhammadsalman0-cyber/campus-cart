"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { categories, conditions } from "@/lib/marketplace";
import { createListing, suggestListingDetails } from "@/app/actions";
import { useToast } from "@/components/toast";
import type { ListingSuggestion } from "@/lib/listing-assistant";

type FormValues = {
  title: string;
  price: string;
  category: string;
  condition: string;
  campus_location: string;
  description: string;
  keywords: string;
};

const initialValues: FormValues = {
  title: "",
  price: "",
  category: categories[0],
  condition: conditions[2],
  campus_location: "",
  description: "",
  keywords: "",
};

export function ListingForm() {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<FormValues>(initialValues);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [assisting, setAssisting] = useState(false);
  const [suggestion, setSuggestion] = useState<ListingSuggestion | null>(null);

  function update<K extends keyof FormValues>(name: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function assist() {
    setAssisting(true);
    setMessage("");
    try {
      const result = await suggestListingDetails({
        title: values.title,
        category: values.category,
        condition: values.condition,
        campusLocation: values.campus_location,
        keywords: values.keywords,
      });
      if (result.error) throw new Error(result.error);
      const suggestion = result.data;
      if (!suggestion) throw new Error("The assistant did not return a suggestion.");
      setSuggestion(suggestion);
      setValues((current) => ({
        ...current,
        title: current.title.trim() ? current.title : suggestion.title,
        description: suggestion.description,
        price: current.price ? current.price : suggestion.price.suggested.toFixed(2),
      }));
      toast.push("Draft filled in from comparable campus prices.", "success");
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not build a suggestion.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setAssisting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await createListing(new FormData(event.currentTarget));
      if (result.error) throw new Error(result.error);
      toast.push("Listing posted. Nice find!", "success");
      router.push(`/products/${result.data}`);
      router.refresh();
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not post your listing.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-panel" onSubmit={submit}>
      <div className="assistant-box">
        <h3>Listing assistant</h3>
        <p className="assistant-hint">
          Add a few keywords and we&apos;ll draft a title, description, and price from live campus listings.
          This runs on deterministic heuristics, so it needs no external AI key.
        </p>
        <label className="field" style={{ margin: 0 }}>
          Keywords (optional)
          <input
            value={values.keywords}
            onChange={(event) => update("keywords", event.target.value)}
            placeholder="e.g. TI-84 calculator, charger included"
          />
        </label>
        <div className="assistant-actions">
          <button type="button" className="button button-light button-small" onClick={assist} disabled={assisting}>
            {assisting ? "Thinking…" : "✨ Suggest details"}
          </button>
          {suggestion && (
            <span className="assistant-price">
              Suggested <b>${suggestion.price.suggested.toFixed(2)}</b>{" "}
              (${suggestion.price.low.toFixed(2)}–${suggestion.price.high.toFixed(2)}) ·{" "}
              {suggestion.price.basis === "comparable"
                ? `${suggestion.price.sampleSize} comparable listing${suggestion.price.sampleSize === 1 ? "" : "s"}`
                : "category baseline"}
            </span>
          )}
        </div>
        {suggestion && suggestion.tags.length > 0 && (
          <p className="assistant-hint">Suggested tags: {suggestion.tags.join(" · ")}</p>
        )}
      </div>

      <div className="form-grid">
        <div className="field span-two">
          <label htmlFor="title">What are you passing on?</label>
          <input id="title" name="title" required maxLength={120} value={values.title} onChange={(event) => update("title", event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="price">Price (USD)</label>
          <input id="price" name="price" type="number" min="0.01" max="100000" step="0.01" required value={values.price} onChange={(event) => update("price", event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="category">Category</label>
          <select id="category" name="category" required value={values.category} onChange={(event) => update("category", event.target.value)}>
            {categories.map((category) => <option key={category}>{category}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="condition">Condition</label>
          <select id="condition" name="condition" required value={values.condition} onChange={(event) => update("condition", event.target.value)}>
            {conditions.map((condition) => <option key={condition}>{condition}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="campus_location">Campus building</label>
          <input id="campus_location" name="campus_location" required maxLength={120} placeholder="Building name" value={values.campus_location} onChange={(event) => update("campus_location", event.target.value)} />
        </div>
        <div className="field span-two">
          <label htmlFor="description">A little about it</label>
          <textarea id="description" name="description" required maxLength={2000} value={values.description} onChange={(event) => update("description", event.target.value)} />
        </div>
        <div className="field span-two">
          <label htmlFor="images">Photos (up to 4 JPG, PNG, or WebP files; 1 MB each, 4 MB total)</label>
          <input id="images" name="images" type="file" accept="image/jpeg,image/png,image/webp" multiple />
        </div>
      </div>
      {message && <div className="form-message error" role="alert">{message}</div>}
      <button className="button button-dark" disabled={busy} type="submit">{busy ? "Posting…" : "Post listing →"}</button>
    </form>
  );
}
