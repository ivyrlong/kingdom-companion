"use client";

import { useState, useEffect, useCallback, useRef } from "react";

/* ── Types ─────────────────────────────────────────────────────────── */

interface PendingUpload {
  id: string;
  file: File;
  preview: string;
  status: "pending" | "uploading" | "done" | "error";
  error?: string;
}

interface ImageAsset {
  id: string;
  filename: string;
  path: string;
  altText: string;
  categories: string[];
  /** Legacy primary age; `ageGroups` is the new multi-value field. */
  ageGroup: string;
  ageGroups: string[];
  tags: string[];
  width: number | null;
  height: number | null;
  createdAt: string;
  contentPackId?: string | null;
  contentPack?: { id: string; title: string } | null;
}

interface ContentPackOption {
  id: string;
  title: string;
  context: string;
}

const ALL_CATEGORIES = [
  "SCENE",
  "CHARACTER",
  "ILLUSTRATION",
  "OUTLINE",
  "PHOTO",
  "COLORING_SVG",
  "COLORING_OUTLINE",
] as const;

const FILTER_TABS = ["All", ...ALL_CATEGORIES] as const;

const CATEGORY_LABELS: Record<string, string> = {
  SCENE: "Scene",
  CHARACTER: "Character",
  ILLUSTRATION: "Illustration",
  OUTLINE: "Outline",
  PHOTO: "Photo",
  COLORING_SVG: "Coloring SVG",
  COLORING_OUTLINE: "Coloring Outline",
};

const AGE_GROUPS = ["LITTLE_ONES", "YOUTH", "ADULT", "FAMILY"] as const;

const AGE_GROUP_LABELS: Record<string, string> = {
  LITTLE_ONES: "Little Ones",
  YOUTH: "Youth",
  ADULT: "Adult",
  FAMILY: "Family",
};

/* ── Badge helpers ─────────────────────────────────────────────────── */

function ageGroupColor(ageGroup: string): string {
  switch (ageGroup) {
    case "LITTLE_ONES":
      return "bg-sky-100 dark:bg-sky-300/20 text-sky-700 dark:text-sky-300";
    case "YOUTH":
      return "bg-violet-100 dark:bg-violet-300/20 text-violet-700 dark:text-violet-300";
    case "ADULT":
      return "bg-golden-100 dark:bg-golden-300/20 text-golden-600 dark:text-golden-300";
    case "FAMILY":
      return "bg-peach-100 dark:bg-peach-300/20 text-peach-500 dark:text-peach-300";
    default:
      return "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400";
  }
}

function categoryColor(category: string): string {
  switch (category) {
    case "SCENE":
      return "bg-emerald-100 dark:bg-emerald-300/20 text-emerald-700 dark:text-emerald-300";
    case "CHARACTER":
      return "bg-amber-100 dark:bg-amber-300/20 text-amber-700 dark:text-amber-300";
    case "ILLUSTRATION":
      return "bg-coral-50 dark:bg-coral-900/30 text-coral-700 dark:text-coral-300";
    case "OUTLINE":
      return "bg-zinc-100 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300";
    case "PHOTO":
      return "bg-blue-100 dark:bg-blue-300/20 text-blue-700 dark:text-blue-300";
    case "COLORING_SVG":
      return "bg-pink-100 dark:bg-pink-300/20 text-pink-700 dark:text-pink-300";
    case "COLORING_OUTLINE":
      return "bg-indigo-100 dark:bg-indigo-300/20 text-indigo-700 dark:text-indigo-300";
    default:
      return "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400";
  }
}

/* ── Component ─────────────────────────────────────────────────────── */

