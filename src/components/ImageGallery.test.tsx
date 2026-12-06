import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TestApp } from '@/test/TestApp';
import { ImageGallery } from './ImageGallery';

// Not a Blossom URL, so there are no mirrors to try: the first error is final.
const BROKEN_URL = 'https://example.com/definitely-missing.png';

function renderGallery() {
  return render(
    <TestApp>
      <ImageGallery images={[BROKEN_URL]} />
    </TestApp>,
  );
}

describe('ImageGallery terminal image failure', () => {
  it('shows "Image unavailable" in the grid after every mirror fails', async () => {
    const { container } = renderGallery();

    // Decorative <img alt=""> has no "img" role, so query the element directly.
    let gridImage: Element | null = null;
    await waitFor(() => {
      gridImage = container.querySelector('img');
      expect(gridImage).not.toBeNull();
    });

    fireEvent.error(gridImage!);

    expect(await screen.findByText('Image unavailable')).toBeInTheDocument();
  });

  it('stops the lightbox spinner and shows "Image unavailable" after every mirror fails', async () => {
    const { container } = renderGallery();

    let gridImage: Element | null = null;
    await waitFor(() => {
      gridImage = container.querySelector('img');
      expect(gridImage).not.toBeNull();
    });

    // Open the lightbox from the grid tile.
    fireEvent.click(gridImage!.closest('button')!);

    let lightboxImage: Element | null = null;
    await waitFor(() => {
      lightboxImage = document.querySelector('[data-lightbox-strip] img');
      expect(lightboxImage).not.toBeNull();
    });

    fireEvent.error(lightboxImage!);

    expect(await screen.findByText('Image unavailable')).toBeInTheDocument();
    expect(document.querySelector('[data-lightbox-strip] .animate-spin')).toBeNull();
  });
});
