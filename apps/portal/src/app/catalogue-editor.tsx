"use client";

import Image from "next/image";
import { type ReactNode, useEffect, useRef } from "react";
import {useStudioDialogHistory} from './showroom/use-studio-dialog-history';

/** Shrinks a chosen photo on the device (white behind transparency) to a JPEG no larger than maxDimension. */
export async function preparePhoto(file: File, maxDimension: number): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG or WebP image up to 15 MB.");
  }

  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the photo.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("Could not prepare the photo.");
    return blob;
  } finally {
    image.close();
  }
}

/** Prepares a catalogue photo and stores it in R2; returns its public address for the catalogue. */
export async function uploadPhoto(file: File, maxDimension: number): Promise<string> {
  const photo = await preparePhoto(file, maxDimension);
  let response: Response;
  try {
    response = await fetch("/api/studio/media?folder=catalogue", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: photo });
  } catch {
    throw new Error("The photo could not be uploaded. Check the connection and try again.");
  }
  const result = await response.json().catch(() => ({})) as { path?: unknown; message?: unknown };
  if (!response.ok || typeof result.path !== "string") {
    throw new Error(typeof result.message === "string" ? result.message : "The photo could not be uploaded. Try again.");
  }
  return result.path;
}

/** `name` keeps two galleries in one form apart (e.g. campaign photos and close-ups). */
export async function readGallery(data: FormData, existing: string[], name = "gallery") {
  const removed = new Set(data.getAll(`remove-${name}`).map(Number));
  const retained = existing.filter((_, index) => !removed.has(index));
  const files = data.getAll(`${name}Photos`).filter((file): file is File => file instanceof File && file.size > 0);
  if (retained.length + files.length > 6) throw new Error("A gallery can hold up to six photos.");
  // Photos go to R2 one at a time; the catalogue keeps only their addresses.
  for (const file of files) retained.push(await uploadPhoto(file, 1600));
  return retained;
}

export function GalleryFields({ photos = [], label, name = "gallery" }: { photos?: string[]; label: string; name?: string }) {
  return <fieldset className="inventory-size-entries inventory-gallery-fields">
    <legend>{label}</legend>
    <p>Add up to six JPG, PNG or WebP photos. Select any saved photos you want to remove.</p>
    {photos.length > 0 && <div className="inventory-gallery-existing">
      {photos.map((photo, index) => <label key={index}>
        <Image src={photo} alt={`Photo ${index + 1}`} width={64} height={78} unoptimized />
        <span><input type="checkbox" name={`remove-${name}`} value={index} /> Remove</span>
      </label>)}
    </div>}
    <label>Add photos<input type="file" name={`${name}Photos`} accept="image/jpeg,image/png,image/webp" multiple /></label>
  </fieldset>;
}

export function InventoryDrawer({ children, label, onClose, fullScreen = false, dismissible = true }: { children: ReactNode; label: string; onClose: () => void; fullScreen?: boolean; dismissible?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useStudioDialogHistory(dialogRef, onClose, !fullScreen, !dismissible);

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialogRef} className={`inventory-drawer${fullScreen ? ' is-full-screen' : ''}`} aria-label={label} onCancel={(event) => {
    event.preventDefault();
    if (dismissible) onClose();
  }} onClick={(event) => {
    if (dismissible && event.target === event.currentTarget) onClose();
  }}>
    {children}
  </dialog>;
}