export default function ImageManager() {
  /* State – images & filtering */
  const [images, setImages] = useState<ImageAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>("All");
  const [error, setError] = useState("");

  /* State – upload form (queue holds one or more files for batch upload) */
  const [queue, setQueue] = useState<PendingUpload[]>([]);
  const [uploadCategories, setUploadCategories] = useState<string[]>(["SCENE"]);
  const [ageGroup, setAgeGroup] = useState<string>("FAMILY");
  // Multi-age targeting. Empty = "all ages"; a non-empty subset gates the
  // image to viewers in those age groups (FAMILY matches everyone).
  const [uploadAgeGroups, setUploadAgeGroups] = useState<string[]>([]);
  const [uploadPackId, setUploadPackId] = useState<string>("");

  /* State – content packs (for linking) */
  const [packs, setPacks] = useState<ContentPackOption[]>([]);
  const [altText, setAltText] = useState("");
  const [tags, setTags] = useState("");
  const [uploading, setUploading] = useState(false);

  /* State – drag-and-drop */
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /* State – lightbox & edit */
  const [lightbox, setLightbox] = useState<ImageAsset | null>(null);
  const [editing, setEditing] = useState<ImageAsset | null>(null);

  /* ── Fetch images ────────────────────────────────────────────────── */

  const fetchImages = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/images");
      if (res.ok) {
        const data = await res.json();
        setImages(data);
      } else {
        setError("Failed to load images.");
      }
    } catch {
      setError("Failed to load images.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchImages();
  }, [fetchImages]);

  useEffect(() => {
    fetch("/api/admin/content-packs")
      .then((r) => (r.ok ? r.json() : []))
      .then((data: ContentPackOption[]) => setPacks(data))
      .catch(() => {});
  }, []);

  /* ── File selection helpers ──────────────────────────────────────── */

  const addToQueue = useCallback((files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    const items: PendingUpload[] = imageFiles.map((f) => ({
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file: f,
      preview: URL.createObjectURL(f),
      status: "pending",
    }));
    setQueue((q) => [...q, ...items]);
  }, []);

  const removeFromQueue = useCallback((id: string) => {
    setQueue((q) => {
      const item = q.find((x) => x.id === id);
      if (item) URL.revokeObjectURL(item.preview);
      return q.filter((x) => x.id !== id);
    });
  }, []);

  const clearQueue = useCallback(() => {
    setQueue((q) => {
      q.forEach((item) => URL.revokeObjectURL(item.preview));
      return [];
    });
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      addToQueue(Array.from(e.dataTransfer.files));
    },
    [addToQueue],
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files;
      if (selected && selected.length > 0) addToQueue(Array.from(selected));
      // Reset the input so re-selecting the same file still fires onChange.
      e.target.value = "";
    },
    [addToQueue],
  );

  const toggleUploadCategory = (cat: string) => {
    setUploadCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  /* ── Upload ──────────────────────────────────────────────────────── */

  /**
   * Uploads every queued file sequentially. Items already marked "done"
   * are skipped, so a partial-failure retry only re-attempts the ones
   * that errored. Form fields (categories, age group, pack, alt, tags)
   * are applied to every file in the batch; per-image alt/tag tweaks
   * are done after upload via the Edit modal.
   */
  const handleUpload = async () => {
    if (queue.length === 0) return;
    if (uploadCategories.length === 0) {
      setError("Pick at least one category before uploading.");
      return;
    }

    const toUpload = queue.filter((q) => q.status !== "done");
    if (toUpload.length === 0) return;

    setUploading(true);
    setError("");

    const sharedTags = JSON.stringify(
      tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    );

    let succeededInRun = 0;
    for (const item of toUpload) {
      setQueue((q) =>
        q.map((x) =>
          x.id === item.id
            ? { ...x, status: "uploading", error: undefined }
            : x,
        ),
      );

      const formData = new FormData();
      formData.append("file", item.file);
      formData.append("categories", JSON.stringify(uploadCategories));
      formData.append("ageGroup", ageGroup);
      formData.append("ageGroups", JSON.stringify(uploadAgeGroups));
      if (uploadPackId) formData.append("contentPackId", uploadPackId);
      formData.append("altText", altText);
      formData.append("tags", sharedTags);

      try {
        const res = await fetch("/api/admin/images", {
          method: "POST",
          body: formData,
        });
        if (res.ok) {
          succeededInRun++;
          setQueue((q) =>
            q.map((x) => (x.id === item.id ? { ...x, status: "done" } : x)),
          );
        } else {
          const data = await res.json().catch(() => null);
          const msg = data?.error || `Upload failed (${res.status})`;
          setQueue((q) =>
            q.map((x) =>
              x.id === item.id ? { ...x, status: "error", error: msg } : x,
            ),
          );
        }
      } catch {
        setQueue((q) =>
          q.map((x) =>
            x.id === item.id
              ? { ...x, status: "error", error: "Upload failed" }
              : x,
          ),
        );
      }
    }

    setUploading(false);
    fetchImages();

    // If the whole batch (and any leftover errors from a prior run) all
    // succeeded, clear the queue and reset the shared metadata fields.
    if (succeededInRun === toUpload.length) {
      // Read latest queue and clear only if everything is done.
      setQueue((q) => {
        if (q.every((x) => x.status === "done")) {
          q.forEach((item) => URL.revokeObjectURL(item.preview));
          return [];
        }
        return q;
      });
      setAltText("");
      setTags("");
      setUploadPackId("");
    }
  };

  /* ── Delete ──────────────────────────────────────────────────────── */

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this image? This cannot be undone.")) return;
    try {
      const res = await fetch(`/api/admin/images/${id}`, { method: "DELETE" });
      if (res.ok) {
        setImages((prev) => prev.filter((img) => img.id !== id));
        if (lightbox?.id === id) setLightbox(null);
        if (editing?.id === id) setEditing(null);
      } else {
        setError("Failed to delete image.");
      }
    } catch {
      setError("Failed to delete image.");
    }
  };

  /* ── Save edit ───────────────────────────────────────────────────── */

  const handleSaveEdit = async (updated: ImageAsset) => {
    if (updated.categories.length === 0) {
      setError("An image must have at least one category.");
      return;
    }
    try {
      const res = await fetch(`/api/admin/images/${updated.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categories: updated.categories,
          ageGroup: updated.ageGroup,
          ageGroups: updated.ageGroups,
          altText: updated.altText,
          tags: updated.tags,
          contentPackId: updated.contentPackId ?? null,
        }),
      });
      if (res.ok) {
        const saved = await res.json();
        setImages((prev) =>
          prev.map((img) =>
            img.id === saved.id ? { ...img, ...saved, tags: saved.tags ?? [] } : img,
          ),
        );
        setEditing(null);
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error || "Failed to save image.");
      }
    } catch {
      setError("Failed to save image.");
    }
  };

  /* ── Filtered list ───────────────────────────────────────────────── */

  const filtered =
    activeCategory === "All"
      ? images
      : images.filter((img) => img.categories.includes(activeCategory));

  /* ── Render ──────────────────────────────────────────────────────── */

  return (
    <div className="space-y-10">
      {error && (
        <div className="rounded-lg border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300 flex justify-between items-start">
          <span>{error}</span>
          <button
            onClick={() => setError("")}
            className="ml-4 text-xs underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ─── Upload Section ───────────────────────────────────────── */}
      <section className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
            Upload Images
          </h2>
          {queue.length > 0 && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {queue.filter((q) => q.status === "done").length} of{" "}
              {queue.length} done
              {queue.some((q) => q.status === "error") && (
                <span className="text-red-500 dark:text-red-400">
                  {" "}
                  · {queue.filter((q) => q.status === "error").length} failed
                </span>
              )}
            </p>
          )}
        </div>

        {/* Drop zone */}
        <div
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`relative flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 cursor-pointer transition ${
            dragOver
              ? "border-coral-400 bg-coral-100 dark:bg-coral-900/20"
              : "border-zinc-300 dark:border-zinc-700 hover:border-coral-300 hover:bg-coral-50 dark:hover:bg-coral-900/10"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleInputChange}
            className="hidden"
          />

          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-zinc-400 dark:text-zinc-500 mb-3"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>

          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {queue.length === 0
              ? "Drag & drop one or many images here, or click to browse"
              : `Add more — ${queue.length} selected so far`}
          </p>
        </div>

        {/* Queue preview */}
        {queue.length > 0 && (
          <div className="mt-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Selected images
              </p>
              <button
                type="button"
                onClick={clearQueue}
                disabled={uploading}
                className="text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 disabled:opacity-40"
              >
                Clear all
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {queue.map((item) => (
                <div
                  key={item.id}
                  className="relative group aspect-square rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800"
                  title={item.error ? `${item.file.name} — ${item.error}` : item.file.name}
                >
                  <img
                    src={item.preview}
                    alt=""
                    className={`w-full h-full object-cover transition ${
                      item.status === "uploading"
                        ? "opacity-50"
                        : item.status === "error"
                          ? "opacity-60"
                          : ""
                    }`}
                  />
                  {/* Status badge */}
                  {item.status !== "pending" && (
                    <div
                      className={`absolute top-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                        item.status === "done"
                          ? "bg-emerald-500 text-white"
                          : item.status === "uploading"
                            ? "bg-sky-500 text-white"
                            : "bg-red-500 text-white"
                      }`}
                    >
                      {item.status === "done"
                        ? "✓"
                        : item.status === "uploading"
                          ? "…"
                          : "!"}
                    </div>
                  )}
                  {/* Remove button (hidden while uploading) */}
                  {item.status !== "uploading" && (
                    <button
                      type="button"
                      onClick={() => removeFromQueue(item.id)}
                      disabled={uploading}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 hover:bg-black/80 text-white text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition disabled:opacity-0"
                      aria-label={`Remove ${item.file.name}`}
                    >
                      ×
                    </button>
                  )}
                  {/* Filename overlay */}
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-1.5 py-1">
                    <p className="text-[10px] text-white truncate">
                      {item.file.name}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Form fields */}
        <div className="mt-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
              Categories <span className="text-zinc-400">(pick one or more)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_CATEGORIES.map((c) => {
                const active = uploadCategories.includes(c);
                return (
                  <button
                    type="button"
                    key={c}
                    onClick={() => toggleUploadCategory(c)}
                    className={`text-xs font-medium px-3 py-1.5 rounded-full transition border ${
                      active
                        ? `${categoryColor(c)} border-transparent`
                        : "bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:border-coral-300"
                    }`}
                  >
                    {CATEGORY_LABELS[c]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Primary Age Group
              </label>
              <select
                value={ageGroup}
                onChange={(e) => setAgeGroup(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
              >
                {AGE_GROUPS.map((ag) => (
                  <option key={ag} value={ag}>
                    {AGE_GROUP_LABELS[ag]}
                  </option>
                ))}
              </select>
              <div className="mt-2">
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Also show to (optional)
                </div>
                <div className="flex flex-wrap gap-1">
                  {AGE_GROUPS.map((ag) => {
                    const on = uploadAgeGroups.includes(ag);
                    return (
                      <button
                        key={ag}
                        type="button"
                        onClick={() =>
                          setUploadAgeGroups((prev) =>
                            prev.includes(ag)
                              ? prev.filter((x) => x !== ag)
                              : [...prev, ag],
                          )
                        }
                        className={`text-xs px-2 py-1 rounded-full border ${
                          on
                            ? "bg-coral-600 border-coral-600 text-white"
                            : "bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400"
                        }`}
                      >
                        {AGE_GROUP_LABELS[ag]}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500">
                  Leave empty = show to everyone. Pick 1+ to restrict.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Alt Text{" "}
                {queue.length > 1 && (
                  <span className="text-zinc-400">
                    (applied to all — edit per image later)
                  </span>
                )}
              </label>
              <input
                type="text"
                value={altText}
                onChange={(e) => setAltText(e.target.value)}
                placeholder="Describe the image..."
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-coral-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Tags
              </label>
              <input
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="e.g. noah, ark, animals"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-coral-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Content pack{" "}
                <span className="text-zinc-400">
                  (optional — appears in that day/week/lesson)
                </span>
              </label>
              <select
                value={uploadPackId}
                onChange={(e) => setUploadPackId(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
              >
                <option value="">— Not linked —</option>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {(() => {
          const pendingCount = queue.filter(
            (q) => q.status !== "done",
          ).length;
          const hasErrors = queue.some((q) => q.status === "error");
          const label = uploading
            ? `Uploading ${queue.filter((q) => q.status === "uploading" || q.status === "pending").length} of ${pendingCount}…`
            : pendingCount === 0
              ? "Upload"
              : hasErrors
                ? `Retry ${pendingCount} image${pendingCount === 1 ? "" : "s"}`
                : `Upload ${pendingCount} image${pendingCount === 1 ? "" : "s"}`;
          return (
            <button
              onClick={handleUpload}
              disabled={
                pendingCount === 0 ||
                uploading ||
                uploadCategories.length === 0
              }
              className="mt-4 px-6 py-2.5 bg-coral-600 hover:bg-coral-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-700 text-white disabled:text-zinc-500 dark:disabled:text-zinc-500 text-sm font-medium rounded-lg transition"
            >
              {uploading ? (
                <span className="flex items-center gap-2">
                  <svg
                    className="animate-spin h-4 w-4"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  {label}
                </span>
              ) : (
                label
              )}
            </button>
          );
        })()}
      </section>

      {/* ─── Image Grid Section ───────────────────────────────────── */}
      <section>
        {/* Category filter tabs */}
        <div className="flex gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg p-1 mb-6 w-fit flex-wrap">
          {FILTER_TABS.map((cat) => {
            const count =
              cat === "All"
                ? images.length
                : images.filter((img) => img.categories.includes(cat)).length;
            return (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-2 rounded-md text-sm font-medium transition ${
                  activeCategory === cat
                    ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
                }`}
              >
                {cat === "All" ? "All" : CATEGORY_LABELS[cat] ?? cat}
                {count > 0 && (
                  <span className="ml-1.5 text-xs opacity-60">({count})</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Grid */}
        {loading ? (
          <div className="text-center py-12">
            <svg
              className="animate-spin h-8 w-8 mx-auto text-coral-600"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
            <p className="text-zinc-500 dark:text-zinc-400 mt-3">
              Loading images...
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-zinc-500 dark:text-zinc-400 text-lg">
              {images.length === 0
                ? "No images uploaded yet. Use the form above to add your first image."
                : "No images in this category."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {filtered.map((img) => (
              <div
                key={img.id}
                className="group bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden hover:shadow-lg hover:border-coral-300 dark:hover:border-coral-700 transition"
              >
                {/* Thumbnail */}
                <button
                  type="button"
                  onClick={() => setLightbox(img)}
                  className="block w-full aspect-square overflow-hidden bg-zinc-100 dark:bg-zinc-800 cursor-pointer"
                >
                  <img
                    src={`/${img.path}`}
                    alt={img.altText || img.filename}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                </button>

                {/* Info */}
                <div className="p-3">
                  <p
                    className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate mb-2"
                    title={img.filename}
                  >
                    {img.filename}
                  </p>

                  <div className="flex flex-wrap gap-1 mb-2">
                    {img.categories.map((c) => (
                      <span
                        key={c}
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${categoryColor(c)}`}
                      >
                        {CATEGORY_LABELS[c] ?? c}
                      </span>
                    ))}
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${ageGroupColor(img.ageGroup)}`}
                    >
                      {AGE_GROUP_LABELS[img.ageGroup] ?? img.ageGroup}
                    </span>
                  </div>

                  {/* Tags */}
                  {img.tags && img.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-2">
                      {img.tags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 px-1.5 py-0.5 rounded"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex gap-3">
                    <button
                      onClick={() => setEditing(img)}
                      className="text-xs text-coral-600 hover:text-coral-700 dark:text-coral-400 dark:hover:text-coral-300 transition"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(img.id)}
                      className="text-xs text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ─── Lightbox ──────────────────────────────────────────────── */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setLightbox(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setLightbox(null);
          }}
        >
          <div
            className="relative max-w-4xl w-full max-h-[90vh] bg-white dark:bg-zinc-900 rounded-xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setLightbox(null)}
              className="absolute top-3 right-3 z-10 p-1.5 bg-black/50 hover:bg-black/70 text-white rounded-full transition"
              aria-label="Close"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>

            <img
              src={`/${lightbox.path}`}
              alt={lightbox.altText || lightbox.filename}
              className="w-full max-h-[70vh] object-contain bg-zinc-100 dark:bg-zinc-800"
            />

            <div className="p-4 border-t border-zinc-200 dark:border-zinc-800">
              <p className="font-medium text-zinc-900 dark:text-zinc-100 mb-1">
                {lightbox.filename}
              </p>
              {lightbox.altText && (
                <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-2">
                  {lightbox.altText}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {lightbox.categories.map((c) => (
                  <span
                    key={c}
                    className={`text-xs font-medium px-2 py-0.5 rounded-full ${categoryColor(c)}`}
                  >
                    {CATEGORY_LABELS[c] ?? c}
                  </span>
                ))}
                <span
                  className={`text-xs font-medium px-2 py-0.5 rounded-full ${ageGroupColor(lightbox.ageGroup)}`}
                >
                  {AGE_GROUP_LABELS[lightbox.ageGroup] ?? lightbox.ageGroup}
                </span>
                {lightbox.tags?.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 px-2 py-0.5 rounded"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              {lightbox.width && lightbox.height && (
                <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-2">
                  {lightbox.width} x {lightbox.height}px
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── Edit Modal ────────────────────────────────────────────── */}
      {editing && (
        <EditImageModal
          image={editing}
          packs={packs}
          onCancel={() => setEditing(null)}
          onSave={handleSaveEdit}
        />
      )}
    </div>
  );
}

/* ── Edit Modal Component ──────────────────────────────────────────── */

function EditImageModal({
  image,
  packs,
  onCancel,
  onSave,
}: {
  image: ImageAsset;
  packs: ContentPackOption[];
  onCancel: () => void;
  onSave: (updated: ImageAsset) => void;
}) {
  const [categories, setCategories] = useState<string[]>(image.categories);
  const [ageGroup, setAgeGroup] = useState<string>(image.ageGroup);
  const [ageGroups, setAgeGroups] = useState<string[]>(image.ageGroups ?? []);
  const [altText, setAltText] = useState<string>(image.altText);
  const [tagsStr, setTagsStr] = useState<string>(image.tags.join(", "));
  const [contentPackId, setContentPackId] = useState<string>(
    image.contentPackId ?? "",
  );
  const [saving, setSaving] = useState(false);

  const toggleCategory = (cat: string) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  const toggleAgeGroup = (ag: string) => {
    setAgeGroups((prev) =>
      prev.includes(ag) ? prev.filter((x) => x !== ag) : [...prev, ag],
    );
  };

  const handleSave = () => {
    setSaving(true);
    const tags = tagsStr.split(",").map((t) => t.trim()).filter(Boolean);
    onSave({
      ...image,
      categories,
      ageGroup,
      ageGroups,
      altText,
      tags,
      contentPackId: contentPackId || null,
    });
    // Note: parent closes modal on success
    setSaving(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onCancel}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <div
        className="relative max-w-2xl w-full max-h-[90vh] overflow-y-auto bg-white dark:bg-zinc-900 rounded-xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <div className="flex items-start justify-between mb-4">
            <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
              Edit Image
            </h2>
            <button
              onClick={onCancel}
              className="p-1.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition"
              aria-label="Close"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {/* Preview */}
          <div className="mb-4 rounded-lg overflow-hidden bg-zinc-100 dark:bg-zinc-800">
            <img
              src={`/${image.path}`}
              alt={image.altText || image.filename}
              className="w-full max-h-48 object-contain"
            />
          </div>

          <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-4 truncate">
            {image.filename}
          </p>

          {/* Categories */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
              Categories <span className="text-zinc-400">(pick one or more)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_CATEGORIES.map((c) => {
                const active = categories.includes(c);
                return (
                  <button
                    type="button"
                    key={c}
                    onClick={() => toggleCategory(c)}
                    className={`text-xs font-medium px-3 py-1.5 rounded-full transition border ${
                      active
                        ? `${categoryColor(c)} border-transparent`
                        : "bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:border-coral-300"
                    }`}
                  >
                    {CATEGORY_LABELS[c]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Age Group */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Primary Age Group
            </label>
            <select
              value={ageGroup}
              onChange={(e) => setAgeGroup(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
            >
              {AGE_GROUPS.map((ag) => (
                <option key={ag} value={ag}>
                  {AGE_GROUP_LABELS[ag]}
                </option>
              ))}
            </select>
            <div className="mt-3">
              <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Visible to these age groups
              </div>
              <div className="flex flex-wrap gap-1">
                {AGE_GROUPS.map((ag) => {
                  const on = ageGroups.includes(ag);
                  return (
                    <button
                      key={ag}
                      type="button"
                      onClick={() => toggleAgeGroup(ag)}
                      className={`text-xs px-2 py-1 rounded-full border ${
                        on
                          ? "bg-coral-600 border-coral-600 text-white"
                          : "bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      {AGE_GROUP_LABELS[ag]}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500">
                Leave empty = show to everyone. Pick one or more to restrict.
              </p>
            </div>
          </div>

          {/* Content pack */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Content pack{" "}
              <span className="text-zinc-400">
                (appears in that day/week/lesson)
              </span>
            </label>
            <select
              value={contentPackId}
              onChange={(e) => setContentPackId(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
            >
              <option value="">— Not linked —</option>
              {packs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          {/* Alt Text */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Alt Text
            </label>
            <input
              type="text"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
            />
          </div>

          {/* Tags */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Tags <span className="text-zinc-400">(comma separated)</span>
            </label>
            <input
              type="text"
              value={tagsStr}
              onChange={(e) => setTagsStr(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
            />
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2">
            <button
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || categories.length === 0}
              className="px-5 py-2 text-sm font-medium bg-coral-600 hover:bg-coral-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-700 text-white disabled:text-zinc-500 rounded-lg transition"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
