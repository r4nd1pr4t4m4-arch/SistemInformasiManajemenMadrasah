'use client';

import {
  PhotoLightbox,
  type PhotoLightboxSlide,
} from '@/components/ui/photo-lightbox';

export interface EvotingLightboxSlide {
  src: string;
  fallbackSrc?: string;
  name: string;
  roleLabel?: string;
  orderNumber?: number | string | null;
}

export interface EvotingPhotoLightboxProps {
  open: boolean;
  slides: EvotingLightboxSlide[];
  initialIndex?: number;
  onClose: () => void;
}

export function EvotingPhotoLightbox({
  open,
  slides,
  initialIndex = 0,
  onClose,
}: EvotingPhotoLightboxProps) {
  const mappedSlides: PhotoLightboxSlide[] = slides.map((slide) => {
    const hasOrder =
      slide.orderNumber !== undefined &&
      slide.orderNumber !== null &&
      String(slide.orderNumber).trim() !== '';
    return {
      src: slide.src,
      fallbackSrc: slide.fallbackSrc,
      title: slide.name,
      subtitle: slide.roleLabel,
      badge: hasOrder ? `No. Urut ${slide.orderNumber}` : undefined,
    };
  });

  return (
    <PhotoLightbox
      open={open}
      slides={mappedSlides}
      initialIndex={initialIndex}
      onClose={onClose}
      protectContextMenu
      enableDownload={false}
      enableOpenInNewTab={false}
      showErrorOpenNewTab={false}
      ariaLabelPrefix="Pratinjau foto kandidat"
    />
  );
}
