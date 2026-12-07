"use client";

import { useState, type ComponentProps } from "react";

type Viewer = typeof import("@/components/photo-viewer").default;
type ViewerProps = ComponentProps<Viewer>;
const loadViewer = (): Promise<Viewer> => import("@/components/photo-viewer").then((module) => module.default);

/**
 * PHOTOS-VIEW-1 stage C: the shared large view (components/photo-viewer.tsx) on pages that only look at photos. It is a
 * separate small file, so the page itself does not get bigger: `preload` fetches it once the page's own photo is there. If
 * it cannot be fetched (no network, a new version just deployed), the tap shows the photo file itself and Back returns.
 * The product forms import the viewer directly: there a failed file must never cost unsaved work.
 */
export function usePhotoViewer() {
  const [Viewer, setViewer] = useState<Viewer | null>(null);
  const [start, setStart] = useState<number | null>(null);
  return {
    preload: () => { loadViewer().catch(() => undefined); },
    open: (photos: string[], index: number) => loadViewer().then((loaded) => { setViewer(() => loaded); setStart(index); }, () => window.location.assign(photos[index])),
    viewer: (props: Omit<ViewerProps, "start" | "onClose">) => Viewer && start !== null && props.photos.length > 0 ? <Viewer {...props} start={start} onClose={() => setStart(null)}/> : null,
  };
}
